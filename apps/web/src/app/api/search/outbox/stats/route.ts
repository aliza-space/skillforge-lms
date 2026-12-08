import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

export async function GET(request: NextRequest): Promise<NextResponse> {
  return proxyBffRequest(request, '/search/outbox/stats', { method: 'GET', requireAuth: true });
}
