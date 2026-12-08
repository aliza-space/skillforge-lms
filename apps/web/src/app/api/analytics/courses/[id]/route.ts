import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  const qs = request.nextUrl.searchParams.toString();
  const basePath = `/analytics/courses/${encodeURIComponent(id)}`;
  const nestPath = qs ? `${basePath}?${qs}` : basePath;
  return proxyBffRequest(request, nestPath, { method: 'GET', requireAuth: true });
}
