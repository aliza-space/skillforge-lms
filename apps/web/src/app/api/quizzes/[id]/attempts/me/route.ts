import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/quizzes/${encodeURIComponent(id)}/attempts/me`, {
    method: 'GET',
    requireAuth: true,
  });
}
