import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CourseLevel,
  EnrollmentStatus,
  InteractionEventType,
  LessonContentType,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthResponse } from '../src/auth/types/auth.types';
import { GlobalHttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

type HttpServerArg = Parameters<typeof request>[0];

interface EnrollmentShape {
  id: string;
  courseId: string;
  status: EnrollmentStatus;
  progressPercent: number;
}

interface QuizQuestionShape {
  id: string;
  prompt: string;
  options: string[];
  correctOptionIndex?: number;
}

interface QuizShape {
  id: string;
  courseId: string;
  questions: QuizQuestionShape[];
  passThreshold: number;
}

interface AttemptResponseShape {
  attempt: {
    id: string;
    scorePercent: number;
    passed: boolean;
    attemptNumber: number;
  };
  courseCompleted: boolean;
  certificate: { id: string; certificateCode: string } | null;
}

describe('Learning, Progress, Ratings, Wishlist, Quizzes & Interactions (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = crypto.randomUUID().slice(0, 8);

  let student1Token = '';
  let student2Token = '';
  let instructor1Token = '';
  let instructor2Token = '';

  let testCourseId = '';
  let draftCourseId = '';
  let lesson1Id = '';
  let lesson2Id = '';
  let quizId = '';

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
    const server = getServer();

    const loginAs = async (email: string): Promise<string> => {
      const res = await request(server)
        .post('/api/v1/auth/login')
        .send({ email, password: 'DevPassword123!' })
        .expect(200);
      return (res.body as AuthResponse).tokens.accessToken;
    };

    student1Token = await loginAs('student1@fsd2.local');
    student2Token = await loginAs('student2@fsd2.local');
    instructor1Token = await loginAs('instructor1@fsd2.local');
    instructor2Token = await loginAs('instructor2@fsd2.local');

    // Create isolated published course with 2 lessons + 1 draft course for Step 5 tests
    const courseRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: `Step 5 Learning E2E ${runId}`,
        description:
          'Isolated course for enrollment, progress, quiz, certificate, rating, and wishlist tests.',
        category: 'Testing',
        level: CourseLevel.BEGINNER,
        thumbnailUrl: 'https://cdn.example.local/thumbs/step5.png',
        skillSlugs: ['docker'],
      })
      .expect(201);
    testCourseId = (courseRes.body as { id: string }).id;

    const draftRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: `Step 5 Draft E2E ${runId}`,
        description: 'Unpublished draft course used to verify enrollment restrictions.',
        category: 'Testing',
      })
      .expect(201);
    draftCourseId = (draftRes.body as { id: string }).id;

    const l1Res = await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        courseId: testCourseId,
        title: 'Lesson 1',
        contentType: LessonContentType.VIDEO,
        videoUrl: 'https://cdn.example.local/v1.mp4',
        durationSeconds: 120,
      })
      .expect(201);
    lesson1Id = (l1Res.body as { id: string }).id;

    const l2Res = await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        courseId: testCourseId,
        title: 'Lesson 2',
        contentType: LessonContentType.TEXT,
        textContent: '# Lesson 2',
        durationSeconds: 180,
      })
      .expect(201);
    lesson2Id = (l2Res.body as { id: string }).id;

    await request(server)
      .post(`/api/v1/courses/${testCourseId}/publish`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
  });

  afterAll(async () => {
    if (prisma) {
      const courseIds = [testCourseId, draftCourseId].filter(Boolean);
      if (courseIds.length > 0) {
        await prisma.certificate.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.quizAttempt.deleteMany({ where: { quiz: { courseId: { in: courseIds } } } });
        await prisma.quiz.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.progress.deleteMany({
          where: { enrollment: { courseId: { in: courseIds } } },
        });
        await prisma.enrollment.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.rating.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.wishlist.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.interaction.deleteMany({
          where: {
            OR: [{ courseId: { in: courseIds } }, { source: `e2e_${runId}` }],
          },
        });
        await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
        await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
      }
    }
    if (app) {
      await app.close();
    }
  });

  it('rejects unauthenticated access and enforces quiz ownership & enrollment prerequisites', async () => {
    const server = getServer();

    await request(server).post('/api/v1/enrollments').send({ courseId: testCourseId }).expect(401);
    await request(server).get('/api/v1/enrollments/me').expect(401);
    await request(server).post(`/api/v1/progress/lessons/${lesson1Id}/complete`).expect(401);
    await request(server).post(`/api/v1/courses/${testCourseId}/wishlist`).expect(401);

    // Student cannot create quiz (403); Instructor 2 cannot create quiz on Instructor 1's course (403)
    await request(server)
      .post('/api/v1/quizzes')
      .set('Authorization', `Bearer ${student1Token}`)
      .send({
        courseId: testCourseId,
        title: 'Student Quiz',
        questions: [{ id: 'q1', prompt: 'Q1?', options: ['A', 'B'], correctOptionIndex: 0 }],
      })
      .expect(403);

    await request(server)
      .post('/api/v1/quizzes')
      .set('Authorization', `Bearer ${instructor2Token}`)
      .send({
        courseId: testCourseId,
        title: 'Hijacked Quiz',
        questions: [{ id: 'q1', prompt: 'Q1?', options: ['A', 'B'], correctOptionIndex: 0 }],
      })
      .expect(403);

    // Instructor 1 creates required checkpoint quiz
    const quizRes = await request(server)
      .post('/api/v1/quizzes')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        courseId: testCourseId,
        lessonId: lesson2Id,
        title: 'Module 1 Quiz',
        passThreshold: 70,
        maxAttempts: 2,
        isRequired: true,
        questions: [
          {
            id: 'q1',
            prompt: '2 + 2 = ?',
            options: ['3', '4', '5'],
            correctOptionIndex: 1,
            points: 50,
          },
          {
            id: 'q2',
            prompt: 'Docker runs?',
            options: ['Containers', 'Browsers'],
            correctOptionIndex: 0,
            points: 50,
          },
        ],
      })
      .expect(201);
    quizId = (quizRes.body as QuizShape).id;

    // Non-enrolled student cannot rate, track progress, view quizzes, or submit attempt
    await request(server)
      .post(`/api/v1/courses/${testCourseId}/ratings`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ stars: 5 })
      .expect(403);
    await request(server)
      .post(`/api/v1/progress/lessons/${lesson1Id}/complete`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(403);
    await request(server)
      .get(`/api/v1/quizzes/${quizId}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(403);
    await request(server)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ answers: { q1: 1, q2: 0 } })
      .expect(403);
  });

  it('prevents enrolling in drafts, prevents concurrent/duplicate ACTIVE enrollments, supports drop + re-enroll, and blocks cross-user enrollment access', async () => {
    const server = getServer();

    // Cannot enroll in draft course
    await request(server)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ courseId: draftCourseId })
      .expect(404);

    // Concurrent enrollment requests -> exactly 1 succeeds (201) and 1 fails (409)
    const [resA, resB] = await Promise.all([
      request(server)
        .post('/api/v1/enrollments')
        .set('Authorization', `Bearer ${student1Token}`)
        .send({ courseId: testCourseId }),
      request(server)
        .post('/api/v1/enrollments')
        .set('Authorization', `Bearer ${student1Token}`)
        .send({ courseId: testCourseId }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const enrollmentId = ((resA.status === 201 ? resA.body : resB.body) as EnrollmentShape).id;

    // Student 2 cannot inspect or drop Student 1's enrollment or progress
    await request(server)
      .get(`/api/v1/progress/enrollment/${enrollmentId}`)
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(403);
    await request(server)
      .delete(`/api/v1/enrollments/${enrollmentId}`)
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(403);

    // Drop and re-enroll cleanly (partial unique index allows new ACTIVE row after DROPPED)
    await request(server)
      .delete(`/api/v1/enrollments/${enrollmentId}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);

    const reEnrollRes = await request(server)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ courseId: testCourseId })
      .expect(201);
    expect((reEnrollRes.body as EnrollmentShape).status).toBe(EnrollmentStatus.ACTIVE);

    // Duplicate sequential enroll rejected
    await request(server)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ courseId: testCourseId })
      .expect(409);

    // Instructor 1 can view course enrollments; Student 1 cannot
    await request(server)
      .get(`/api/v1/enrollments/course/${testCourseId}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(403);
    await request(server)
      .get(`/api/v1/enrollments/course/${testCourseId}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
  });

  it('tracks progress, strips quiz answer keys for students, scores attempts, issues certificate on completion, and blocks dropping completed enrollment', async () => {
    const server = getServer();

    const myEnrollmentsRes = await request(server)
      .get('/api/v1/enrollments/me')
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    const activeEnrollment = (myEnrollmentsRes.body as { data: EnrollmentShape[] }).data.find(
      (e) => e.courseId === testCourseId && e.status === EnrollmentStatus.ACTIVE,
    );
    expect(activeEnrollment).toBeDefined();
    const enrollmentId = activeEnrollment!.id;

    // Watch progress update
    await request(server)
      .patch(`/api/v1/progress/lessons/${lesson1Id}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ secondsWatched: 45, lastPositionSeconds: 45 })
      .expect(200);

    // Complete Lesson 1 -> 50%
    const p1 = await request(server)
      .post(`/api/v1/progress/lessons/${lesson1Id}/complete`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    expect((p1.body as { progressPercent: number; courseCompleted: boolean }).progressPercent).toBe(
      50,
    );
    expect((p1.body as { courseCompleted: boolean }).courseCompleted).toBe(false);

    // Complete Lesson 2 -> 100%, but required quiz not passed yet -> certificate denied (400)
    const p2 = await request(server)
      .post(`/api/v1/progress/lessons/${lesson2Id}/complete`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    expect((p2.body as { progressPercent: number; courseCompleted: boolean }).progressPercent).toBe(
      100,
    );
    expect((p2.body as { courseCompleted: boolean }).courseCompleted).toBe(false);

    await request(server)
      .get(`/api/v1/enrollments/${enrollmentId}/certificate`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(400);

    // Quiz view for student strips correctOptionIndex, while instructor sees answer keys
    const studentQuizRes = await request(server)
      .get(`/api/v1/quizzes/${quizId}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    expect((studentQuizRes.body as QuizShape).questions[0].correctOptionIndex).toBeUndefined();

    const instQuizRes = await request(server)
      .get(`/api/v1/quizzes/${quizId}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
    expect((instQuizRes.body as QuizShape).questions[0].correctOptionIndex).toBe(1);

    // Attempt 1 (failing score: 0%)
    const failAttempt = await request(server)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ answers: { q1: 0, q2: 1 } })
      .expect(201);
    const failBody = failAttempt.body as AttemptResponseShape;
    expect(failBody.attempt.scorePercent).toBe(0);
    expect(failBody.attempt.passed).toBe(false);
    expect(failBody.courseCompleted).toBe(false);

    // Attempt 2 (passing score: 100% -> automatically completes course & issues certificate)
    const passAttempt = await request(server)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ answers: { q1: 1, q2: 0 } })
      .expect(201);
    const passBody = passAttempt.body as AttemptResponseShape;
    expect(passBody.attempt.scorePercent).toBe(100);
    expect(passBody.attempt.passed).toBe(true);
    expect(passBody.courseCompleted).toBe(true);
    expect(passBody.certificate?.certificateCode).toMatch(/^FSD2-CERT-/);

    // Attempt 3 blocked by maxAttempts = 2
    await request(server)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ answers: { q1: 1, q2: 0 } })
      .expect(409);

    // Certificate endpoint returns issued certificate; dropping completed enrollment is blocked
    const certRes = await request(server)
      .get(`/api/v1/enrollments/${enrollmentId}/certificate`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    expect((certRes.body as { certificateCode: string }).certificateCode).toBe(
      passBody.certificate?.certificateCode,
    );

    await request(server)
      .delete(`/api/v1/enrollments/${enrollmentId}`)
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(400);

    // Quiz with student attempts cannot be hard-deleted (409)
    await request(server)
      .delete(`/api/v1/quizzes/${quizId}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(409);
  });

  it('handles ratings upsert + aggregates, idempotent wishlist, and interaction tracking rules', async () => {
    const server = getServer();

    // Invalid star rating -> 400
    await request(server)
      .post(`/api/v1/courses/${testCourseId}/ratings`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ stars: 6, comment: 'Too many stars' })
      .expect(400);

    // Upsert rating twice -> single rating record updated, aggregates accurate
    await request(server)
      .post(`/api/v1/courses/${testCourseId}/ratings`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ stars: 3, comment: 'Good start' })
      .expect(201);

    await request(server)
      .post(`/api/v1/courses/${testCourseId}/ratings`)
      .set('Authorization', `Bearer ${student1Token}`)
      .send({ stars: 5, comment: 'Excellent course!' })
      .expect(201);

    const ratingsRes = await request(server)
      .get(`/api/v1/courses/${testCourseId}/ratings`)
      .expect(200);
    const ratingsBody = ratingsRes.body as {
      data: Array<{ stars: number; comment: string }>;
      meta: { total: number };
    };
    expect(ratingsBody.meta.total).toBe(1);
    expect(ratingsBody.data[0].stars).toBe(5);

    // Wishlist idempotency + list + remove
    await request(server)
      .post(`/api/v1/courses/${testCourseId}/wishlist`)
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(200);
    await request(server)
      .post(`/api/v1/courses/${testCourseId}/wishlist`)
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(200);

    const wishlistRes = await request(server)
      .get('/api/v1/courses/wishlist/me')
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(200);
    expect((wishlistRes.body as { meta: { total: number } }).meta.total).toBeGreaterThanOrEqual(1);

    await request(server)
      .delete(`/api/v1/courses/${testCourseId}/wishlist`)
      .set('Authorization', `Bearer ${student2Token}`)
      .expect(200);

    // Interactions: anonymous allowed for SEARCH, blocked for RECOMMENDATION_CLICK
    await request(server)
      .post('/api/v1/interactions')
      .send({
        eventType: InteractionEventType.SEARCH,
        source: `e2e_${runId}`,
        metadata: { query: 'docker' },
      })
      .expect(201);

    await request(server)
      .post('/api/v1/interactions')
      .send({
        eventType: InteractionEventType.RECOMMENDATION_CLICK,
        courseId: testCourseId,
        source: `e2e_${runId}`,
      })
      .expect(401);

    await request(server)
      .post('/api/v1/interactions')
      .set('Authorization', `Bearer ${student1Token}`)
      .send({
        eventType: InteractionEventType.RECOMMENDATION_CLICK,
        courseId: testCourseId,
        source: `e2e_${runId}`,
        metadata: { rank: 1 },
      })
      .expect(201);

    const myInteractions = await request(server)
      .get('/api/v1/interactions/me')
      .set('Authorization', `Bearer ${student1Token}`)
      .expect(200);
    expect((myInteractions.body as { meta: { total: number } }).meta.total).toBeGreaterThanOrEqual(
      1,
    );
  });
});
