import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/lessons/${encodeURIComponent(id)}`, {
    method: 'GET',
    requireAuth: false,
  });
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/lessons/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    requireAuth: true,
    hasBody: true,
  });
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/lessons/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}
