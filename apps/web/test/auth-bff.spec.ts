import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as meGet } from '@/app/api/auth/me/route';
import { POST as refreshPost } from '@/app/api/auth/refresh/route';
import { POST as registerPost } from '@/app/api/auth/register/route';
import {
  ACCESS_COOKIE_NAME,
  getAccessCookieOptions,
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from '@/lib/auth-bff';

describe('Next.js Auth BFF Route Handlers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://localhost:3001/api/v1');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('configures HttpOnly, SameSite=Lax, and production Secure cookie flags', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(getAccessCookieOptions()).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 900,
    });
    expect(getRefreshCookieOptions()).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/api/auth',
      maxAge: 604800,
    });

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_ENV', 'production');
    expect(getAccessCookieOptions().secure).toBe(true);
    expect(getRefreshCookieOptions().secure).toBe(true);

    vi.stubEnv('APP_ENV', 'development');
    expect(getAccessCookieOptions().secure).toBe(false);
    expect(getRefreshCookieOptions().secure).toBe(false);
  });

  it('login stores tokens in HttpOnly cookies and never exposes tokens in JSON body', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          user: { id: 'u1', email: 's@fsd2.local', name: 'Student', role: 'STUDENT' },
          tokens: {
            accessToken: 'raw-access-jwt',
            refreshToken: 'raw-refresh-jwt',
            expiresIn: '15m',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const req = new NextRequest('http://localhost:3000/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 's@fsd2.local', password: 'DevPassword123!' }),
    });

    const res = await loginPost(req);
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.user).toEqual({
      id: 'u1',
      email: 's@fsd2.local',
      name: 'Student',
      role: 'STUDENT',
    });
    expect(body.tokens).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('raw-access-jwt');
    expect(JSON.stringify(body)).not.toContain('raw-refresh-jwt');

    const accessCookie = res.cookies.get(ACCESS_COOKIE_NAME);
    const refreshCookie = res.cookies.get(REFRESH_COOKIE_NAME);
    expect(accessCookie?.value).toBe('raw-access-jwt');
    expect(accessCookie?.httpOnly).toBe(true);
    expect(accessCookie?.sameSite).toBe('lax');
    expect(refreshCookie?.value).toBe('raw-refresh-jwt');
    expect(refreshCookie?.httpOnly).toBe(true);
    expect(refreshCookie?.path).toBe('/api/auth');
  });

  it('register sets HttpOnly cookies and returns sanitized user payload', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          user: { id: 'u2', email: 'r@fsd2.local', name: 'Reg User', role: 'STUDENT' },
          tokens: { accessToken: 'acc2', refreshToken: 'ref2', expiresIn: '15m' },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const req = new NextRequest('http://localhost:3000/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email: 'r@fsd2.local', password: 'Password123', name: 'Reg User' }),
    });

    const res = await registerPost(req);
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(201);
    expect(body.tokens).toBeUndefined();
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('acc2');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('ref2');
  });

  it('refresh rotates cookies using HttpOnly refresh cookie and rejects when cookie is absent', async () => {
    const missingReq = new NextRequest('http://localhost:3000/api/auth/refresh', { method: 'POST' });
    const missingRes = await refreshPost(missingReq);
    expect(missingRes.status).toBe(401);

    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          user: { id: 'u1', email: 's@fsd2.local', name: 'Student', role: 'STUDENT' },
          tokens: { accessToken: 'acc-new', refreshToken: 'ref-new', expiresIn: '15m' },
        }),
        { status: 200 },
      ),
    );

    const req = new NextRequest('http://localhost:3000/api/auth/refresh', {
      method: 'POST',
      headers: { cookie: `${REFRESH_COOKIE_NAME}=ref-old` },
    });

    const res = await refreshPost(req);
    expect(res.status).toBe(200);
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('acc-new');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('ref-new');
  });

  it('me silently refreshes expired access token when refresh cookie is valid', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 'u1', email: 's@fsd2.local', name: 'Student', role: 'STUDENT' },
            tokens: { accessToken: 'acc-refreshed', refreshToken: 'ref-refreshed', expiresIn: '15m' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'u1', email: 's@fsd2.local', name: 'Student', role: 'STUDENT' }),
          { status: 200 },
        ),
      );
    global.fetch = fetchMock;

    const req = new NextRequest('http://localhost:3000/api/auth/me', {
      method: 'GET',
      headers: { cookie: `${ACCESS_COOKIE_NAME}=expired; ${REFRESH_COOKIE_NAME}=valid-ref` },
    });

    const res = await meGet(req);
    const body = (await res.json()) as { user: { email: string } };
    expect(res.status).toBe(200);
    expect(body.user.email).toBe('s@fsd2.local');
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('acc-refreshed');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('ref-refreshed');
  });

  it('logout calls NestJS logout and clears both HttpOnly cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    global.fetch = fetchMock;

    const req = new NextRequest('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { cookie: `${ACCESS_COOKIE_NAME}=acc1; ${REFRESH_COOKIE_NAME}=ref1` },
    });

    const res = await logoutPost(req);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.value).toBe('');
    expect(res.cookies.get(ACCESS_COOKIE_NAME)?.maxAge).toBe(0);
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.value).toBe('');
    expect(res.cookies.get(REFRESH_COOKIE_NAME)?.maxAge).toBe(0);
  });
});
