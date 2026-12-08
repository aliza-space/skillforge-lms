import { NextRequest, NextResponse } from 'next/server';
import {
  ACCESS_COOKIE_NAME,
  callNestApi,
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
} from '@/lib/auth-bff';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const accessToken = request.cookies.get(ACCESS_COOKIE_NAME)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;

  if (accessToken) {
    try {
      await callNestApi('/auth/logout', {
        method: 'POST',
        accessToken,
        body: refreshToken ? { refreshToken } : {},
      });
    } catch {
      // Clear local cookies even if upstream call fails during logout.
    }
  }

  const response = NextResponse.json({ success: true }, { status: 200 });
  clearAuthCookies(response);
  return response;
}
