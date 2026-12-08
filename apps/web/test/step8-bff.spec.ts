import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as courseAnalyticsGet } from '@/app/api/analytics/courses/[id]/route';
import { GET as learnerAnalyticsGet } from '@/app/api/analytics/learner/me/route';
import { GET as adminOverviewGet } from '@/app/api/analytics/overview/route';
import { GET as similarGet } from '@/app/api/recommend/similar/route';
import { POST as skillgapPost } from '@/app/api/recommend/skillgap/route';
import { GET as trendingGet } from '@/app/api/recommend/trending/route';
import { GET as userRecoGet } from '@/app/api/recommend/user/route';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '@/lib/auth-bff';

describe('Step 8 Next.js Recommendation & Analytics BFF Routes', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://localhost:3001/api/v1');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('enforces auth cookies on personalized recommendations and analytics while allowing public similar/trending', async () => {
    const unauthUserReco = await userRecoGet(
      new NextRequest('http://localhost:3000/api/recommend/user'),
    );
    expect(unauthUserReco.status).toBe(401);

    const unauthSkillgap = await skillgapPost(
      new NextRequest('http://localhost:3000/api/recommend/skillgap', {
        method: 'POST',
        body: JSON.stringify({ targetSkills: ['Docker'] }),
      }),
    );
    expect(unauthSkillgap.status).toBe(401);

    const unauthLearner = await learnerAnalyticsGet(
      new NextRequest('http://localhost:3000/api/analytics/learner/me'),
    );
    expect(unauthLearner.status).toBe(401);

    const unauthOverview = await adminOverviewGet(
      new NextRequest('http://localhost:3000/api/analytics/overview'),
    );
    expect(unauthOverview.status).toBe(401);

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ strategy: 'TRENDING', cached: false, items: [] }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock;

    const simRes = await similarGet(
      new NextRequest('http://localhost:3000/api/recommend/similar?course_id=c-1&limit=4'),
    );
    expect(simRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/recommend/similar?course_id=c-1&limit=4',
      expect.objectContaining({ method: 'GET' }),
    );

    const trendRes = await trendingGet(
      new NextRequest('http://localhost:3000/api/recommend/trending?limit=3'),
    );
    expect(trendRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/recommend/trending?limit=3',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('forwards cookies as Bearer tokens, performs silent token refresh on 401, and never exposes secrets or tokens', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Expired' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 'u1' },
            tokens: { accessToken: 'new-access', refreshToken: 'new-refresh' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            course: { id: 'c1', title: 'Course' },
            viewsCount: 10,
            conversionRate: 20,
          }),
          { status: 200 },
        ),
      );
    global.fetch = fetchMock;

    const req = new NextRequest(
      'http://localhost:3000/api/analytics/courses/c1?from=2026-12-01T00:00:00Z',
      {
        headers: {
          cookie: `${ACCESS_COOKIE_NAME}=expired-access; ${REFRESH_COOKIE_NAME}=valid-refresh`,
        },
      },
    );

    const res = await courseAnalyticsGet(req, { params: Promise.resolve({ id: 'c1' }) });
    const bodyText = await res.text();

    expect(res.status).toBe(200);
    expect(bodyText).not.toContain('new-access');
    expect(bodyText).not.toContain('new-refresh');
    expect(bodyText).not.toContain('RECO_INTERNAL_API_KEY');
    expect(res.headers.get('set-cookie')).toContain(`${ACCESS_COOKIE_NAME}=new-access`);

    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'http://localhost:3001/api/v1/analytics/courses/c1?from=2026-12-01T00%3A00%3A00Z',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer new-access' }),
      }),
    );
  });
});
