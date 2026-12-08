import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  analyzeSkillGap,
  getAdminOverviewAnalytics,
  getCourseAnalytics,
  getLearnerAnalytics,
  getMe,
  getSimilarCourses,
  getTrendingCourses,
  getUserRecommendations,
  logout,
  recordInteractionSafe,
  searchCourses,
  triggerSearchReindex,
} from '@/lib/api-client';
import { normalizeSkillList } from '@/app/skill-gap/page';

function mockFetchJson(status: number, body: unknown) {
  return vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
}

describe('Step 9 BFF API Client', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('unwraps { user } returned by /api/auth/me cleanly', async () => {
    globalThis.fetch = mockFetchJson(200, {
      user: { id: 'u-1', email: 'u@fsd2.local', name: 'User One', role: 'STUDENT' },
    });

    const user = await getMe();
    expect(user.id).toBe('u-1');
    expect(user.role).toBe('STUDENT');
  });

  it('fetches personalized recommendations strictly from same-origin BFF with credentials', async () => {
    const fetchMock = mockFetchJson(200, {
      strategy: 'HYBRID',
      cached: false,
      generatedAt: '2026-12-07T00:00:00.000Z',
      items: [
        {
          courseId: 'c-1',
          title: 'Distributed Systems',
          slug: 'distributed-systems',
          category: 'Backend',
          level: 'INTERMEDIATE',
          averageRating: 4.8,
          ratingsCount: 12,
          enrollmentsCount: 54,
          score: 0.92,
          reason: 'Matches your TypeScript & PostgreSQL skills',
          matchedSkills: ['typescript', 'postgresql'],
        },
      ],
    });
    globalThis.fetch = fetchMock;

    const result = await getUserRecommendations({ limit: 4, excludeEnrolled: true });

    expect(result.strategy).toBe('HYBRID');
    expect(result.items).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/recommend/user?limit=4&exclude_enrolled=true');
    expect(url).not.toContain('3001');
    expect(url).not.toContain('8000');
    expect(init.credentials).toBe('include');
  });

  it('requests similar courses with course_id query parameter and trending courses cleanly', async () => {
    const fetchMock = mockFetchJson(200, {
      strategy: 'CONTENT_SIMILARITY',
      cached: true,
      generatedAt: '2026-12-07T00:00:00.000Z',
      items: [],
    });
    globalThis.fetch = fetchMock;

    await getSimilarCourses('course-uuid-123', 6);
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/recommend/similar?course_id=course-uuid-123&limit=6',
    );

    await getTrendingCourses(8);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/recommend/trending?limit=8');
  });

  it('submits skill-gap payload via POST /api/recommend/skillgap and normalizes inputs', async () => {
    expect(normalizeSkillList(' TypeScript, react , typescript ,, SQL ')).toEqual([
      'typescript',
      'react',
      'sql',
    ]);

    const fetchMock = mockFetchJson(200, {
      strategy: 'SKILL_GAP',
      cached: false,
      generatedAt: '2026-12-07T00:00:00.000Z',
      currentSkills: ['sql'],
      targetSkills: ['python', 'fastapi'],
      missingSkills: ['python', 'fastapi'],
      coveragePercent: 33.3,
      items: [],
    });
    globalThis.fetch = fetchMock;

    const response = await analyzeSkillGap({
      targetSkills: ['python', 'fastapi'],
      currentSkills: ['sql'],
      targetRole: 'Backend Engineer',
    });

    expect(response.missingSkills).toEqual(['python', 'fastapi']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/recommend/skillgap');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      targetSkills: ['python', 'fastapi'],
      currentSkills: ['sql'],
      targetRole: 'Backend Engineer',
    });
  });

  it('forwards Meilisearch catalog search parameters properly', async () => {
    const fetchMock = mockFetchJson(200, {
      data: [],
      meta: { total: 0, page: 2, limit: 12, totalPages: 1, hasNextPage: false, hasPrevPage: true },
      facets: {},
    });
    globalThis.fetch = fetchMock;

    await searchCourses({
      q: 'python',
      level: 'BEGINNER',
      skills: ['python', 'fastapi'],
      minRating: 4,
      sort: 'rating',
      page: 2,
      limit: 12,
    });

    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/search/courses?q=python&level=BEGINNER&skills=python&skills=fastapi&minRating=4&sort=rating&page=2&limit=12',
    );
  });

  it('handles 403 authorization errors on course & admin analytics without dropping status codes', async () => {
    globalThis.fetch = mockFetchJson(403, {
      message: 'You do not own this course',
      code: 'FORBIDDEN',
    });

    await expect(getCourseAnalytics('course-1')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 403,
      code: 'FORBIDDEN',
      message: 'You do not own this course',
    });

    await expect(
      getAdminOverviewAnalytics({ from: '2026-12-01', to: '2026-12-07', page: 1 }),
    ).rejects.toBeInstanceOf(ApiClientError);
  });

  it('requests learner analytics, logout, and admin reindex cleanly through /api/*', async () => {
    const fetchMock = mockFetchJson(200, { ok: true });
    globalThis.fetch = fetchMock;

    await getLearnerAnalytics({ from: '2026-11-01', to: '2026-12-01' });
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/analytics/learner/me?from=2026-11-01&to=2026-12-01',
    );

    await logout();
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/logout');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');

    await triggerSearchReindex();
    expect(fetchMock.mock.calls[2][0]).toBe('/api/search/reindex');
  });

  it('swallows telemetry failures gracefully in recordInteractionSafe', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));

    await expect(
      recordInteractionSafe({
        eventType: 'RECOMMENDATION_CLICK',
        courseId: 'c-1',
        source: 'home_trending',
      }),
    ).resolves.toBeUndefined();
  });
});
