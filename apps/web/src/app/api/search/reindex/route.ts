import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const qs = request.nextUrl.searchParams.toString();
  const nestPath = qs ? `/search/reindex?${qs}` : '/search/reindex';
  return proxyBffRequest(request, nestPath, { method: 'POST', requireAuth: true });
}
