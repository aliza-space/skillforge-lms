import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const qs = request.nextUrl.searchParams.toString();
  const nestPath = qs ? `/recommend/user?${qs}` : '/recommend/user';
  return proxyBffRequest(request, nestPath, { method: 'GET', requireAuth: true });
}
