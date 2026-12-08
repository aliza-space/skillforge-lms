import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  const qs = request.nextUrl.searchParams.toString();
  const base = `/courses/${encodeURIComponent(id)}/ratings`;
  return proxyBffRequest(request, qs ? `${base}?${qs}` : base, {
    method: 'GET',
    requireAuth: false,
  });
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/courses/${encodeURIComponent(id)}/ratings`, {
    method: 'POST',
    requireAuth: true,
    hasBody: true,
  });
}
