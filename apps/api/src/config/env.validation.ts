import { plainToInstance, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

enum NodeEnvironment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

const PLACEHOLDER_PATTERNS = ['replace_with_', 'changeme', 'example_secret', 'dev_secret'];

function looksLikePlaceholder(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return PLACEHOLDER_PATTERNS.some((prefix) => lower.includes(prefix));
}

export class EnvironmentVariables {
  @IsEnum(NodeEnvironment)
  @IsOptional()
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @IsString()
  @IsOptional()
  APP_ENV = 'development';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  @IsOptional()
  API_PORT = 3001;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  API_PREFIX = 'api/v1';

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  CORS_ORIGIN = 'http://localhost:3000';

  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @IsString()
  @IsNotEmpty()
  REDIS_URL = 'redis://localhost:6379';

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  MEILI_HOST = 'http://localhost:7700';

  @IsString()
  @IsNotEmpty()
  MEILI_MASTER_KEY!: string;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  MEILI_INDEX_COURSES = 'courses';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  @IsOptional()
  BULLMQ_SEARCH_CONCURRENCY = 5;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  RECO_SERVICE_URL = 'http://localhost:8000';

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  RECO_INTERNAL_API_KEY?: string;

  @Type(() => Number)
  @IsInt()
  @Min(500)
  @Max(30000)
  @IsOptional()
  RECO_TIMEOUT_MS = 5000;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3600)
  @IsOptional()
  ANALYTICS_CACHE_TTL_SECONDS = 60;

  @IsString()
  @IsNotEmpty()
  @MinLength(16)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  JWT_ACCESS_EXPIRES_IN = '15m';

  @IsString()
  @IsNotEmpty()
  @MinLength(16)
  JWT_REFRESH_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  JWT_REFRESH_EXPIRES_IN = '7d';

  @IsString()
  @IsOptional()
  INSTRUCTOR_INVITE_CODE?: string;
}

/**
 * Validates process environment variables at application bootstrap, enforcing strict
 * non-placeholder secrets and internal service credentials in production mode.
 */
export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((err) => Object.values(err.constraints ?? {}).join(', '))
      .filter(Boolean)
      .join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }

  if (validatedConfig.NODE_ENV === NodeEnvironment.Production) {
    if (
      !validatedConfig.RECO_INTERNAL_API_KEY ||
      validatedConfig.RECO_INTERNAL_API_KEY.length < 16
    ) {
      throw new Error(
        'Environment validation failed: RECO_INTERNAL_API_KEY must be at least 16 characters when NODE_ENV=production',
      );
    }

    if (validatedConfig.APP_ENV === 'production') {
      const secretFields: Array<[string, string]> = [
        ['JWT_ACCESS_SECRET', validatedConfig.JWT_ACCESS_SECRET],
        ['JWT_REFRESH_SECRET', validatedConfig.JWT_REFRESH_SECRET],
        ['RECO_INTERNAL_API_KEY', validatedConfig.RECO_INTERNAL_API_KEY],
        ['MEILI_MASTER_KEY', validatedConfig.MEILI_MASTER_KEY],
      ];
      for (const [name, value] of secretFields) {
        if (looksLikePlaceholder(value)) {
          throw new Error(
            `Environment validation failed: ${name} cannot use a placeholder value when APP_ENV=production`,
          );
        }
      }
      if (validatedConfig.JWT_ACCESS_SECRET === validatedConfig.JWT_REFRESH_SECRET) {
        throw new Error(
          'Environment validation failed: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production',
        );
      }
    }
  }

  return validatedConfig;
}
