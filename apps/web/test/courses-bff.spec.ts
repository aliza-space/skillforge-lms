import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as archiveCoursePost } from '@/app/api/courses/[id]/archive/route';
import { POST as publishCoursePost } from '@/app/api/courses/[id]/publish/route';
import {
  DELETE as deleteCourse,
  GET as getCourseDetail,
  PATCH as updateCourse,
} from '@/app/api/courses/[id]/route';
import { GET as getManagedCourses } from '@/app/api/courses/manage/route';
import { GET as getCourses, POST as createCourse } from '@/app/api/courses/route';
import { PATCH as reorderLessons } from '@/app/api/lessons/course/[courseId]/reorder/route';
import { POST as createLesson } from '@/app/api/lessons/route';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '@/lib/auth-bff';

describe('Next.js Course & Lesson BFF Route Handlers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://localhost:3001/api/v1');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('forwards public GET /api/courses query params to NestJS without requiring auth cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 12 } }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock;

    const req = new NextRequest(
      'http://localhost:3000/api/courses?level=BEGINNER&skill=typescript&sort=rating',
      { method: 'GET' },
    );
    const res = await getCourses(req);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/courses?level=BEGINNER&skill=typescript&sort=rating',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('blocks unauthenticated POST /api/courses and GET /api/courses/manage with 401', async () => {
    const createReq = new NextRequest('http://localhost:3000/api/courses', {
      method: 'POST',
      body: JSON.stringify({ title: 'Test', description: 'Test desc 1234', category: 'Web' }),
    });
    const createRes = await createCourse(createReq);
    expect(createRes.status).toBe(401);

    const manageReq = new NextRequest('http://localhost:3000/api/courses/manage', { method: 'GET' });
    const manageRes = await getManagedCourses(manageReq);
    expect(manageRes.status).toBe(401);
  });

  it('forwards Authorization Bearer header from HttpOnly cookie on protected instructor actions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'c1', status: 'DRAFT' }), { status: 201 }),
    );
    global.fetch = fetchMock;

    const req = new NextRequest('http://localhost:3000/api/courses', {
      method: 'POST',
      headers: { cookie: `${ACCESS_COOKIE_NAME}=instructor-jwt` },
      body: JSON.stringify({
        title: 'New Course',
        description: 'Valid description over 10 chars',
        category: 'Backend',
      }),
    });

    const res = await createCourse(req);
    expect(res.status).toBe(201);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/courses',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer instructor-jwt',
        }),
      }),
    );
  });

  it('transparently refreshes expired access cookie on PATCH /api/courses/[id] and updates cookies', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 'i1', email: 'i@fsd2.local', name: 'Inst', role: 'INSTRUCTOR' },
            tokens: { accessToken: 'new-acc', refreshToken: 'new-ref', expiresIn: '15m' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'c1', title: 'Updated' }), { status: 200 }),
      );
    global.fetch = fetchMock;

    const req = new NextRequest('http://localhost:3000/api/courses/c1', {
      method: 'PATCH',
      headers: { cookie: `${ACCESS_COOKIE_NAME}=expired; ${REFRESH_COOKIE_NAME}=valid-ref` },
      body: JSON.stringify({ title: 'Updated' }),
    });

    const res = await updateCourse(req, { params: Promise.resolve({ id: 'c1' }) });
    expect(res.status).toBe(200);
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('new-acc');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('new-ref');
  });

  it('proxies publish, archive, detail, delete, lesson creation, and lesson reorder routes cleanly', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    global.fetch = fetchMock;

    const cookieHeader = `${ACCESS_COOKIE_NAME}=inst-jwt`;
    const ctx = { params: Promise.resolve({ id: 'course-123' }) };

    await getCourseDetail(new NextRequest('http://localhost:3000/api/courses/course-123'), ctx);
    await publishCoursePost(
      new NextRequest('http://localhost:3000/api/courses/course-123/publish', {
        method: 'POST',
        headers: { cookie: cookieHeader },
      }),
      ctx,
    );
    await archiveCoursePost(
      new NextRequest('http://localhost:3000/api/courses/course-123/archive', {
        method: 'POST',
        headers: { cookie: cookieHeader },
      }),
      ctx,
    );
    await deleteCourse(
      new NextRequest('http://localhost:3000/api/courses/course-123', {
        method: 'DELETE',
        headers: { cookie: cookieHeader },
      }),
      ctx,
    );
    await createLesson(
      new NextRequest('http://localhost:3000/api/lessons', {
        method: 'POST',
        headers: { cookie: cookieHeader },
        body: JSON.stringify({ courseId: 'course-123', title: 'L1', contentType: 'TEXT', textContent: 'Hi' }),
      }),
    );
    await reorderLessons(
      new NextRequest('http://localhost:3000/api/lessons/course/course-123/reorder', {
        method: 'PATCH',
        headers: { cookie: cookieHeader },
        body: JSON.stringify({ lessonIds: ['l2', 'l1'] }),
      }),
      { params: Promise.resolve({ courseId: 'course-123' }) },
    );

    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
