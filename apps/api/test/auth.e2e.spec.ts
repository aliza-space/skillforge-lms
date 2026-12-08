import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { Controller, Get, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { CurrentUser } from '../src/auth/decorators/current-user.decorator';
import { Roles } from '../src/auth/decorators/roles.decorator';
import { AuthResponse, AuthenticatedUser, UserProfileResponse } from '../src/auth/types/auth.types';
import { GlobalHttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

interface ErrorEnvelope {
  statusCode: number;
  error: string;
  code: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

type HttpServerArg = Parameters<typeof request>[0];

@Controller('rbac-test')
class RbacTestController {
  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Get('instructor-area')
  instructorArea(@CurrentUser() user: AuthenticatedUser) {
    return { ok: true, role: user.role };
  }

  @Roles(Role.ADMIN)
  @Get('admin-area')
  adminArea(@CurrentUser() user: AuthenticatedUser) {
    return { ok: true, role: user.role };
  }
}

describe('Auth & RBAC Integration (Supertest + PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  const runId = crypto.randomUUID().slice(0, 8);
  const studentEmail = `e2e.student.${runId}@fsd2.local`;
  const instructorEmail = `e2e.instructor.${runId}@fsd2.local`;

  const getServer = (): HttpServerArg => app.getHttpServer() as HttpServerArg;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [RbacTestController],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new GlobalHttpExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: { email: { in: [studentEmail, instructorEmail] } },
      });
    }
    if (app) {
      await app.close();
    }
  });

  it('registers a student, rejects duplicate email, and enforces instructor approval rules', async () => {
    const server = getServer();

    const regRes = await request(server)
      .post('/api/v1/auth/register')
      .send({
        email: studentEmail,
        password: 'StrongPassword1',
        name: 'E2E Student',
      })
      .expect(201);

    const regBody = regRes.body as AuthResponse & { user: { passwordHash?: string } };
    expect(regBody.user.email).toBe(studentEmail);
    expect(regBody.user.role).toBe(Role.STUDENT);
    expect(regBody.user.passwordHash).toBeUndefined();
    expect(regBody.tokens.accessToken).toBeTruthy();
    expect(regBody.tokens.refreshToken).toBeTruthy();

    const dupRes = await request(server)
      .post('/api/v1/auth/register')
      .send({
        email: studentEmail,
        password: 'StrongPassword1',
        name: 'E2E Student',
      })
      .expect(409);

    const dupBody = dupRes.body as ErrorEnvelope;
    expect(dupBody.statusCode).toBe(409);
    expect(dupBody.code).toBe('EMAIL_ALREADY_EXISTS');

    await request(server)
      .post('/api/v1/auth/register')
      .send({
        email: instructorEmail,
        password: 'StrongPassword1',
        name: 'E2E Instructor',
        role: Role.INSTRUCTOR,
        instructorInviteCode: 'invalid-code',
      })
      .expect(403);

    const instRes = await request(server)
      .post('/api/v1/auth/register')
      .send({
        email: instructorEmail,
        password: 'StrongPassword1',
        name: 'E2E Instructor',
        role: Role.INSTRUCTOR,
        instructorInviteCode: process.env.INSTRUCTOR_INVITE_CODE,
      })
      .expect(201);

    const instBody = instRes.body as AuthResponse;
    expect(instBody.user.role).toBe(Role.INSTRUCTOR);
  });

  it('rejects unauthenticated /auth/me, handles invalid login, and rotates/revokes refresh tokens with reuse detection', async () => {
    const server = getServer();

    const unauth = await request(server).get('/api/v1/auth/me').expect(401);
    expect((unauth.body as ErrorEnvelope).code).toBe('UNAUTHORIZED');

    await request(server)
      .post('/api/v1/auth/login')
      .send({ email: studentEmail, password: 'WrongPassword9' })
      .expect(401);
    authService.clearLoginAttempts(studentEmail);

    const loginRes = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: studentEmail, password: 'StrongPassword1' })
      .expect(200);

    const loginBody = loginRes.body as AuthResponse;
    const accessToken = loginBody.tokens.accessToken;
    const refreshToken1 = loginBody.tokens.refreshToken;

    const meRes = await request(server)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((meRes.body as UserProfileResponse).email).toBe(studentEmail);

    const refreshRes = await request(server)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshToken1 })
      .expect(200);

    const refreshBody = refreshRes.body as AuthResponse;
    const refreshToken2 = refreshBody.tokens.refreshToken;
    expect(refreshToken2).not.toBe(refreshToken1);

    const reuseRes = await request(server)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshToken1 })
      .expect(401);
    expect((reuseRes.body as ErrorEnvelope).code).toBe('REFRESH_TOKEN_REUSED');

    await request(server)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshToken2 })
      .expect(401);

    const login2 = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: studentEmail, password: 'StrongPassword1' })
      .expect(200);
    const login2Body = login2.body as AuthResponse;

    await request(server)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${login2Body.tokens.accessToken}`)
      .send({ refreshToken: login2Body.tokens.refreshToken })
      .expect(200);

    await request(server)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login2Body.tokens.refreshToken })
      .expect(401);
  });

  it('enforces RBAC across STUDENT, INSTRUCTOR, and ADMIN seeded/registered users', async () => {
    const server = getServer();

    const studentLogin = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: studentEmail, password: 'StrongPassword1' })
      .expect(200);

    const instructorLogin = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: instructorEmail, password: 'StrongPassword1' })
      .expect(200);

    const adminLogin = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@fsd2.local', password: 'DevPassword123!' })
      .expect(200);

    const studentToken = (studentLogin.body as AuthResponse).tokens.accessToken;
    const instructorToken = (instructorLogin.body as AuthResponse).tokens.accessToken;
    const adminToken = (adminLogin.body as AuthResponse).tokens.accessToken;

    await request(server)
      .get('/api/v1/rbac-test/instructor-area')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await request(server)
      .get('/api/v1/rbac-test/admin-area')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);

    await request(server)
      .get('/api/v1/rbac-test/instructor-area')
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);
    await request(server)
      .get('/api/v1/rbac-test/admin-area')
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(403);

    await request(server)
      .get('/api/v1/rbac-test/admin-area')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
