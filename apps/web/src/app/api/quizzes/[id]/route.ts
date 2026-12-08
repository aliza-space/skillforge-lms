import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/quizzes/${encodeURIComponent(id)}`, {
    method: 'GET',
    requireAuth: true,
  });
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/quizzes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    requireAuth: true,
    hasBody: true,
  });
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/quizzes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}
