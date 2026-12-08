import { CourseLevel, Role, SkillSource } from '@prisma/client';

export interface JwtAccessPayload {
  sub: string;
  email: string;
  role: Role;
  type: 'access';
}

export interface JwtRefreshPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface UserSkillSummary {
  skillId: string;
  proficiencyLevel: CourseLevel;
  source: SkillSource;
  skill: {
    id: string;
    name: string;
    slug: string;
    category: string;
  };
}

export interface UserProfileResponse extends AuthenticatedUser {
  bio: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  userSkills?: UserSkillSummary[];
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface AuthResponse {
  user: UserProfileResponse;
  tokens: AuthTokens;
}
