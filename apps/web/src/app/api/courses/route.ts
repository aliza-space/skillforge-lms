import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const qs = request.nextUrl.searchParams.toString();
  const nestPath = qs ? `/courses?${qs}` : '/courses';
  return proxyBffRequest(request, nestPath, { method: 'GET', requireAuth: false });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return proxyBffRequest(request, '/courses', {
    method: 'POST',
    requireAuth: true,
    hasBody: true,
  });
}
