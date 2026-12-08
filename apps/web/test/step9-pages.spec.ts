import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '@/components/AuthProvider';
import { ApiClientError } from '@/lib/api-client';
import type { AuthUser } from '@/types/lms';

const authState: AuthContextValue = {
  user: null,
  loading: false,
  error: null,
  refreshSession: vi.fn().mockResolvedValue(null),
  setSessionUser: vi.fn(),
  signOut: vi.fn().mockResolvedValue(undefined),
};

const routeState = {
  id: 'course-route-1',
};

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => authState,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useParams: () => routeState,
  useSearchParams: () => new URLSearchParams(),
}));

import AdminDashboardPage from '@/app/admin/page';
import CourseDetailPage, { fetchSimilarForCourse } from '@/app/courses/[id]/page';
import LearnerDashboardPage, {
  classifyAnalyticsError,
  LearnerAnalyticsView,
} from '@/app/dashboard/page';
import CourseAnalyticsPage, {
  CourseAnalyticsView,
  fetchCourseAnalyticsState,
} from '@/app/instructor/courses/[id]/analytics/page';
import HomePage, {
  fetchForYouState,
  HomePageView,
  resolveVisibleForYou,
  type ScopedForYouState,
} from '@/app/page';
import SkillGapPage, {
  SkillGapResultsView,
  submitSkillGapAnalysis,
} from '@/app/skill-gap/page';
import { RecommendationSection } from '@/components/RecommendationSection';

function setMockUser(user: AuthUser | null, loading = false) {
  authState.user = user;
  authState.loading = loading;
}

describe('Step 9 Page-Level & Recommendation Placement Verification', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    setMockUser(null, false);
    routeState.id = 'course-route-1';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('1 & 2. Home page shows personalized recommendations for authenticated student and hides them from anonymous visitors', async () => {
    // Anonymous visitor SSR check
    setMockUser(null, false);
    const anonHtml = renderToStaticMarkup(React.createElement(HomePage));
    expect(anonHtml).toContain('Trending Courses');
    expect(anonHtml).toContain('Sign in for Personalized Feed');
    expect(anonHtml).not.toContain('Recommended For You');

    // Authenticated student SSR check + BFF fetch & HomePageView rendering
    const student: AuthUser = {
      id: 'student-1',
      email: 'student1@fsd2.local',
      name: 'Student One',
      role: 'STUDENT',
    };
    setMockUser(student, false);
    const authedInitialHtml = renderToStaticMarkup(React.createElement(HomePage));
    expect(authedInitialHtml).toContain('Recommended For You');
    expect(authedInitialHtml).toContain('Trending Courses');

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          strategy: 'HYBRID',
          cached: false,
          generatedAt: '2026-12-07T00:00:00.000Z',
          items: [
            {
              courseId: 'rec-course-1',
              title: 'TypeScript Microservices Architecture',
              slug: 'ts-microservices',
              category: 'Backend',
              level: 'INTERMEDIATE',
              averageRating: 4.8,
              ratingsCount: 19,
              enrollmentsCount: 112,
              score: 0.91,
              reason: 'Matches your Backend & TypeScript goals',
              matchedSkills: ['typescript', 'postgresql'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock;

    const loaded = await fetchForYouState(student.id);
    const visible = resolveVisibleForYou(student, loaded);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/recommend/user?limit=4&exclude_enrolled=true');
    const renderedAuthedView = renderToStaticMarkup(
      React.createElement(HomePageView, {
        user: student,
        searchQuery: '',
        onSearchQueryChange: vi.fn(),
        onSearchSubmit: vi.fn(),
        forYou: {
          loading: visible.loading,
          error: visible.error,
          items: visible.items,
          strategy: visible.strategy,
          onRetry: vi.fn(),
          onItemClick: vi.fn(),
        },
        trending: {
          loading: false,
          error: null,
          items: [],
          onRetry: vi.fn(),
          onItemClick: vi.fn(),
        },
      }),
    );
    expect(renderedAuthedView).toContain('Recommended For You');
    expect(renderedAuthedView).toContain('TypeScript Microservices Architecture');
    expect(renderedAuthedView).toContain('Strategy: HYBRID');
  });

  it('3. Recommendation API failure renders an explicit error alert and supports retry recovery', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        new Response(JSON.stringify({ message: 'Recommender service offline' }), { status: 503 }),
      )
      .mockImplementationOnce(async () =>
        new Response(
          JSON.stringify({
            strategy: 'HYBRID',
            cached: false,
            generatedAt: '2026-12-07T00:00:00.000Z',
            items: [
              {
                courseId: 'recovered-1',
                title: 'Recovered GraphQL APIs',
                slug: 'recovered-graphql',
                category: 'API Design',
                level: 'BEGINNER',
                averageRating: 4.5,
                ratingsCount: 5,
                enrollmentsCount: 22,
                score: 0.85,
                reason: 'Popular in your category',
                matchedSkills: ['graphql'],
              },
            ],
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock;

    const failedState = await fetchForYouState('student-1');
    expect(failedState.error).toBe('Recommender service offline');
    expect(failedState.items).toHaveLength(0);

    const onRetry = vi.fn();
    const errorHtml = renderToStaticMarkup(
      React.createElement(HomePageView, {
        user: { id: 'student-1', email: 's@fsd2.local', name: 'S', role: 'STUDENT' },
        searchQuery: '',
        onSearchQueryChange: vi.fn(),
        onSearchSubmit: vi.fn(),
        forYou: {
          loading: failedState.loading,
          error: failedState.error,
          items: failedState.items,
          onRetry,
          onItemClick: vi.fn(),
        },
        trending: { loading: false, error: null, items: [], onRetry: vi.fn(), onItemClick: vi.fn() },
      }),
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Recommender service offline');
    expect(errorHtml).toContain('Retry');

    // Retry fetch succeeds
    const retriedState = await fetchForYouState('student-1');
    expect(retriedState.error).toBeNull();
    expect(retriedState.items[0].title).toBe('Recovered GraphQL APIs');
  });

  it('4 & 5. Course detail uses route course_id and excludes the current course from Similar Courses', async () => {
    routeState.id = 'course-uuid-self';
    const initialCourseHtml = renderToStaticMarkup(React.createElement(CourseDetailPage));
    expect(initialCourseHtml).toBeTruthy();

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          strategy: 'CONTENT_SIMILARITY',
          cached: false,
          generatedAt: '2026-12-07T00:00:00.000Z',
          items: [
            {
              courseId: 'course-uuid-self',
              title: 'Self Course Should Be Filtered',
              slug: 'self-course',
              category: 'Web',
              level: 'BEGINNER',
              averageRating: 5,
              ratingsCount: 10,
              enrollmentsCount: 50,
              score: 1.0,
              reason: 'Identical course',
              matchedSkills: ['react'],
            },
            {
              courseId: 'course-uuid-peer',
              title: 'Advanced React State Patterns',
              slug: 'react-patterns',
              category: 'Web',
              level: 'INTERMEDIATE',
              averageRating: 4.7,
              ratingsCount: 8,
              enrollmentsCount: 40,
              score: 0.88,
              reason: 'Shared skills: react, typescript',
              matchedSkills: ['react', 'typescript'],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    globalThis.fetch = fetchMock;

    const similar = await fetchSimilarForCourse('course-uuid-self');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/recommend/similar?course_id=course-uuid-self&limit=6',
    );
    expect(similar.items.map((i) => i.id)).toEqual(['course-uuid-peer']);

    const sectionHtml = renderToStaticMarkup(
      React.createElement(RecommendationSection, {
        title: 'Similar Courses',
        strategy: similar.strategy,
        loading: false,
        error: null,
        items: similar.items,
      }),
    );
    expect(sectionHtml).toContain('Advanced React State Patterns');
    expect(sectionHtml).not.toContain('Self Course Should Be Filtered');
  });

  it('6. Skill-gap page validates inputs, submits POST /api/recommend/skillgap, and renders results', async () => {
    const pageHtml = renderToStaticMarkup(React.createElement(SkillGapPage));
    expect(pageHtml).toContain('Skill-Gap Analyzer');
    expect(pageHtml).toContain('Analyze Skill Gaps');

    await expect(submitSkillGapAnalysis({ targetSkillsText: ' ,  ' })).rejects.toThrow(
      'Enter at least one target skill',
    );

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          strategy: 'SKILL_GAP',
          cached: false,
          generatedAt: '2026-12-07T00:00:00.000Z',
          currentSkills: ['sql'],
          targetSkills: ['python', 'fastapi', 'sql'],
          missingSkills: ['python', 'fastapi'],
          coveragePercent: 33.3,
          items: [
            {
              courseId: 'sg-1',
              title: 'FastAPI Production Services',
              slug: 'fastapi-prod',
              category: 'Backend',
              level: 'INTERMEDIATE',
              averageRating: 4.9,
              score: 0.94,
              coveredMissingSkills: ['python', 'fastapi'],
              reason: 'Covers 2 missing skills: python, fastapi',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    globalThis.fetch = fetchMock;

    const result = await submitSkillGapAnalysis({
      targetSkillsText: 'Python, FastAPI, sql',
      currentSkillsText: 'SQL',
      targetRole: 'Backend Engineer',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/recommend/skillgap');
    expect(JSON.parse(init.body as string)).toEqual({
      targetSkills: ['python', 'fastapi', 'sql'],
      currentSkills: ['sql'],
      targetRole: 'Backend Engineer',
      limit: 8,
    });

    const resultsHtml = renderToStaticMarkup(
      React.createElement(SkillGapResultsView, { result }),
    );
    expect(resultsHtml).toContain('33%');
    expect(resultsHtml).toContain('Missing Skills (2)');
    expect(resultsHtml).toContain('FastAPI Production Services');
    expect(resultsHtml).toContain('Covers 2 missing skills: python, fastapi');
  });

  it('7. Learner analytics blocks anonymous users and handles 401 expired or 403 forbidden sessions cleanly', () => {
    setMockUser(null, false);
    const anonDash = renderToStaticMarkup(React.createElement(LearnerDashboardPage));
    expect(anonDash).toContain('Sign in to view your learning dashboard and analytics.');
    expect(anonDash).toContain('/login');

    const expiredErr = classifyAnalyticsError(
      new ApiClientError(401, 'Access token expired'),
      'Fallback',
    );
    const expiredHtml = renderToStaticMarkup(
      React.createElement(LearnerAnalyticsView, {
        analytics: null,
        loading: false,
        error: expiredErr,
        onRetry: vi.fn(),
      }),
    );
    expect(expiredHtml).toContain('Session Expired (401)');
    expect(expiredHtml).toContain('Sign in again');
    expect(expiredHtml).not.toContain('Retry');

    const forbiddenErr = classifyAnalyticsError(
      new ApiClientError(403, 'Forbidden resource'),
      'Fallback',
    );
    const forbiddenHtml = renderToStaticMarkup(
      React.createElement(LearnerAnalyticsView, {
        analytics: null,
        loading: false,
        error: forbiddenErr,
        onRetry: vi.fn(),
      }),
    );
    expect(forbiddenHtml).toContain('Access Restricted (403)');
    expect(forbiddenHtml).not.toContain('Retry');
  });

  it('8. Instructor course analytics surfaces 403 ownership denial without leaking metrics or exposing Retry', async () => {
    setMockUser({ id: 'inst-2', email: 'inst2@fsd2.local', name: 'Inst 2', role: 'INSTRUCTOR' });
    renderToStaticMarkup(React.createElement(CourseAnalyticsPage));

    globalThis.fetch = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ message: 'You do not own this course', code: 'FORBIDDEN' }), {
        status: 403,
      }),
    );

    const state = await fetchCourseAnalyticsState('course-owned-by-inst-1');
    expect(state.data).toBeNull();
    expect(state.error?.status).toBe(403);

    const html = renderToStaticMarkup(
      React.createElement(CourseAnalyticsView, {
        data: state.data,
        loading: false,
        error: state.error,
        fromDate: '',
        toDate: '',
        onFromChange: vi.fn(),
        onToChange: vi.fn(),
        onFilterSubmit: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(html).toContain('Access Restricted (403)');
    expect(html).toContain('You do not own this course');
    expect(html).not.toContain('Rating Distribution');
    expect(html).not.toContain('Retry');
  });

  it('9. Admin analytics enforces ADMIN role and renders 403 denial for students and instructors', () => {
    setMockUser({ id: 'stu-1', email: 'stu@fsd2.local', name: 'Student', role: 'STUDENT' });
    const studentHtml = renderToStaticMarkup(React.createElement(AdminDashboardPage));
    expect(studentHtml).toContain('Administrator access required (403)');
    expect(studentHtml).toContain('Your role (STUDENT) cannot access');
    expect(studentHtml).not.toContain('Platform Overview &amp; Search Operations');

    setMockUser({ id: 'inst-1', email: 'inst@fsd2.local', name: 'Instructor', role: 'INSTRUCTOR' });
    const instructorHtml = renderToStaticMarkup(React.createElement(AdminDashboardPage));
    expect(instructorHtml).toContain('Administrator access required (403)');
    expect(instructorHtml).toContain('Your role (INSTRUCTOR) cannot access');

    setMockUser({ id: 'adm-1', email: 'adm@fsd2.local', name: 'Admin', role: 'ADMIN' });
    const adminHtml = renderToStaticMarkup(React.createElement(AdminDashboardPage));
    expect(adminHtml).toContain('Platform Overview &amp; Search Operations');
  });

  it('10. Switching accounts or logging out immediately clears previous user-specific recommendations & keyed state', () => {
    const userA: AuthUser = { id: 'user-a', email: 'a@fsd2.local', name: 'Alice', role: 'STUDENT' };
    const userB: AuthUser = { id: 'user-b', email: 'b@fsd2.local', name: 'Bob', role: 'STUDENT' };

    const stateOwnedByA: ScopedForYouState = {
      ownerId: userA.id,
      strategy: 'HYBRID',
      loading: false,
      error: null,
      items: [
        {
          id: 'alice-secret-course',
          title: 'Alice Private Next Pick',
          category: 'AI',
          level: 'ADVANCED',
          ratingsCount: 3,
        },
      ],
    };

    // Visible while User A is active
    const visibleForA = resolveVisibleForYou(userA, stateOwnedByA);
    expect(visibleForA.items).toHaveLength(1);
    expect(visibleForA.items[0].id).toBe('alice-secret-course');

    // Switched to User B before User B's fetch returns: zero stale items from User A
    const visibleOnSwitchToB = resolveVisibleForYou(userB, stateOwnedByA);
    expect(visibleOnSwitchToB.items).toHaveLength(0);
    expect(visibleOnSwitchToB.loading).toBe(true);
    expect(visibleOnSwitchToB.strategy).toBeUndefined();

    // Signed out cleanly: empty and not loading
    const visibleAfterLogout = resolveVisibleForYou(null, stateOwnedByA);
    expect(visibleAfterLogout.items).toHaveLength(0);
    expect(visibleAfterLogout.loading).toBe(false);

    // Verify user-scoped pages key their stateful inner components by user.id
    const dashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/dashboard/page.tsx'),
      'utf8',
    );
    const analyticsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/instructor/courses/[id]/analytics/page.tsx'),
      'utf8',
    );
    const adminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/admin/page.tsx'),
      'utf8',
    );
    expect(dashboardSrc).toContain('key={user.id}');
    expect(analyticsSrc).toContain('key={`${user.id}:${courseId}`}');
    expect(adminSrc).toContain('key={user.id}');
  });
});
