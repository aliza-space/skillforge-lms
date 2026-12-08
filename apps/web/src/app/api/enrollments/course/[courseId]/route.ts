import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ courseId: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { courseId } = await context.params;
  const qs = request.nextUrl.searchParams.toString();
  const base = `/enrollments/course/${encodeURIComponent(courseId)}`;
  return proxyBffRequest(request, qs ? `${base}?${qs}` : base, {
    method: 'GET',
    requireAuth: true,
  });
}
