import { NextRequest, NextResponse } from 'next/server';
import {
  ACCESS_COOKIE_NAME,
  buildErrorResponse,
  callNestApi,
  clearAuthCookies,
  NestAuthPayload,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '@/lib/auth-bff';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const accessToken = request.cookies.get(ACCESS_COOKIE_NAME)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;

  if (!accessToken && !refreshToken) {
    return buildErrorResponse(401, 'Authentication required', 'UNAUTHORIZED', '/api/auth/me');
  }

  try {
    if (accessToken) {
      const meResponse = await callNestApi('/auth/me', {
        method: 'GET',
        accessToken,
      });

      if (meResponse.status === 200) {
        return NextResponse.json({ user: meResponse.data }, { status: 200 });
      }

      if (meResponse.status !== 401 || !refreshToken) {
        const res = NextResponse.json(meResponse.data, { status: meResponse.status });
        if (meResponse.status === 401) {
          clearAuthCookies(res);
        }
        return res;
      }
    }

    // Attempt transparent refresh using HttpOnly refresh cookie.
    const refreshResponse = await callNestApi('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });

    if (refreshResponse.status >= 400) {
      const failed = NextResponse.json(refreshResponse.data, { status: refreshResponse.status });
      clearAuthCookies(failed);
      return failed;
    }

    const refreshed = refreshResponse.data as NestAuthPayload;
    const retriedMe = await callNestApi('/auth/me', {
      method: 'GET',
      accessToken: refreshed.tokens.accessToken,
    });

    if (retriedMe.status >= 400) {
      const failedMe = NextResponse.json(retriedMe.data, { status: retriedMe.status });
      clearAuthCookies(failedMe);
      return failedMe;
    }

    const okResponse = NextResponse.json({ user: retriedMe.data }, { status: 200 });
    setAuthCookies(okResponse, refreshed.tokens);
    return okResponse;
  } catch {
    return buildErrorResponse(
      502,
      'Authentication service unavailable',
      'AUTH_UPSTREAM_UNAVAILABLE',
      '/api/auth/me',
    );
  }
}
