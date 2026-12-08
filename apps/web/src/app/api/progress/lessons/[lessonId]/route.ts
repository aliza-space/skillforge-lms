import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ lessonId: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { lessonId } = await context.params;
  return proxyBffRequest(request, `/progress/lessons/${encodeURIComponent(lessonId)}`, {
    method: 'PATCH',
    requireAuth: true,
    hasBody: true,
  });
}
