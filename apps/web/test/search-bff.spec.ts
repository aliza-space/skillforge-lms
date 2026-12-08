import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as searchCoursesGet } from '@/app/api/search/courses/route';
import { GET as outboxStatsGet } from '@/app/api/search/outbox/stats/route';
import { POST as recoverPost } from '@/app/api/search/recover/route';
import { POST as reindexPost } from '@/app/api/search/reindex/route';
import { ACCESS_COOKIE_NAME } from '@/lib/auth-bff';

describe('Next.js Search BFF Route Handlers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://localhost:3001/api/v1');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('forwards public GET /api/search/courses query parameters without leaking internal credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ id: 'c1', title: 'FastAPI Microservices' }],
          meta: { total: 1, page: 1, limit: 12, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          facets: { level: { INTERMEDIATE: 1 } },
        }),
        { status: 200 },
      ),
    );
    global.fetch = fetchMock;

    const req = new NextRequest(
      'http://localhost:3000/api/search/courses?q=FastAPI&level=INTERMEDIATE&skills=fastapi&sort=rating',
    );
    const res = await searchCoursesGet(req);
    const body = (await res.json()) as { data: unknown[]; facets: unknown };

    expect(res.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/search/courses?q=FastAPI&level=INTERMEDIATE&skills=fastapi&sort=rating',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(JSON.stringify(body)).not.toContain('MEILI_MASTER_KEY');
    expect(JSON.stringify(body)).not.toContain('localhost:3001');
  });

  it('blocks unauthenticated admin search operations with 401 and forwards Bearer cookie when signed in', async () => {
    const unauthReindex = await reindexPost(
      new NextRequest('http://localhost:3000/api/search/reindex', { method: 'POST' }),
    );
    expect(unauthReindex.status).toBe(401);

    const unauthRecover = await recoverPost(
      new NextRequest('http://localhost:3000/api/search/recover', { method: 'POST' }),
    );
    expect(unauthRecover.status).toBe(401);

    const unauthStats = await outboxStatsGet(
      new NextRequest('http://localhost:3000/api/search/outbox/stats'),
    );
    expect(unauthStats.status).toBe(401);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ indexedCount: 9 }), { status: 200 }),
    );
    global.fetch = fetchMock;

    const authedReindex = await reindexPost(
      new NextRequest('http://localhost:3000/api/search/reindex?async=true', {
        method: 'POST',
        headers: { cookie: `${ACCESS_COOKIE_NAME}=admin-jwt` },
      }),
    );
    expect(authedReindex.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/search/reindex?async=true',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer admin-jwt' }),
      }),
    );
  });
});
