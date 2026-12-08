import { NextRequest, NextResponse } from 'next/server';
import { getNestApiBaseUrl } from '@/lib/auth-bff';

/**
 * Web BFF health & readiness probe.
 * - ?probe=live returns 200 immediately if the Next.js server process is responsive.
 * - Default readiness verifies upstream NestJS /health/ready without exposing secrets.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const probeMode = request.nextUrl.searchParams.get('probe');
  const timestamp = new Date().toISOString();

  if (probeMode === 'live') {
    return NextResponse.json({
      status: 'ok',
      service: 'web',
      timestamp,
    });
  }

  const target = `${getNestApiBaseUrl()}/health/ready`;
  try {
    const res = await fetch(target, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          status: 'degraded',
          service: 'web',
          api: 'degraded',
          timestamp,
        },
        { status: 503 },
      );
    }

    return NextResponse.json({
      status: 'ok',
      service: 'web',
      api: 'up',
      timestamp,
    });
  } catch {
    return NextResponse.json(
      {
        status: 'degraded',
        service: 'web',
        api: 'down',
        timestamp,
      },
      { status: 503 },
    );
  }
}
