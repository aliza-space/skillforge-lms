import 'reflect-metadata';
import { validateEnv } from '../src/config/env.validation';

describe('validateEnv', () => {
  const baseEnv = {
    DATABASE_URL: 'postgresql://lms_user:strongpass123@postgres:5432/lms_platform',
    REDIS_URL: 'redis://redis:6379',
    MEILI_MASTER_KEY: 'strong_meili_master_key_32_chars',
    JWT_ACCESS_SECRET: 'access_secret_production_value_1234',
    JWT_REFRESH_SECRET: 'refresh_secret_production_value_5678',
    RECO_INTERNAL_API_KEY: 'reco_internal_secret_key_9012',
  };

  it('requires RECO_INTERNAL_API_KEY when NODE_ENV=production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        APP_ENV: 'development',
        RECO_INTERNAL_API_KEY: '',
      }),
    ).toThrow(/RECO_INTERNAL_API_KEY/);
  });

  it('rejects placeholder secrets and duplicate JWT secrets when APP_ENV=production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        APP_ENV: 'production',
        JWT_ACCESS_SECRET: 'replace_with_jwt_access_secret_min_16_chars',
      }),
    ).toThrow(/placeholder/i);

    expect(() =>
      validateEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        APP_ENV: 'production',
        JWT_REFRESH_SECRET: baseEnv.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/distinct/i);
  });

  it('accepts strong unique secrets in strict production mode', () => {
    const validated = validateEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      APP_ENV: 'production',
    });

    expect(validated.NODE_ENV).toBe('production');
    expect(validated.APP_ENV).toBe('production');
  });
});
