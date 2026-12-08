import { NextRequest, NextResponse } from 'next/server';

export const ACCESS_COOKIE_NAME = 'fsd2_access_token';
export const REFRESH_COOKIE_NAME = 'fsd2_refresh_token';

const ACCESS_COOKIE_MAX_AGE_SECONDS = 15 * 60;
const REFRESH_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface BffUser {
  id: string;
  email: string;
  name: string;
  role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
  bio?: string | null;
  avatarUrl?: string | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
  userSkills?: unknown[];
}

export interface NestAuthPayload {
  user: BffUser;
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresIn: string;
  };
}

export interface CookieOptions {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
}

export function getNestApiBaseUrl(): string {
  const url =
    process.env.API_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'http://localhost:3001/api/v1';
  return url.replace(/\/+$/, '');
}

export function isProductionEnv(): boolean {
  if (process.env.COOKIE_SECURE !== undefined) {
    return process.env.COOKIE_SECURE === 'true';
  }
  return process.env.NODE_ENV === 'production' && process.env.APP_ENV !== 'development';
}

export function getAccessCookieOptions(maxAge = ACCESS_COOKIE_MAX_AGE_SECONDS): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProductionEnv(),
    path: '/',
    maxAge,
  };
}

export function getRefreshCookieOptions(maxAge = REFRESH_COOKIE_MAX_AGE_SECONDS): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProductionEnv(),
    path: '/api/auth',
    maxAge,
  };
}

export function setAuthCookies(
  response: NextResponse,
  tokens: { accessToken: string; refreshToken: string },
): void {
  response.cookies.set(ACCESS_COOKIE_NAME, tokens.accessToken, getAccessCookieOptions());
  response.cookies.set(REFRESH_COOKIE_NAME, tokens.refreshToken, getRefreshCookieOptions());
}

export function clearAuthCookies(response: NextResponse): void {
  response.cookies.set(ACCESS_COOKIE_NAME, '', getAccessCookieOptions(0));
  response.cookies.set(REFRESH_COOKIE_NAME, '', getRefreshCookieOptions(0));
}

export async function callNestApi(
  path: string,
  init: {
    method: HttpMethod;
    body?: unknown;
    accessToken?: string;
  },
): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (init.accessToken) {
    headers.Authorization = `Bearer ${init.accessToken}`;
  }

  const response = await fetch(`${getNestApiBaseUrl()}${path}`, {
    method: init.method,
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = { message: text };
    }
  }

  return { status: response.status, data };
}

export function buildErrorResponse(
  statusCode: number,
  message: string,
  code: string,
  path: string,
): NextResponse {
  const errorLabel =
    statusCode === 401
      ? 'Unauthorized'
      : statusCode === 400
        ? 'Bad Request'
        : statusCode === 502
          ? 'Bad Gateway'
          : 'Error';

  return NextResponse.json(
    {
      statusCode,
      error: errorLabel,
      code,
      message,
      path,
      timestamp: new Date().toISOString(),
    },
    { status: statusCode },
  );
}

/**
 * Proxies a BFF request to NestJS using HttpOnly session cookies, performing a
 * single transparent refresh when an access token has expired and a refresh cookie exists.
 */
export async function proxyBffRequest(
  request: NextRequest,
  nestPath: string,
  options: {
    method: HttpMethod;
    requireAuth: boolean;
    hasBody?: boolean;
  },
): Promise<NextResponse> {
  const accessToken = request.cookies.get(ACCESS_COOKIE_NAME)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;

  if (options.requireAuth && !accessToken && !refreshToken) {
    return buildErrorResponse(
      401,
      'Authentication required',
      'UNAUTHORIZED',
      request.nextUrl.pathname,
    );
  }

  let body: unknown;
  if (options.hasBody) {
    try {
      body = await request.json();
    } catch {
      return buildErrorResponse(
        400,
        'Invalid JSON request body',
        'INVALID_JSON',
        request.nextUrl.pathname,
      );
    }
  }

  try {
    let activeAccess = accessToken;
    let rotatedTokens: { accessToken: string; refreshToken: string } | undefined;

    if (options.requireAuth && !activeAccess && refreshToken) {
      const refreshRes = await callNestApi('/auth/refresh', {
        method: 'POST',
        body: { refreshToken },
      });
      if (refreshRes.status >= 400) {
        const failed = NextResponse.json(refreshRes.data, { status: refreshRes.status });
        clearAuthCookies(failed);
        return failed;
      }
      const refreshed = refreshRes.data as NestAuthPayload;
      activeAccess = refreshed.tokens.accessToken;
      rotatedTokens = refreshed.tokens;
    }

    let upstream = await callNestApi(nestPath, {
      method: options.method,
      body,
      accessToken: activeAccess,
    });

    if (upstream.status === 401 && refreshToken && !rotatedTokens) {
      const refreshRes = await callNestApi('/auth/refresh', {
        method: 'POST',
        body: { refreshToken },
      });

      if (refreshRes.status >= 400) {
        const failed = NextResponse.json(refreshRes.data, { status: refreshRes.status });
        clearAuthCookies(failed);
        return failed;
      }

      const refreshed = refreshRes.data as NestAuthPayload;
      rotatedTokens = refreshed.tokens;

      upstream = await callNestApi(nestPath, {
        method: options.method,
        body,
        accessToken: refreshed.tokens.accessToken,
      });
    }

    const response = NextResponse.json(upstream.data, { status: upstream.status });
    if (rotatedTokens) {
      setAuthCookies(response, rotatedTokens);
    }
    return response;
  } catch {
    return buildErrorResponse(
      502,
      'Upstream API service unavailable',
      'API_UPSTREAM_UNAVAILABLE',
      request.nextUrl.pathname,
    );
  }
}
