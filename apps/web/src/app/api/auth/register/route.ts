import { NextRequest, NextResponse } from 'next/server';
import {
  buildErrorResponse,
  callNestApi,
  NestAuthPayload,
  setAuthCookies,
} from '@/lib/auth-bff';

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return buildErrorResponse(400, 'Invalid JSON request body', 'INVALID_JSON', '/api/auth/register');
  }

  try {
    const upstream = await callNestApi('/auth/register', { method: 'POST', body });
    if (upstream.status >= 400) {
      return NextResponse.json(upstream.data, { status: upstream.status });
    }

    const authPayload = upstream.data as NestAuthPayload;
    const response = NextResponse.json({ user: authPayload.user }, { status: upstream.status });
    setAuthCookies(response, authPayload.tokens);
    return response;
  } catch {
    return buildErrorResponse(
      502,
      'Authentication service unavailable',
      'AUTH_UPSTREAM_UNAVAILABLE',
      '/api/auth/register',
    );
  }
}
