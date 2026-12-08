import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CourseLevel, CourseStatus, LessonContentType } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthResponse } from '../src/auth/types/auth.types';
import { GlobalHttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

type HttpServerArg = Parameters<typeof request>[0];

interface CourseDtoShape {
  id: string;
  title: string;
  slug: string;
  status: CourseStatus;
  level: CourseLevel;
  averageRating: number;
  tags: string[];
  lessons?: Array<{
    id: string;
    title: string;
    videoUrl: string | null;
    textContent: string | null;
    isPreview: boolean;
    orderIndex: number;
  }>;
}

interface LessonDtoShape {
  id: string;
  courseId: string;
  title: string;
  contentType: LessonContentType;
  videoUrl: string | null;
  textContent: string | null;
  orderIndex: number;
  isPreview: boolean;
}

interface PaginatedCoursesShape {
  data: CourseDtoShape[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}

interface ErrorEnvelope {
  statusCode: number;
  code: string;
  message: string | string[];
}

describe('Courses & Lessons Integration (Supertest + PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const runId = crypto.randomUUID().slice(0, 8);

  let studentToken = '';
  let instructor1Token = '';
  let instructor2Token = '';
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
    const server = getServer();

    const loginAs = async (email: string): Promise<string> => {
      const res = await request(server)
        .post('/api/v1/auth/login')
        .send({ email, password: 'DevPassword123!' })
        .expect(200);
      return (res.body as AuthResponse).tokens.accessToken;
    };

    studentToken = await loginAs('student1@fsd2.local');
    instructor1Token = await loginAs('instructor1@fsd2.local');
    instructor2Token = await loginAs('instructor2@fsd2.local');
    adminToken = await loginAs('admin@fsd2.local');
  });

  afterAll(async () => {
    if (prisma && createdCourseIds.length > 0) {
      await prisma.lesson.deleteMany({ where: { courseId: { in: createdCourseIds } } });
      await prisma.course.deleteMany({ where: { id: { in: createdCourseIds } } });
    }
    if (app) {
      await app.close();
    }
  });

  it('rejects unauthenticated and student course creation; validates duplicate slug and unknown skills', async () => {
    const server = getServer();

    await request(server)
      .post('/api/v1/courses')
      .send({
        title: 'Unauthorized Course',
        description: 'Should be rejected because no JWT is sent.',
        category: 'Testing',
      })
      .expect(401);

    await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        title: 'Student Attempt Course',
        description: 'Students must not create courses.',
        category: 'Testing',
      })
      .expect(403);

    // Invalid skill slug -> 400
    const badSkillRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: `Bad Skill Course ${runId}`,
        description: 'Testing unknown skill validation behavior.',
        category: 'Testing',
        skillSlugs: ['nonexistent-skill-xyz'],
      })
      .expect(400);
    expect((badSkillRes.body as ErrorEnvelope).code).toBe('INVALID_SKILLS');

    // Duplicate slug -> 409
    await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: 'Duplicate Slug Attempt',
        slug: 'typescript-fundamentals-for-web-engineers',
        description: 'Attempt to reuse an existing seeded course slug.',
        category: 'Web Development',
      })
      .expect(409);
  });

  it('supports course creation, update, publishing validation, lesson CRUD/reorder, ownership, admin override, and archiving', async () => {
    const server = getServer();
    const slug = `e2e-course-${runId}`;

    // 1. Create DRAFT course as Instructor 1 (without thumbnailUrl initially)
    const createRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: `E2E Architecture Course ${runId}`,
        subtitle: 'Hands-on testing of Step 4 workflows',
        slug,
        description: 'Comprehensive course covering TypeScript, NestJS, and Docker workflows.',
        category: 'Backend Engineering',
        level: CourseLevel.INTERMEDIATE,
        tags: ['E2E', 'NestJS', 'Testing'],
        skillSlugs: ['typescript', 'nestjs'],
      })
      .expect(201);

    const course = createRes.body as CourseDtoShape;
    createdCourseIds.push(course.id);
    expect(course.status).toBe(CourseStatus.DRAFT);
    expect(course.tags).toEqual(['e2e', 'nestjs', 'testing']);

    // Draft hidden from public & students, visible to owner & admin
    await request(server).get(`/api/v1/courses/${course.id}`).expect(404);
    await request(server)
      .get(`/api/v1/courses/${course.id}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(404);
    await request(server)
      .get(`/api/v1/courses/${course.id}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);

    // 2. Ownership enforcement: Instructor 2 cannot update, publish, or add lessons
    await request(server)
      .patch(`/api/v1/courses/${course.id}`)
      .set('Authorization', `Bearer ${instructor2Token}`)
      .send({ title: 'Hijacked Title' })
      .expect(403);

    await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructor2Token}`)
      .send({
        courseId: course.id,
        title: 'Unauthorized Lesson',
        contentType: LessonContentType.TEXT,
        textContent: 'Not allowed',
      })
      .expect(403);

    // 3. Publishing validation fails when thumbnailUrl and lessons are missing
    const failPublishRes = await request(server)
      .post(`/api/v1/courses/${course.id}/publish`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(400);
    expect((failPublishRes.body as ErrorEnvelope).code).toBe('COURSE_PUBLISH_VALIDATION_FAILED');
    expect(Array.isArray((failPublishRes.body as ErrorEnvelope).message)).toBe(true);

    // 4. Update course with thumbnailUrl
    await request(server)
      .patch(`/api/v1/courses/${course.id}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        thumbnailUrl: 'https://cdn.example.local/thumbs/e2e-course.png',
        estimatedMinutes: 90,
      })
      .expect(200);

    // Still fails publish until at least one lesson exists
    await request(server)
      .post(`/api/v1/courses/${course.id}/publish`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(400);

    // 5. Lesson CRUD: Student blocked; Instructor creates VIDEO + Markdown TEXT lessons
    await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        courseId: course.id,
        title: 'Student Forbidden Lesson',
        contentType: LessonContentType.TEXT,
        textContent: 'Nope',
      })
      .expect(403);

    const lesson1Res = await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        courseId: course.id,
        title: 'Intro Video Lesson',
        contentType: LessonContentType.VIDEO,
        videoUrl: 'https://cdn.example.local/video-1.mp4',
        durationSeconds: 300,
        isPreview: true,
      })
      .expect(201);
    const lesson1 = lesson1Res.body as LessonDtoShape;

    const lesson2Res = await request(server)
      .post('/api/v1/lessons')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        courseId: course.id,
        title: 'Architecture Markdown Guide',
        contentType: LessonContentType.TEXT,
        textContent: '# Lesson 2\n\nDetailed markdown notes.',
        durationSeconds: 420,
        isPreview: false,
      })
      .expect(201);
    const lesson2 = lesson2Res.body as LessonDtoShape;
    expect(lesson1.orderIndex).toBe(1);
    expect(lesson2.orderIndex).toBe(2);

    // Update lesson 2
    const updatedL2 = await request(server)
      .patch(`/api/v1/lessons/${lesson2.id}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({ title: 'Updated Architecture Guide' })
      .expect(200);
    expect((updatedL2.body as LessonDtoShape).title).toBe('Updated Architecture Guide');

    // Reorder lessons (swap 2 and 1)
    const reorderRes = await request(server)
      .patch(`/api/v1/lessons/course/${course.id}/reorder`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({ lessonIds: [lesson2.id, lesson1.id] })
      .expect(200);
    const reordered = reorderRes.body as LessonDtoShape[];
    expect(reordered[0].id).toBe(lesson2.id);
    expect(reordered[0].orderIndex).toBe(1);
    expect(reordered[1].id).toBe(lesson1.id);
    expect(reordered[1].orderIndex).toBe(2);

    // 6. Publish course -> succeeds
    const publishRes = await request(server)
      .post(`/api/v1/courses/${course.id}/publish`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
    expect((publishRes.body as CourseDtoShape).status).toBe(CourseStatus.PUBLISHED);

    // Public detail returns preview lesson content, masks non-preview lesson content
    const publicDetail = await request(server).get(`/api/v1/courses/${course.id}`).expect(200);
    const detailBody = publicDetail.body as CourseDtoShape;
    expect(detailBody.lessons).toHaveLength(2);
    const previewLesson = detailBody.lessons?.find((l) => l.id === lesson1.id);
    const lockedLesson = detailBody.lessons?.find((l) => l.id === lesson2.id);
    expect(previewLesson?.videoUrl).toBe('https://cdn.example.local/video-1.mp4');
    expect(lockedLesson?.textContent).toBeNull();

    // Non-preview single lesson endpoint rejects unauthenticated callers
    await request(server).get(`/api/v1/lessons/${lesson2.id}`).expect(403);
    await request(server).get(`/api/v1/lessons/${lesson1.id}`).expect(200);

    // 7. Admin can manage/archive any instructor's course & view all courses in /courses/manage
    const adminManageRes = await request(server)
      .get('/api/v1/courses/manage?limit=20')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((adminManageRes.body as PaginatedCoursesShape).meta.total).toBeGreaterThanOrEqual(11);

    const archiveRes = await request(server)
      .post(`/api/v1/courses/${course.id}/archive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((archiveRes.body as CourseDtoShape).status).toBe(CourseStatus.ARCHIVED);

    // Archived course hidden from public catalog
    await request(server).get(`/api/v1/courses/${course.id}`).expect(404);

    // Delete lesson 2 works cleanly when no progress exists
    await request(server)
      .delete(`/api/v1/lessons/${lesson2.id}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
  });

  it('supports catalog listing, pagination, filters (level, skill, tags, minRating, keyword), and sorting', async () => {
    const server = getServer();

    // Pagination & published-only check (9 seeded published courses; draft excluded)
    const page1 = await request(server).get('/api/v1/courses?page=1&limit=4').expect(200);
    const p1Body = page1.body as PaginatedCoursesShape;
    expect(p1Body.data.length).toBeLessThanOrEqual(4);
    expect(p1Body.meta.page).toBe(1);
    expect(p1Body.meta.limit).toBe(4);
    expect(p1Body.meta.total).toBeGreaterThanOrEqual(9);
    expect(p1Body.meta.hasNextPage).toBe(true);
    expect(p1Body.meta.hasPrevPage).toBe(false);
    expect(p1Body.data.every((c) => c.status === CourseStatus.PUBLISHED)).toBe(true);

    // Filter by level & skill
    const filtered = await request(server)
      .get('/api/v1/courses?level=BEGINNER&skill=typescript')
      .expect(200);
    const filteredBody = filtered.body as PaginatedCoursesShape;
    expect(filteredBody.data.length).toBeGreaterThanOrEqual(1);
    expect(filteredBody.data.every((c) => c.level === CourseLevel.BEGINNER)).toBe(true);

    // Filter by tags, minRating & sort=rating
    const rated = await request(server)
      .get('/api/v1/courses?tags=fastapi,python&minRating=4&sort=rating')
      .expect(200);
    const ratedBody = rated.body as PaginatedCoursesShape;
    expect(ratedBody.data.length).toBeGreaterThanOrEqual(1);
    expect(ratedBody.data.every((c) => c.averageRating >= 4)).toBe(true);

    // Keyword search
    const searched = await request(server).get('/api/v1/courses?q=Scikit-learn').expect(200);
    const searchBody = searched.body as PaginatedCoursesShape;
    expect(searchBody.data.some((c) => c.title.includes('Scikit-learn'))).toBe(true);
  });

  it('archives instead of hard-deleting when DELETE /courses/:id targets a course with enrollments, and hard-deletes unused DRAFT', async () => {
    const server = getServer();

    // Unused draft -> hard delete
    const draftRes = await request(server)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${instructor1Token}`)
      .send({
        title: `Disposable Draft ${runId}`,
        description: 'Unused draft course that can be safely deleted.',
        category: 'Testing',
      })
      .expect(201);
    const draftId = (draftRes.body as CourseDtoShape).id;

    const delDraftRes = await request(server)
      .delete(`/api/v1/courses/${draftId}`)
      .set('Authorization', `Bearer ${instructor1Token}`)
      .expect(200);
    expect(delDraftRes.body).toEqual({ deleted: true, archived: false, id: draftId });

    // Seeded course with enrollments -> archives rather than deleting historical records
    const enrolledCourse = await prisma.course.findFirst({
      where: { enrollments: { some: {} }, status: CourseStatus.PUBLISHED },
      select: { id: true, status: true },
    });
    expect(enrolledCourse).not.toBeNull();

    if (enrolledCourse) {
      try {
        const delEnrolledRes = await request(server)
          .delete(`/api/v1/courses/${enrolledCourse.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        expect(delEnrolledRes.body).toEqual({
          deleted: false,
          archived: true,
          id: enrolledCourse.id,
        });
      } finally {
        await prisma.course.update({
          where: { id: enrolledCourse.id },
          data: { status: CourseStatus.PUBLISHED },
        });
      }
    }
  });
});
