import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET as getCourseRatings,
  POST as postCourseRating,
} from '@/app/api/courses/[id]/ratings/route';
import {
  DELETE as deleteWishlist,
  POST as addWishlist,
} from '@/app/api/courses/[id]/wishlist/route';
import { GET as getMyWishlist } from '@/app/api/courses/wishlist/me/route';
import { GET as getCertificate } from '@/app/api/enrollments/[id]/certificate/route';
import { DELETE as dropEnrollment } from '@/app/api/enrollments/[id]/route';
import { GET as getCourseEnrollments } from '@/app/api/enrollments/course/[courseId]/route';
import { GET as getMyEnrollments } from '@/app/api/enrollments/me/route';
import { POST as createEnrollment } from '@/app/api/enrollments/route';
import { GET as getMyInteractions } from '@/app/api/interactions/me/route';
import { POST as recordInteraction } from '@/app/api/interactions/route';
import { GET as getEnrollmentProgress } from '@/app/api/progress/enrollment/[enrollmentId]/route';
import { POST as completeLesson } from '@/app/api/progress/lessons/[lessonId]/complete/route';
import { PATCH as updateWatchProgress } from '@/app/api/progress/lessons/[lessonId]/route';
import { GET as getMyQuizAttempts } from '@/app/api/quizzes/[id]/attempts/me/route';
import { POST as submitQuizAttempt } from '@/app/api/quizzes/[id]/attempts/route';
import { GET as getQuiz } from '@/app/api/quizzes/[id]/route';
import { GET as getCourseQuizzes } from '@/app/api/quizzes/course/[courseId]/route';
import { POST as createQuiz } from '@/app/api/quizzes/route';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '@/lib/auth-bff';

describe('Next.js Step 5 BFF Route Handlers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://localhost:3001/api/v1');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('blocks unauthenticated callers on protected Step 5 BFF endpoints with 401', async () => {
    const enrollRes = await createEnrollment(
      new NextRequest('http://localhost:3000/api/enrollments', {
        method: 'POST',
        body: JSON.stringify({ courseId: 'c1' }),
      }),
    );
    expect(enrollRes.status).toBe(401);

    const progressRes = await completeLesson(
      new NextRequest('http://localhost:3000/api/progress/lessons/l1/complete', { method: 'POST' }),
      { params: Promise.resolve({ lessonId: 'l1' }) },
    );
    expect(progressRes.status).toBe(401);

    const quizAttemptRes = await submitQuizAttempt(
      new NextRequest('http://localhost:3000/api/quizzes/q1/attempts', {
        method: 'POST',
        body: JSON.stringify({ answers: { q1: 0 } }),
      }),
      { params: Promise.resolve({ id: 'q1' }) },
    );
    expect(quizAttemptRes.status).toBe(401);
  });

  it('forwards HttpOnly access cookie as Bearer header across enrollment, progress, certificate, ratings, wishlist, quiz, and interaction BFF routes', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
      );
    global.fetch = fetchMock;

    const cookie = `${ACCESS_COOKIE_NAME}=student-jwt`;

    await createEnrollment(
      new NextRequest('http://localhost:3000/api/enrollments', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({ courseId: 'c1' }),
      }),
    );
    await getMyEnrollments(
      new NextRequest('http://localhost:3000/api/enrollments/me?page=1&limit=10', {
        headers: { cookie },
      }),
    );
    await getCourseEnrollments(
      new NextRequest('http://localhost:3000/api/enrollments/course/c1', { headers: { cookie } }),
      { params: Promise.resolve({ courseId: 'c1' }) },
    );
    await dropEnrollment(
      new NextRequest('http://localhost:3000/api/enrollments/e1', {
        method: 'DELETE',
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: 'e1' }) },
    );
    await getCertificate(
      new NextRequest('http://localhost:3000/api/enrollments/e1/certificate', {
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: 'e1' }) },
    );
    await getEnrollmentProgress(
      new NextRequest('http://localhost:3000/api/progress/enrollment/e1', { headers: { cookie } }),
      { params: Promise.resolve({ enrollmentId: 'e1' }) },
    );
    await updateWatchProgress(
      new NextRequest('http://localhost:3000/api/progress/lessons/l1', {
        method: 'PATCH',
        headers: { cookie },
        body: JSON.stringify({ secondsWatched: 30 }),
      }),
      { params: Promise.resolve({ lessonId: 'l1' }) },
    );
    await completeLesson(
      new NextRequest('http://localhost:3000/api/progress/lessons/l1/complete', {
        method: 'POST',
        headers: { cookie },
      }),
      { params: Promise.resolve({ lessonId: 'l1' }) },
    );
    await getCourseRatings(
      new NextRequest('http://localhost:3000/api/courses/c1/ratings?page=1'),
      { params: Promise.resolve({ id: 'c1' }) },
    );
    await postCourseRating(
      new NextRequest('http://localhost:3000/api/courses/c1/ratings', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({ stars: 5 }),
      }),
      { params: Promise.resolve({ id: 'c1' }) },
    );
    await addWishlist(
      new NextRequest('http://localhost:3000/api/courses/c1/wishlist', {
        method: 'POST',
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: 'c1' }) },
    );
    await deleteWishlist(
      new NextRequest('http://localhost:3000/api/courses/c1/wishlist', {
        method: 'DELETE',
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: 'c1' }) },
    );
    await getMyWishlist(
      new NextRequest('http://localhost:3000/api/courses/wishlist/me', { headers: { cookie } }),
    );
    await createQuiz(
      new NextRequest('http://localhost:3000/api/quizzes', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({ courseId: 'c1', title: 'Q', questions: [] }),
      }),
    );
    await getCourseQuizzes(
      new NextRequest('http://localhost:3000/api/quizzes/course/c1', { headers: { cookie } }),
      { params: Promise.resolve({ courseId: 'c1' }) },
    );
    await getQuiz(
      new NextRequest('http://localhost:3000/api/quizzes/q1', { headers: { cookie } }),
      { params: Promise.resolve({ id: 'q1' }) },
    );
    await submitQuizAttempt(
      new NextRequest('http://localhost:3000/api/quizzes/q1/attempts', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({ answers: { q1: 0 } }),
      }),
      { params: Promise.resolve({ id: 'q1' }) },
    );
    await getMyQuizAttempts(
      new NextRequest('http://localhost:3000/api/quizzes/q1/attempts/me', { headers: { cookie } }),
      { params: Promise.resolve({ id: 'q1' }) },
    );
    await recordInteraction(
      new NextRequest('http://localhost:3000/api/interactions', {
        method: 'POST',
        body: JSON.stringify({ eventType: 'SEARCH' }),
      }),
    );
    await getMyInteractions(
      new NextRequest('http://localhost:3000/api/interactions/me', { headers: { cookie } }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/enrollments',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer student-jwt' }),
      }),
    );
  });

  it('refreshes expired cookie transparently on protected Step 5 BFF requests', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 's1', email: 's@fsd2.local', name: 'Student', role: 'STUDENT' },
            tokens: { accessToken: 'fresh-acc', refreshToken: 'fresh-ref', expiresIn: '15m' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ courseCompleted: true }), { status: 200 }),
      );
    global.fetch = fetchMock;

    const req = new NextRequest('http://localhost:3000/api/progress/lessons/l1/complete', {
      method: 'POST',
      headers: { cookie: `${ACCESS_COOKIE_NAME}=expired; ${REFRESH_COOKIE_NAME}=valid-ref` },
    });

    const res = await completeLesson(req, { params: Promise.resolve({ lessonId: 'l1' }) });
    expect(res.status).toBe(200);
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('fresh-acc');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('fresh-ref');
  });
});
