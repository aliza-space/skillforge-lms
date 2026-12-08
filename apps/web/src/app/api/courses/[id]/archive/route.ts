import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyBffRequest(request, `/courses/${encodeURIComponent(id)}/archive`, {
    method: 'POST',
    requireAuth: true,
  });
}
