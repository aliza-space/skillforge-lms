import { SetMetadata } from '@nestjs/common';

export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

/**
 * Allows unauthenticated requests while still validating a Bearer token if provided.
 */
export const OptionalAuth = (): ReturnType<typeof SetMetadata> =>
  SetMetadata(IS_OPTIONAL_AUTH_KEY, true);
