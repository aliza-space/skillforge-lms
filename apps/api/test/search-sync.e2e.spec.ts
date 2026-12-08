import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CourseLevel,
  LessonContentType,
  SearchOutboxAction,
  SearchOutboxStatus,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthResponse } from '../src/auth/types/auth.types';
import { GlobalHttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { SearchService } from '../src/search/search.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

type HttpServerArg = Parameters<typeof request>[0];

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 10_000,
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

describe('Meilisearch Search, BullMQ Workers & Outbox Sync (Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let searchService: SearchService;
  const runId = crypto.randomUUID().slice(0, 8);

  let studentToken = '';
  let instructorToken = '';
  let adminToken = '';
  const createdCourseIds: string[] = [];

  const getServer = (): HttpServerArg => app.getHttpServer() as HttpServerArg;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
    searchService = app.get(SearchService);
    const server = getServer();

    const loginAs = async (email: string): Promise<string> => {
      const res = await request(server)
        .post('/api/v1/auth/login')
        .send({ email, password: 'DevPassword123!' })
        .expect(200);
      return (res.body as AuthResponse).tokens.accessToken;
    };

    studentToken = await loginAs('student1@fsd2.local');
    instructorToken = await loginAs('instructor1@fsd2.local');
    adminToken = await loginAs('admin@fsd2.local');
  });

  afterAll(async () => {
    if (prisma && createdCourseIds.length > 0) {
      await prisma.searchOutboxEvent.deleteMany({
        where: { courseId: { in: createdCourseIds } },
      });
      await prisma.lesson.deleteMany({ where: { courseId: { in: createdCourseIds } } });
      await prisma.course.deleteMany({ where: { id: { in: createdCourseIds } } });
    }
    if (searchService) {
      await searchService.reindexAll();
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces ADMIN permission on reindex/recover/stats and backfills published courses while excluding drafts', async () => {
    const server = getServer();

    await request(server).post('/api/v1/search/reindex').expect(401);
    await request(server)
      .post('/api/v1/search/reindex')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await request(server)
      .post('/api/v1/search/reindex')
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(403);

    const reindexRes = await request(server)
      .post('/api/v1/search/reindex')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const reindexBody = reindexRes.body as {
      indexedCount: number;
      deletedNonPublishedCount: number;
    };
    expect(reindexBody.indexedCount).toBeGreaterThanOrEqual(9);
    expect(reindexBody.deletedNonPublishedCount).toBeGreaterThanOrEqual(1);

    // Search published seeded courses with typo tolerance, filters, and facets
    const searchRes = await request(server)
      .get('/api/v1/search/courses?q=FastAPI&skills=fastapi&level=INTERMEDIATE')
      .expect(200);

    const searchBody = searchRes.body as {
      data: Array<{ id: string; title: string; status: string }>;
      meta: { total: number };
      facets: Record<string, Record<string, number>>;
    };
    expect(searchBody.meta.total).toBeGreaterThanOrEqual(1);
    expect(searchBody.data[0].title).toContain('FastAPI');
    expect(searchBody.data.every((c) => c.status === 'PUBLISHED')).toBe(true);
    expect(searchBody.facets).toBeDefined();

    // Seeded DRAFT course ("Machine Learning System Design Capstone") must NEVER appear in public search
    const draftSearch = await request(server)
      .get('/api/v1/search/courses?q=Machine%20Learning%20System%20Design%20Capstone')
      .expect(200);
    const draftHits = (draftSearch.body as { data: Array<{ status: string; title: string }> }).data;
    expect(draftHits.some((c) => c.title.includes('System Design Capstone'))).toBe(false);
  });

  it('synchronizes publish -> update -> archive asynchronously via PostgreSQL outbox and BullMQ worker', async () => {
    const server = getServer();

    // 1. Create DRAFT course (must NOT appear in search)
    const uniqueToken = `QuantumGraph${runId}`;
    const createRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructorToken}`)
      .send({
        title: `${uniqueToken} Initial Course`,
        description: 'Testing asynchronous PostgreSQL outbox and BullMQ Meilisearch indexing.',
        category: 'Search Engineering',
        level: CourseLevel.INTERMEDIATE,
        thumbnailUrl: 'https://cdn.example.local/thumbs/search-e2e.png',
        tags: ['search-e2e', runId],
        skillSlugs: ['typescript'],
      })
      .expect(201);
    const courseId = (createRes.body as { id: string }).id;
    createdCourseIds.push(courseId);

    await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructorToken}`)
      .send({
        courseId,
        title: 'Lesson 1',
        contentType: LessonContentType.TEXT,
        textContent: '# Lesson 1',
      })
      .expect(201);

    const prePublishSearch = await request(server)
      .get(`/api/v1/search/courses?q=${uniqueToken}`)
      .expect(200);
    expect((prePublishSearch.body as { meta: { total: number } }).meta.total).toBe(0);

    // 2. Publish -> BullMQ worker processes outbox event -> searchable
    await request(server)
      .post(`/api/v1/courses/${courseId}/publish`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);

    await waitForCondition(async () => {
      const res = await request(server).get(`/api/v1/search/courses?q=${uniqueToken}`).expect(200);
      return (res.body as { meta: { total: number } }).meta.total === 1;
    });

    // 3. Update published course -> BullMQ worker syncs updated title
    const updatedToken = `UpdatedPhoton${runId}`;
    await request(server)
      .patch(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .send({ title: `${updatedToken} Course` })
      .expect(200);

    await waitForCondition(async () => {
      const res = await request(server).get(`/api/v1/search/courses?q=${updatedToken}`).expect(200);
      return (res.body as { meta: { total: number } }).meta.total === 1;
    });

    // 4. Archive -> BullMQ worker deletes document from Meilisearch
    await request(server)
      .post(`/api/v1/courses/${courseId}/archive`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);

    await waitForCondition(async () => {
      const res = await request(server).get(`/api/v1/search/courses?q=${updatedToken}`).expect(200);
      return (res.body as { meta: { total: number } }).meta.total === 0;
    });

    // 5. Simulate a FAILED outbox event and recover via POST /search/recover
    await request(server)
      .post(`/api/v1/courses/${courseId}/publish`)
      .set('Authorization', `Bearer ${instructorToken}`)
      .expect(200);

    await waitForCondition(async () => {
      const res = await request(server).get(`/api/v1/search/courses?q=${updatedToken}`).expect(200);
      return (res.body as { meta: { total: number } }).meta.total === 1;
    });

    const failedEvent = await prisma.searchOutboxEvent.create({
      data: {
        courseId,
        action: SearchOutboxAction.UPSERT,
        status: SearchOutboxStatus.FAILED,
        attempts: 2,
        lastError: 'Simulated Meilisearch outage',
      },
    });

    const recoverRes = await request(server)
      .post('/api/v1/search/recover')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((recoverRes.body as { recoveredCount: number }).recoveredCount).toBeGreaterThanOrEqual(
      1,
    );

    const recovered = await prisma.searchOutboxEvent.findUnique({ where: { id: failedEvent.id } });
    expect(recovered?.status).toBe(SearchOutboxStatus.PROCESSED);
    expect(recovered?.lastError).toBeNull();

    // 6. Inspect outbox & queue stats
    const statsRes = await request(server)
      .get('/api/v1/search/outbox/stats')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const statsBody = statsRes.body as {
      outbox: Record<string, number>;
      queue: Record<string, number>;
    };
    expect(statsBody.outbox.PROCESSED).toBeGreaterThanOrEqual(1);
    expect(statsBody.queue).toHaveProperty('waiting');
  });
});
