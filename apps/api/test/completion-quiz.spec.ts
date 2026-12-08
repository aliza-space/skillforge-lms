import { BadRequestException } from '@nestjs/common';
import { EnrollmentStatus, InteractionEventType, Prisma, SkillSource } from '@prisma/client';
import { CoursesService } from '../src/courses/courses.service';
import { CompletionService } from '../src/enrollments/completion.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { QuizzesService } from '../src/quizzes/quizzes.service';

describe('CompletionService & QuizzesService (Unit)', () => {
  it('evaluates partial completion without issuing a certificate when lessons or required quizzes remain', async () => {
    const completionService = new CompletionService();
    const certCreateMock = jest.fn();
    const tx = {
      enrollment: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'enr-1',
          userId: 'usr-1',
          courseId: 'crs-1',
          status: EnrollmentStatus.ACTIVE,
          completedAt: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      lesson: { count: jest.fn().mockResolvedValue(4) },
      progress: { count: jest.fn().mockResolvedValue(2) },
      quiz: { findMany: jest.fn().mockResolvedValue([{ id: 'q-req' }]) },
      quizAttempt: { findMany: jest.fn().mockResolvedValue([]) },
      certificate: { findUnique: jest.fn().mockResolvedValue(null), create: certCreateMock },
      interaction: { create: jest.fn() },
      courseSkill: { findMany: jest.fn().mockResolvedValue([]) },
      userSkill: { upsert: jest.fn() },
    } as unknown as Prisma.TransactionClient;

    const result = await completionService.evaluateEnrollment(tx, 'enr-1');

    expect(result.progressPercent).toBe(50);
    expect(result.isCompleted).toBe(false);
    expect(result.certificate).toBeNull();
    expect(certCreateMock).not.toHaveBeenCalled();
  });

  it('completes enrollment, issues certificate, logs COURSE_COMPLETE, and grants skills when all lessons and required quizzes pass', async () => {
    const completionService = new CompletionService();
    const interactionCreateMock = jest.fn<
      Promise<unknown>,
      [{ data: { eventType: InteractionEventType } }]
    >(() => Promise.resolve({}));
    const userSkillUpsertMock = jest.fn<Promise<unknown>, [{ create: { source: SkillSource } }]>(
      () => Promise.resolve({}),
    );

    const tx = {
      enrollment: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'enr-1',
          userId: 'usr-1',
          courseId: 'crs-1',
          status: EnrollmentStatus.ACTIVE,
          completedAt: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      lesson: { count: jest.fn().mockResolvedValue(2) },
      progress: { count: jest.fn().mockResolvedValue(2) },
      quiz: { findMany: jest.fn().mockResolvedValue([{ id: 'q-req' }]) },
      quizAttempt: { findMany: jest.fn().mockResolvedValue([{ quizId: 'q-req' }]) },
      certificate: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'cert-1',
          enrollmentId: 'enr-1',
          userId: 'usr-1',
          courseId: 'crs-1',
          certificateCode: 'FSD2-CERT-2026-TEST',
        }),
      },
      interaction: { create: interactionCreateMock },
      courseSkill: {
        findMany: jest.fn().mockResolvedValue([{ skillId: 'sk-1', targetLevel: 'INTERMEDIATE' }]),
      },
      userSkill: { upsert: userSkillUpsertMock },
    } as unknown as Prisma.TransactionClient;

    const result = await completionService.evaluateEnrollment(tx, 'enr-1');

    expect(result.progressPercent).toBe(100);
    expect(result.isCompleted).toBe(true);
    expect(result.certificate?.certificateCode).toBe('FSD2-CERT-2026-TEST');
    expect(interactionCreateMock.mock.calls[0][0].data.eventType).toBe(
      InteractionEventType.COURSE_COMPLETE,
    );
    expect(userSkillUpsertMock.mock.calls[0][0].create.source).toBe(SkillSource.EARNED_FROM_COURSE);
  });

  it('rejects malformed quiz questions with duplicate IDs or out-of-range correctOptionIndex', async () => {
    const coursesService = {
      findCourseAndAssertOwnership: jest.fn().mockResolvedValue({ id: 'crs-1' }),
    } as unknown as CoursesService;
    const prisma = {
      lesson: { findUnique: jest.fn() },
      quiz: { create: jest.fn() },
    } as unknown as PrismaService;
    const completion = new CompletionService();

    const service = new QuizzesService(prisma, coursesService, completion);
    const instructor = {
      id: 'inst-1',
      email: 'i@fsd2.local',
      name: 'Inst',
      role: 'INSTRUCTOR' as const,
    };

    await expect(
      service.create(
        {
          courseId: 'crs-1',
          title: 'Bad Index Quiz',
          passThreshold: 70,
          isRequired: true,
          questions: [
            {
              id: 'q1',
              prompt: 'Question 1?',
              options: ['A', 'B'],
              correctOptionIndex: 5,
              points: 1,
            },
          ],
        },
        instructor,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.create(
        {
          courseId: 'crs-1',
          title: 'Duplicate ID Quiz',
          passThreshold: 70,
          isRequired: true,
          questions: [
            { id: 'q1', prompt: 'Q1?', options: ['A', 'B'], correctOptionIndex: 0, points: 1 },
            { id: 'q1', prompt: 'Q2?', options: ['A', 'B'], correctOptionIndex: 1, points: 1 },
          ],
        },
        instructor,
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
