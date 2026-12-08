import * as crypto from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { LogoutDto } from './dto/logout.dto';
import { RegisterDto } from './dto/register.dto';
import {
  AuthResponse,
  AuthTokens,
  JwtAccessPayload,
  JwtRefreshPayload,
  UserProfileResponse,
} from './types/auth.types';

const BCRYPT_SALT_ROUNDS = 10;
const DUMMY_BCRYPT_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8dP4fL8D8h3c1yN7VQf1S7Q2P5y4S.';
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

interface FailedAttemptState {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
}

const USER_PROFILE_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  bio: true,
  avatarUrl: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly failedAttempts = new Map<string, FailedAttemptState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Registers a student or an invite-approved instructor, returning profile and tokens.
   */
  async register(dto: RegisterDto): Promise<AuthResponse> {
    const email = dto.email.trim().toLowerCase();
    const requestedRole = dto.role ?? Role.STUDENT;

    if (requestedRole === Role.ADMIN) {
      throw new ForbiddenException({
        message: 'Public registration for ADMIN role is not permitted',
        code: 'ADMIN_REGISTRATION_FORBIDDEN',
      });
    }

    if (requestedRole === Role.INSTRUCTOR) {
      this.assertInstructorInviteCode(dto.instructorInviteCode);
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictException({
        message: 'An account with this email already exists',
        code: 'EMAIL_ALREADY_EXISTS',
      });
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_SALT_ROUNDS);

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        name: dto.name.trim(),
        role: requestedRole,
      },
      select: USER_PROFILE_SELECT,
    });

    const tokens = await this.issueTokenPair(user.id, user.email, user.role);
    return { user, tokens };
  }

  /**
   * Authenticates a user with email/password while enforcing brute-force lockout and generic errors.
   */
  async login(dto: LoginDto): Promise<AuthResponse> {
    const email = dto.email.trim().toLowerCase();
    this.assertNotLockedOut(email);

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        ...USER_PROFILE_SELECT,
        passwordHash: true,
      },
    });

    // Constant-style comparison even when user does not exist to prevent timing enumeration.
    const hashToCompare = user?.passwordHash ?? DUMMY_BCRYPT_HASH;
    const passwordMatches = await bcrypt.compare(dto.password, hashToCompare);

    if (!user || !passwordMatches || !user.isActive) {
      this.recordFailedAttempt(email);
      throw new UnauthorizedException({
        message: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS',
      });
    }

    this.failedAttempts.delete(email);

    const { passwordHash: _ignored, ...profile } = user;
    void _ignored;
    const tokens = await this.issueTokenPair(profile.id, profile.email, profile.role);
    return { user: profile, tokens };
  }

  /**
   * Rotates a valid refresh token and revokes all user sessions if token reuse is detected.
   */
  async refresh(rawRefreshToken: string): Promise<AuthResponse> {
    const payload = await this.verifyRefreshJwt(rawRefreshToken);
    const tokenHash = this.hashRefreshToken(rawRefreshToken);

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: USER_PROFILE_SELECT,
        },
      },
    });

    if (!existing) {
      throw new UnauthorizedException({
        message: 'Invalid refresh token',
        code: 'INVALID_REFRESH_TOKEN',
      });
    }

    if (existing.revokedAt !== null) {
      // Reuse of an already-rotated/revoked refresh token compromises the token family.
      await this.prisma.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logger.warn(
        `Refresh token reuse detected for user ${existing.userId}; sessions revoked`,
      );
      throw new UnauthorizedException({
        message: 'Refresh token reuse detected; please sign in again',
        code: 'REFRESH_TOKEN_REUSED',
      });
    }

    if (
      existing.expiresAt <= new Date() ||
      !existing.user.isActive ||
      existing.userId !== payload.sub
    ) {
      await this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException({
        message: 'Refresh token expired or inactive',
        code: 'REFRESH_TOKEN_EXPIRED',
      });
    }

    const { accessToken, accessExpiresIn, refreshToken, refreshExpiresAt } =
      await this.createSignedTokens(existing.user.id, existing.user.email, existing.user.role);

    await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      }),
      this.prisma.refreshToken.create({
        data: {
          userId: existing.user.id,
          tokenHash: this.hashRefreshToken(refreshToken),
          expiresAt: refreshExpiresAt,
        },
      }),
    ]);

    return {
      user: existing.user,
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: accessExpiresIn,
      },
    };
  }

  /**
   * Revokes the presented refresh token (or all active tokens for the user if omitted).
   */
  async logout(userId: string, dto: LogoutDto): Promise<{ success: true }> {
    const now = new Date();
    if (dto.refreshToken) {
      const tokenHash = this.hashRefreshToken(dto.refreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { userId, tokenHash, revokedAt: null },
        data: { revokedAt: now },
      });
    } else {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    }

    return { success: true };
  }

  /**
   * Returns the authenticated user's profile and recorded skill entries.
   */
  async getMe(userId: string): Promise<UserProfileResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        ...USER_PROFILE_SELECT,
        userSkills: {
          select: {
            skillId: true,
            proficiencyLevel: true,
            source: true,
            skill: {
              select: {
                id: true,
                name: true,
                slug: true,
                category: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException({
        message: 'User account not found or inactive',
        code: 'UNAUTHORIZED',
      });
    }

    return user;
  }

  /**
   * Clears in-memory login lockout state (intended for isolated test cleanup).
   */
  clearLoginAttempts(email?: string): void {
    if (email) {
      this.failedAttempts.delete(email.trim().toLowerCase());
      return;
    }
    this.failedAttempts.clear();
  }

  private assertInstructorInviteCode(providedCode?: string): void {
    const expectedCode = this.configService.get<string>('INSTRUCTOR_INVITE_CODE')?.trim();
    if (!expectedCode || expectedCode === 'replace_with_instructor_invite_code') {
      throw new ForbiddenException({
        message: 'Instructor self-registration is currently disabled; contact an administrator',
        code: 'INSTRUCTOR_APPROVAL_REQUIRED',
      });
    }

    const candidate = providedCode?.trim() ?? '';
    const expectedBuf = Buffer.from(expectedCode, 'utf8');
    const candidateBuf = Buffer.from(candidate, 'utf8');

    if (
      expectedBuf.length !== candidateBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, candidateBuf)
    ) {
      throw new ForbiddenException({
        message: 'Invalid instructor approval code',
        code: 'INSTRUCTOR_APPROVAL_REQUIRED',
      });
    }
  }

  private assertNotLockedOut(email: string): void {
    const state = this.failedAttempts.get(email);
    if (!state) {
      return;
    }

    const now = Date.now();
    if (state.lockedUntil !== null) {
      if (now < state.lockedUntil) {
        throw new HttpException(
          {
            message: 'Too many failed login attempts. Please try again later.',
            code: 'LOGIN_LOCKED',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      this.failedAttempts.delete(email);
    }
  }

  private recordFailedAttempt(email: string): void {
    const now = Date.now();
    const existing = this.failedAttempts.get(email);

    if (!existing || now - existing.firstAttemptAt > LOGIN_LOCKOUT_WINDOW_MS) {
      this.failedAttempts.set(email, {
        count: 1,
        firstAttemptAt: now,
        lockedUntil: null,
      });
      return;
    }

    const nextCount = existing.count + 1;
    this.failedAttempts.set(email, {
      count: nextCount,
      firstAttemptAt: existing.firstAttemptAt,
      lockedUntil: nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? now + LOGIN_LOCKOUT_WINDOW_MS : null,
    });
  }

  private async verifyRefreshJwt(rawToken: string): Promise<JwtRefreshPayload> {
    const refreshSecret = this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');
    try {
      const payload = await this.jwtService.verifyAsync<JwtRefreshPayload>(rawToken, {
        secret: refreshSecret,
      });
      if (payload.type !== 'refresh' || !payload.sub || !payload.jti) {
        throw new Error('Malformed refresh payload');
      }
      return payload;
    } catch {
      throw new UnauthorizedException({
        message: 'Invalid or expired refresh token',
        code: 'INVALID_REFRESH_TOKEN',
      });
    }
  }

  private async issueTokenPair(userId: string, email: string, role: Role): Promise<AuthTokens> {
    const { accessToken, accessExpiresIn, refreshToken, refreshExpiresAt } =
      await this.createSignedTokens(userId, email, role);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: this.hashRefreshToken(refreshToken),
        expiresAt: refreshExpiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: accessExpiresIn,
    };
  }

  private async createSignedTokens(
    userId: string,
    email: string,
    role: Role,
  ): Promise<{
    accessToken: string;
    accessExpiresIn: string;
    refreshToken: string;
    refreshExpiresAt: Date;
  }> {
    const accessSecret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const refreshSecret = this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');
    const accessExpiresIn = this.configService.get<string>('JWT_ACCESS_EXPIRES_IN', '15m');
    const refreshExpiresIn = this.configService.get<string>('JWT_REFRESH_EXPIRES_IN', '7d');

    const accessSeconds = Math.floor(parseDurationMs(accessExpiresIn) / 1000);
    const refreshMs = parseDurationMs(refreshExpiresIn);
    const refreshSeconds = Math.floor(refreshMs / 1000);

    const accessPayload: JwtAccessPayload = {
      sub: userId,
      email,
      role,
      type: 'access',
    };

    const refreshPayload: JwtRefreshPayload = {
      sub: userId,
      jti: crypto.randomUUID(),
      type: 'refresh',
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: accessSecret,
        expiresIn: accessSeconds,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: refreshSecret,
        expiresIn: refreshSeconds,
      }),
    ]);

    return {
      accessToken,
      accessExpiresIn,
      refreshToken,
      refreshExpiresAt: new Date(Date.now() + refreshMs),
    };
  }

  private hashRefreshToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }
}

export function parseDurationMs(duration: string): number {
  const trimmed = duration.trim();
  const match = /^(\d+)([smhd])?$/i.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid duration format: ${duration}`);
  }

  const value = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();

  switch (unit) {
    case 's':
      return value * 1000;
    case 'm':
      return value * 60 * 1000;
    case 'h':
      return value * 60 * 60 * 1000;
    case 'd':
      return value * 24 * 60 * 60 * 1000;
    default:
      throw new Error(`Unsupported duration unit: ${unit}`);
  }
}
