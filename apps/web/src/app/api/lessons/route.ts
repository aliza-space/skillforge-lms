import { NextRequest, NextResponse } from 'next/server';
import { proxyBffRequest } from '@/lib/auth-bff';

export async function POST(request: NextRequest): Promise<NextResponse> {
  return proxyBffRequest(request, '/lessons', {
    method: 'POST',
    requireAuth: true,
    hasBody: true,
  });
}
