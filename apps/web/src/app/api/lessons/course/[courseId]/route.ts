import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ courseId: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { courseId } = await context.params;
  return proxyBffRequest(request, `/lessons/course/${encodeURIComponent(courseId)}`, {
    method: 'GET',
    requireAuth: false,
  });
}
