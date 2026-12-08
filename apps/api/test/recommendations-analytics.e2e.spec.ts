import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  CourseLevel,
  InteractionEventType,
  LessonContentType,
  SearchOutboxStatus,
} from '@prisma/client';
import { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthResponse } from '../src/auth/types/auth.types';
import { GlobalHttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { QUEUE_NAMES } from '../src/queue/queue.constants';
import { RecoRefreshJobPayload } from '../src/queue/reco-refresh.service';
import { RecoClientService } from '../src/recommendations/reco-client.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

type HttpServerArg = Parameters<typeof request>[0];

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 15_000,
  intervalMs = 200,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Condition not satisfied within ${timeoutMs}ms`);
}

describe('Step 8 Recommendations Gateway, BullMQ Refresh & Analytics (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let recoQueue: Queue<RecoRefreshJobPayload>;
  let mockRecoServer: http.Server;
  let mockRecoPort = 0;

  const runId = crypto.randomUUID().slice(0, 8);
  const expectedInternalKey = 'test_step8_internal_api_key_99';

  const recordedRecoRequests: Array<{
    method: string;
    url: string;
    apiKey: string | undefined;
    body?: Record<string, unknown>;
  }> = [];

  let failNextRefreshCalls = 0;
  let simulateDownstream500 = false;
  let refreshCallsCount = 0;

  let studentToken = '';
  let studentId = '';
  let instructorToken = '';
  let otherInstructorToken = '';
  let adminToken = '';
  let seededStudent1Token = '';

  const createdCourseIds: string[] = [];

  const getServer = (): HttpServerArg => app.getHttpServer() as HttpServerArg;

  beforeAll(async () => {
    mockRecoServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf-8');
        const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : undefined;
        const apiKey = req.headers['x-internal-api-key'];
        const apiKeyStr = Array.isArray(apiKey) ? apiKey[0] : apiKey;

        recordedRecoRequests.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          apiKey: apiKeyStr,
          body: parsedBody,
        });

        if (apiKeyStr !== expectedInternalKey) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ code: 'INVALID_INTERNAL_API_KEY', secret: expectedInternalKey }),
          );
          return;
        }

        if (req.url === '/internal/v1/cache/refresh' && req.method === 'POST') {
          refreshCallsCount += 1;
          if (failNextRefreshCalls > 0) {
            failNextRefreshCalls -= 1;
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Temporary FastAPI outage' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              clearedKeys: 3,
              refreshedAt: new Date().toISOString(),
            }),
          );
          return;
        }

        if (simulateDownstream500) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ trace: 'Traceback internal secret' }));
          return;
        }

        if (req.url?.startsWith('/internal/v1/recommend/skillgap')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              strategy: 'SKILL_GAP',
              cached: false,
              generatedAt: new Date().toISOString(),
              currentSkills: (parsedBody?.currentSkills as string[]) ?? [],
              targetSkills: (parsedBody?.targetSkills as string[]) ?? [],
              missingSkills: ['Docker'],
              coveragePercent: 50,
              items: [
                {
                  courseId: '11111111-1111-1111-1111-111111111111',
                  title: 'Docker & Compose',
                  slug: 'docker-and-compose',
                  category: 'DevOps',
                  level: 'BEGINNER',
                  averageRating: 4.8,
                  score: 0.88,
                  coveredMissingSkills: ['Docker'],
                  reason: `Resolved for user ${typeof parsedBody?.userId === 'string' ? parsedBody.userId : 'unknown'}`,
                },
              ],
            }),
          );
          return;
        }

        const strategy = req.url?.includes('/similar')
          ? 'CONTENT_SIMILARITY'
          : req.url?.includes('/trending')
            ? 'TRENDING'
            : 'HYBRID';

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            strategy,
            cached: false,
            generatedAt: new Date().toISOString(),
            items: [
              {
                courseId: '22222222-2222-2222-2222-222222222222',
                title: 'FastAPI Microservices',
                slug: 'fastapi-microservices',
                category: 'Backend Engineering',
                level: 'INTERMEDIATE',
                averageRating: 4.9,
                ratingsCount: 12,
                enrollmentsCount: 64,
                score: 0.91,
                reason: `Computed via ${strategy}`,
                matchedSkills: ['FastAPI'],
              },
            ],
          }),
        );
      });
    });

    await new Promise<void>((resolve) => {
      mockRecoServer.listen(0, '127.0.0.1', () => {
        const addr = mockRecoServer.address();
        if (addr && typeof addr === 'object') {
          mockRecoPort = addr.port;
        }
        resolve();
      });
    });

    const mockConfig = {
      get: (key: string, defaultValue?: unknown) => {
        if (key === 'RECO_SERVICE_URL') return `http://127.0.0.1:${mockRecoPort}`;
        if (key === 'RECO_INTERNAL_API_KEY') return expectedInternalKey;
        if (key === 'RECO_TIMEOUT_MS') return 3000;
        return defaultValue;
      },
    } as unknown as ConfigService;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RecoClientService)
      .useValue(new RecoClientService(mockConfig))
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new GlobalHttpExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    recoQueue = app.get<Queue<RecoRefreshJobPayload>>(getQueueToken(QUEUE_NAMES.RECO_REFRESH));
    await recoQueue.drain(true);
    await recoQueue.clean(0, 1000, 'failed');
    await recoQueue.clean(0, 1000, 'delayed');
    refreshCallsCount = 0;

    // Register student for Step 8 E2E isolation tests
    const studRes = await request(getServer())
      .post('/api/v1/auth/register')
      .send({
        email: `step8_stud_${runId}@fsd2.local`,
        password: 'Password123!',
        name: 'Step 8 Student',
      })
      .expect(201);
    const studBody = studRes.body as AuthResponse;
    studentToken = studBody.tokens.accessToken;
    studentId = studBody.user.id;

    // Login seeded users
    const seededRes = await request(getServer())
      .post('/api/v1/auth/login')
      .send({ email: 'student1@fsd2.local', password: 'DevPassword123!' })
      .expect(200);
    seededStudent1Token = (seededRes.body as AuthResponse).tokens.accessToken;

    const instRes = await request(getServer())
      .post('/api/v1/auth/login')
      .send({ email: 'instructor1@fsd2.local', password: 'DevPassword123!' })
      .expect(200);
    instructorToken = (instRes.body as AuthResponse).tokens.accessToken;

    const otherInstRes = await request(getServer())
      .post('/api/v1/auth/login')
      .send({ email: 'instructor2@fsd2.local', password: 'DevPassword123!' })
      .expect(200);
    otherInstructorToken = (otherInstRes.body as AuthResponse).tokens.accessToken;

    const adminRes = await request(getServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@fsd2.local', password: 'DevPassword123!' })
      .expect(200);
    adminToken = (adminRes.body as AuthResponse).tokens.accessToken;
  });

  afterAll(async () => {
    for (const courseId of createdCourseIds) {
      await prisma.searchOutboxEvent.deleteMany({ where: { courseId } });
      await prisma.interaction.deleteMany({ where: { courseId } });
      await prisma.rating.deleteMany({ where: { courseId } });
      await prisma.wishlist.deleteMany({ where: { courseId } });
      await prisma.progress.deleteMany({ where: { enrollment: { courseId } } });
      await prisma.certificate.deleteMany({ where: { courseId } });
      await prisma.enrollment.deleteMany({ where: { courseId } });
      await prisma.quizAttempt.deleteMany({ where: { quiz: { courseId } } });
      await prisma.quiz.deleteMany({ where: { courseId } });
      await prisma.lesson.deleteMany({ where: { courseId } });
      await prisma.course.deleteMany({ where: { id: courseId } });
    }
    await prisma.interaction.deleteMany({ where: { userId: studentId } });
    await prisma.user.deleteMany({ where: { email: `step8_stud_${runId}@fsd2.local` } });
    await recoQueue.drain(true);
    await recoQueue.clean(0, 1000, 'failed');
    await recoQueue.clean(0, 1000, 'delayed');

    await app.close();
    await new Promise<void>((resolve) => mockRecoServer.close(() => resolve()));
  });

  it('enforces auth, rejects userId spoofing, protects draft/archived courses, and masks downstream failures on /recommend/*', async () => {
    // 1. Anonymous rejected on user & skillgap
    await request(getServer()).get('/api/v1/recommend/user').expect(401);
    await request(getServer())
      .post('/api/v1/recommend/skillgap')
      .send({ targetSkills: ['Docker'] })
      .expect(401);

    // 2. Spoofed user_id query param is rejected cleanly (400)
    await request(getServer())
      .get('/api/v1/recommend/user?user_id=99999999-9999-9999-9999-999999999999')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(400);

    // 3. Authenticated GET /recommend/user derives JWT userId and attaches X-Internal-API-Key
    const reqCountBefore = recordedRecoRequests.length;
    const userRes = await request(getServer())
      .get('/api/v1/recommend/user?limit=5&exclude_enrolled=false')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect((userRes.body as { strategy: string }).strategy).toBe('HYBRID');

    const forwarded = recordedRecoRequests[reqCountBefore];
    expect(forwarded.url).toContain(`user_id=${studentId}`);
    expect(forwarded.url).toContain('exclude_enrolled=false');
    expect(forwarded.apiKey).toBe(expectedInternalKey);

    // 4. Skill-gap derives userId from JWT and rejects spoofed body userId
    await request(getServer())
      .post('/api/v1/recommend/skillgap')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        targetSkills: ['Docker', 'FastAPI'],
        userId: '99999999-9999-9999-9999-999999999999',
      })
      .expect(400);

    const sgRes = await request(getServer())
      .post('/api/v1/recommend/skillgap')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ targetSkills: ['Docker', 'Python'], currentSkills: ['Python'], limit: 4 })
      .expect(201);
    expect(
      (sgRes.body as { strategy: string; items: Array<{ reason: string }> }).items[0].reason,
    ).toContain(studentId);

    // 5. Public /recommend/trending succeeds
    const trendRes = await request(getServer())
      .get('/api/v1/recommend/trending?limit=3')
      .expect(200);
    expect((trendRes.body as { strategy: string }).strategy).toBe('TRENDING');

    // 6. Published vs DRAFT course check on /recommend/similar
    const draftCourse = await prisma.course.findFirstOrThrow({
      where: { status: 'DRAFT' },
      select: { id: true },
    });
    const pubCourse = await prisma.course.findFirstOrThrow({
      where: { status: 'PUBLISHED' },
      select: { id: true },
    });

    await request(getServer())
      .get(`/api/v1/recommend/similar?course_id=${draftCourse.id}`)
      .expect(404);

    const simRes = await request(getServer())
      .get(`/api/v1/recommend/similar?course_id=${pubCourse.id}&limit=4`)
      .expect(200);
    expect((simRes.body as { strategy: string }).strategy).toBe('CONTENT_SIMILARITY');

    // 7. Downstream 500 maps cleanly to 503 with zero secret/trace leakage
    simulateDownstream500 = true;
    try {
      const errRes = await request(getServer())
        .get('/api/v1/recommend/trending?limit=3')
        .expect(503);
      const errText = JSON.stringify(errRes.body);
      expect(errText).toContain('RECO_SERVICE_UNAVAILABLE');
      expect(errText).not.toContain('Traceback');
      expect(errText).not.toContain(expectedInternalKey);
    } finally {
      simulateDownstream500 = false;
    }
  });

  it('triggers real BullMQ reco-refresh jobs on catalog mutation and recovers automatically across FastAPI temporary outage', async () => {
    const createRes = await request(getServer())
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructorToken}`)
      .send({
        title: `Step 8 Refresh Test ${runId}`,
        subtitle: 'BullMQ refresh verification course',
        description: 'End-to-end verification of BullMQ reco-refresh retries and cache clearing.',
        category: 'Backend Engineering',
        level: CourseLevel.INTERMEDIATE,
        thumbnailUrl: 'https://placehold.co/800x450?text=step8',
        tags: ['nestjs', 'redis'],
        skillSlugs: ['nestjs', 'redis'],
      })
      .expect(201);
    const courseId = (createRes.body as { id: string }).id;
    createdCourseIds.push(courseId);

    await request(getServer())
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructorToken}`)
      .send({
        courseId,
        title: 'Lesson 1: Refresh Trigger',
        contentType: LessonContentType.TEXT,
        textContent: 'Walkthrough content for Step 8 refresh integration.',
        durationSeconds: 180,
        isPreview: true,
      })
      .expect(201);

    // Force 1 temporary FastAPI failure, then allow recovery on exponential-backoff retry #2
    const initialRefreshCalls = refreshCallsCount;
    failNextRefreshCalls = 1;

    await request(getServer())
      .post(`/api/v1/courses/${courseId}/publish`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);

    await waitForCondition(async () => {
      const counts = await recoQueue.getJobCounts(
        'waiting',
        'active',
        'delayed',
        'completed',
        'failed',
      );
      return (
        refreshCallsCount >= initialRefreshCalls + 2 &&
        counts.waiting === 0 &&
        counts.active === 0 &&
        counts.delayed === 0
      );
    }, 15_000);

    expect(failNextRefreshCalls).toBe(0);
    expect(refreshCallsCount).toBeGreaterThanOrEqual(initialRefreshCalls + 2);

    // Ensure search outbox settled cleanly too before cleanup
    await waitForCondition(async () => {
      const pending = await prisma.searchOutboxEvent.count({
        where: { courseId, status: { not: SearchOutboxStatus.PROCESSED } },
      });
      return pending === 0;
    }, 10_000);
  }, 25_000);

  it('enforces interaction event integrity & idempotency and verifies analytics RBAC, ownership, date bounds, and seeded accuracy', async () => {
    const pubCourse = await prisma.course.findFirstOrThrow({
      where: { status: 'PUBLISHED' },
      select: { id: true, instructorId: true },
    });

    // 1. Privileged lifecycle events rejected via POST /interactions
    await request(getServer())
      .post('/api/v1/interactions')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        eventType: InteractionEventType.COURSE_COMPLETE,
        courseId: pubCourse.id,
      })
      .expect(403);

    // 2. Duplicate recommendation click suppression via clientEventId
    const clientEventId = `evt-${runId}`;
    const firstClick = await request(getServer())
      .post('/api/v1/interactions')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        eventType: InteractionEventType.RECOMMENDATION_CLICK,
        courseId: pubCourse.id,
        source: `step8_${runId}`,
        clientEventId,
      })
      .expect(201);
    const secondClick = await request(getServer())
      .post('/api/v1/interactions')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        eventType: InteractionEventType.RECOMMENDATION_CLICK,
        courseId: pubCourse.id,
        source: `step8_${runId}`,
        clientEventId,
      })
      .expect(201);

    expect((firstClick.body as { deduplicated: boolean; id: string }).deduplicated).toBe(false);
    expect((secondClick.body as { deduplicated: boolean; id: string }).deduplicated).toBe(true);
    expect((secondClick.body as { id: string }).id).toBe((firstClick.body as { id: string }).id);

    // 3. Learner analytics scoped strictly to authenticated user
    await request(getServer()).get('/api/v1/analytics/learner/me').expect(401);
    const seededLearnerStats = await request(getServer())
      .get('/api/v1/analytics/learner/me')
      .set('Authorization', `Bearer ${seededStudent1Token}`)
      .expect(200);
    const learnerBody = seededLearnerStats.body as {
      completedCount: number;
      certificatesCount: number;
      quizzes: { totalAttempts: number; passedAttempts: number; passRate: number };
      acquiredSkills: unknown[];
    };
    expect(learnerBody.completedCount).toBeGreaterThanOrEqual(1);
    expect(learnerBody.certificatesCount).toBeGreaterThanOrEqual(1);
    expect(learnerBody.quizzes.totalAttempts).toBeGreaterThanOrEqual(1);
    expect(learnerBody.acquiredSkills.length).toBeGreaterThanOrEqual(1);

    // 4. Course analytics ownership isolation (instructor1 owns course 0, instructor2 cannot read it; admin can)
    const inst1Course = await prisma.course.findFirstOrThrow({
      where: { slug: 'typescript-fundamentals-for-web-engineers' },
      select: { id: true },
    });

    await request(getServer())
      .get(`/api/v1/analytics/courses/${inst1Course.id}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);

    await request(getServer())
      .get(`/api/v1/analytics/courses/${inst1Course.id}`)
      .set('Authorization', `Bearer ${otherInstructorToken}`)
      .expect(403);

    const ownerAnalytics = await request(getServer())
      .get(`/api/v1/analytics/courses/${inst1Course.id}`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);
    const courseAnalyticsBody = ownerAnalytics.body as {
      course: { id: string };
      ratingsCount: number;
      ratingDistribution: Record<string, number>;
      conversionRate: number;
    };
    expect(courseAnalyticsBody.course.id).toBe(inst1Course.id);
    expect(courseAnalyticsBody.ratingsCount).toBeGreaterThanOrEqual(2);
    expect(courseAnalyticsBody.ratingDistribution['5']).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(courseAnalyticsBody)).not.toContain('student1@fsd2.local');

    // Admin can inspect any course
    await request(getServer())
      .get(`/api/v1/analytics/courses/${inst1Course.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 5. Admin overview RBAC, aggregation correctness, pagination bounds, date validation, and empty window
    await request(getServer())
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await request(getServer())
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(403);

    const overviewRes = await request(getServer())
      .get('/api/v1/analytics/overview?limit=3&page=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const overviewBody = overviewRes.body as {
      users: { total: number; byRole: Record<string, number> };
      courses: { byStatus: Record<string, number> };
      recommendations: { impressionsCount: number; clicksCount: number; ctrPercent: number };
      topCourses: { data: unknown[]; meta: { limit: number } };
    };
    expect(overviewBody.users.total).toBeGreaterThanOrEqual(8);
    expect(overviewBody.courses.byStatus.PUBLISHED).toBeGreaterThanOrEqual(9);
    expect(overviewBody.recommendations.impressionsCount).toBeGreaterThanOrEqual(1);
    expect(overviewBody.recommendations.clicksCount).toBeGreaterThanOrEqual(1);
    expect(overviewBody.topCourses.data.length).toBeLessThanOrEqual(3);
    expect(overviewBody.topCourses.meta.limit).toBe(3);

    // Date-range validation: inverted range or >365 days rejected; limit > 20 rejected
    await request(getServer())
      .get('/api/v1/analytics/overview?from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(getServer())
      .get('/api/v1/analytics/overview?from=2025-01-01T00:00:00Z&to=2026-12-01T00:00:00Z')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(getServer())
      .get('/api/v1/analytics/overview?limit=100')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // Empty future window returns safe zeroes rather than NaN / 500
    const emptyWindowRes = await request(getServer())
      .get('/api/v1/analytics/overview?from=2030-01-01T00:00:00Z&to=2030-02-01T00:00:00Z')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const emptyBody = emptyWindowRes.body as {
      users: { total: number };
      recommendations: { ctrPercent: number };
      quizzes: { globalPassRate: number };
    };
    expect(emptyBody.users.total).toBe(0);
    expect(emptyBody.recommendations.ctrPercent).toBe(0);
    expect(emptyBody.quizzes.globalPassRate).toBe(0);
  });
});
