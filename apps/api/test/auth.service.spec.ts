import * as crypto from 'node:crypto';
import {
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { RolesGuard } from '../src/auth/guards/roles.guard';
import { PrismaService } from '../src/prisma/prisma.service';

interface RefreshCreateArgs {
  data: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  };
}

describe('AuthService & RolesGuard (Unit)', () => {
  let authService: AuthService;
  let jwtService: JwtService;
  let configValues: Record<string, string>;
  let prismaMock: {
    user: {
      findUnique: jest.Mock;
      create: jest.Mock;
    };
    refreshToken: {
      create: jest.Mock<Promise<unknown>, [RefreshCreateArgs]>;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    configValues = {
      JWT_ACCESS_SECRET: 'unit_test_access_secret_123456',
      JWT_REFRESH_SECRET: 'unit_test_refresh_secret_123456',
      JWT_ACCESS_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_IN: '7d',
      INSTRUCTOR_INVITE_CODE: 'invite-secret-2026',
    };

    const configService = {
      get: jest.fn((key: string, defaultVal?: string) => configValues[key] ?? defaultVal),
      getOrThrow: jest.fn((key: string) => {
        const val = configValues[key];
        if (!val) throw new Error(`Missing ${key}`);
        return val;
      }),
    } as unknown as ConfigService;

    jwtService = new JwtService();

    prismaMock = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      refreshToken: {
        create: jest.fn<Promise<unknown>, [RefreshCreateArgs]>(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    };

    authService = new AuthService(
      prismaMock as unknown as PrismaService,
      jwtService,
      configService,
    );
  });

  it('registers a student and stores only a hashed refresh token', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({
      id: 'user-1',
      email: 'newstudent@example.com',
      name: 'New Student',
      role: Role.STUDENT,
      bio: null,
      avatarUrl: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.refreshToken.create.mockResolvedValue({});

    const result = await authService.register({
      email: 'NewStudent@Example.com',
      password: 'Password123',
      name: 'New Student',
    });

    expect(result.user.email).toBe('newstudent@example.com');
    expect(result.user.role).toBe(Role.STUDENT);
    expect(result.tokens.accessToken).toBeTruthy();
    expect(result.tokens.refreshToken).toBeTruthy();

    const firstCall = prismaMock.refreshToken.create.mock.calls[0];
    expect(firstCall).toBeDefined();
    const storedTokenData = firstCall[0].data;
    const expectedHash = crypto
      .createHash('sha256')
      .update(result.tokens.refreshToken)
      .digest('hex');
    expect(storedTokenData.tokenHash).toBe(expectedHash);
    expect(storedTokenData.tokenHash).not.toBe(result.tokens.refreshToken);
  });

  it('rejects duplicate email registration with ConflictException', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'existing-id' });

    await expect(
      authService.register({
        email: 'dup@example.com',
        password: 'Password123',
        name: 'Dup User',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('requires valid invite code for INSTRUCTOR and forbids ADMIN registration', async () => {
    await expect(
      authService.register({
        email: 'admin@example.com',
        password: 'Password123',
        name: 'Bad Admin',
        role: Role.ADMIN,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      authService.register({
        email: 'inst@example.com',
        password: 'Password123',
        name: 'Bad Instructor',
        role: Role.INSTRUCTOR,
        instructorInviteCode: 'wrong-code',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns identical UnauthorizedException for unknown email and wrong password, and locks out after 5 failures', async () => {
    const hash = await bcrypt.hash('CorrectPass1', 10);
    prismaMock.user.findUnique.mockResolvedValueOnce(null).mockResolvedValue({
      id: 'user-2',
      email: 'target@example.com',
      passwordHash: hash,
      name: 'Target',
      role: Role.STUDENT,
      bio: null,
      avatarUrl: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      authService.login({ email: 'missing@example.com', password: 'WrongPassword1' }),
    ).rejects.toThrow(new UnauthorizedException('Invalid email or password'));

    for (let i = 0; i < 4; i++) {
      await expect(
        authService.login({ email: 'target@example.com', password: 'WrongPassword1' }),
      ).rejects.toThrow(new UnauthorizedException('Invalid email or password'));
    }

    await expect(
      authService.login({ email: 'target@example.com', password: 'WrongPassword1' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      authService.login({ email: 'target@example.com', password: 'CorrectPass1' }),
    ).rejects.toThrow(HttpException);
  });

  it('detects refresh token reuse and revokes all user tokens', async () => {
    const rawRefresh = await jwtService.signAsync(
      { sub: 'user-3', jti: 'jti-1', type: 'refresh' },
      { secret: configValues.JWT_REFRESH_SECRET, expiresIn: 3600 },
    );
    const tokenHash = crypto.createHash('sha256').update(rawRefresh).digest('hex');

    prismaMock.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'user-3',
      tokenHash,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(Date.now() - 5_000),
      user: {
        id: 'user-3',
        email: 'u3@example.com',
        name: 'U3',
        role: Role.STUDENT,
        bio: null,
        avatarUrl: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    await expect(authService.refresh(rawRefresh)).rejects.toThrow(UnauthorizedException);
    expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-3', revokedAt: null },
      }),
    );
  });

  it('enforces RolesGuard consistently across STUDENT, INSTRUCTOR, and ADMIN', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);

    const makeCtx = (role: Role, requiredRoles: Role[]): ExecutionContext => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValueOnce(requiredRoles);
      return {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({ user: { id: 'u', email: 'u@x.com', name: 'U', role } }),
        }),
      } as unknown as ExecutionContext;
    };

    expect(() => guard.canActivate(makeCtx(Role.STUDENT, [Role.INSTRUCTOR, Role.ADMIN]))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(makeCtx(Role.INSTRUCTOR, [Role.ADMIN]))).toThrow(
      ForbiddenException,
    );
    expect(guard.canActivate(makeCtx(Role.INSTRUCTOR, [Role.INSTRUCTOR, Role.ADMIN]))).toBe(true);
    expect(guard.canActivate(makeCtx(Role.ADMIN, [Role.ADMIN]))).toBe(true);
  });
});
