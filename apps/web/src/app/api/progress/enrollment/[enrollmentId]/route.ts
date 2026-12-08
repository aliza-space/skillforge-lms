import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ enrollmentId: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { enrollmentId } = await context.params;
  return proxyBffRequest(request, `/progress/enrollment/${encodeURIComponent(enrollmentId)}`, {
    method: 'GET',
    requireAuth: true,
  });
}
