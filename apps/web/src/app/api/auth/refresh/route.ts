import { NextRequest, NextResponse } from 'next/server';
import {
  buildErrorResponse,
  callNestApi,
  clearAuthCookies,
  NestAuthPayload,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '@/lib/auth-bff';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refreshToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;
  if (!refreshToken) {
    return buildErrorResponse(401, 'Refresh token missing', 'UNAUTHORIZED', '/api/auth/refresh');
  }

  try {
    const upstream = await callNestApi('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });

    if (upstream.status >= 400) {
      const errResponse = NextResponse.json(upstream.data, { status: upstream.status });
      clearAuthCookies(errResponse);
      return errResponse;
    }

    const authPayload = upstream.data as NestAuthPayload;
    const response = NextResponse.json({ user: authPayload.user }, { status: 200 });
    setAuthCookies(response, authPayload.tokens);
    return response;
  } catch {
    return buildErrorResponse(
      502,
      'Authentication service unavailable',
      'AUTH_UPSTREAM_UNAVAILABLE',
      '/api/auth/refresh',
    );
  }
}
