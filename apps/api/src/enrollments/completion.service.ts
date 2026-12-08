import * as crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  Certificate,
  EnrollmentStatus,
  InteractionEventType,
  Prisma,
  SkillSource,
} from '@prisma/client';

export interface CompletionEvaluationResult {
  progressPercent: number;
  isCompleted: boolean;
  newlyCompleted: boolean;
  certificate: Certificate | null;
}

/**
 * Evaluates lesson progress and required quiz pass status to update enrollment progress,
 * issue completion certificates, and grant earned course skills inside a Prisma transaction.
 */
@Injectable()
export class CompletionService {
  async evaluateEnrollment(
    tx: Prisma.TransactionClient,
    enrollmentId: string,
  ): Promise<CompletionEvaluationResult> {
    const enrollment = await tx.enrollment.findUniqueOrThrow({
      where: { id: enrollmentId },
      select: {
        id: true,
        userId: true,
        courseId: true,
        status: true,
        completedAt: true,
      },
    });

    const [totalLessons, completedLessons, requiredQuizzes] = await Promise.all([
      tx.lesson.count({ where: { courseId: enrollment.courseId } }),
      tx.progress.count({ where: { enrollmentId, isCompleted: true } }),
      tx.quiz.findMany({
        where: { courseId: enrollment.courseId, isRequired: true },
        select: { id: true },
      }),
    ]);

    const progressPercent =
      totalLessons > 0
        ? Math.min(100, Math.round((completedLessons / totalLessons) * 10000) / 100)
        : 0;

    let allRequiredQuizzesPassed = true;
    if (requiredQuizzes.length > 0) {
      const passedAttempts = await tx.quizAttempt.findMany({
        where: {
          userId: enrollment.userId,
          quizId: { in: requiredQuizzes.map((q) => q.id) },
          passed: true,
        },
        select: { quizId: true },
        distinct: ['quizId'],
      });
      allRequiredQuizzesPassed = passedAttempts.length >= requiredQuizzes.length;
    }

    const lessonsDone = totalLessons > 0 && completedLessons >= totalLessons;
    const isNowCompleted = lessonsDone && allRequiredQuizzesPassed;

    let certificate = await tx.certificate.findUnique({
      where: { enrollmentId },
    });

    if (isNowCompleted) {
      const completedAt = enrollment.completedAt ?? new Date();
      const newlyCompleted = enrollment.status !== EnrollmentStatus.COMPLETED;
      if (newlyCompleted) {
        await tx.enrollment.update({
          where: { id: enrollmentId },
          data: {
            status: EnrollmentStatus.COMPLETED,
            progressPercent: 100,
            completedAt,
            lastAccessedAt: new Date(),
          },
        });

        await tx.interaction.create({
          data: {
            userId: enrollment.userId,
            courseId: enrollment.courseId,
            eventType: InteractionEventType.COURSE_COMPLETE,
            source: 'completion_evaluator',
          },
        });

        await this.grantEarnedCourseSkills(tx, enrollment.userId, enrollment.courseId);
      } else {
        await tx.enrollment.update({
          where: { id: enrollmentId },
          data: { progressPercent: 100, lastAccessedAt: new Date() },
        });
      }

      if (!certificate) {
        certificate = await this.issueCertificateIdempotent(
          tx,
          enrollmentId,
          enrollment.userId,
          enrollment.courseId,
        );
      }

      return { progressPercent: 100, isCompleted: true, newlyCompleted, certificate };
    }

    await tx.enrollment.update({
      where: { id: enrollmentId },
      data: {
        progressPercent,
        lastAccessedAt: new Date(),
      },
    });

    return {
      progressPercent,
      isCompleted: enrollment.status === EnrollmentStatus.COMPLETED,
      newlyCompleted: false,
      certificate,
    };
  }

  private async issueCertificateIdempotent(
    tx: Prisma.TransactionClient,
    enrollmentId: string,
    userId: string,
    courseId: string,
  ): Promise<Certificate> {
    const existing = await tx.certificate.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    if (existing) {
      return existing;
    }

    const code = `FSD2-CERT-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    return tx.certificate.create({
      data: {
        enrollmentId,
        userId,
        courseId,
        certificateCode: code,
        verificationUrl: `/certificates/${code}`,
      },
    });
  }

  private async grantEarnedCourseSkills(
    tx: Prisma.TransactionClient,
    userId: string,
    courseId: string,
  ): Promise<void> {
    const courseSkills = await tx.courseSkill.findMany({
      where: { courseId },
      select: { skillId: true, targetLevel: true },
    });

    for (const cs of courseSkills) {
      await tx.userSkill.upsert({
        where: { userId_skillId: { userId, skillId: cs.skillId } },
        update: {
          proficiencyLevel: cs.targetLevel,
          source: SkillSource.EARNED_FROM_COURSE,
        },
        create: {
          userId,
          skillId: cs.skillId,
          proficiencyLevel: cs.targetLevel,
          source: SkillSource.EARNED_FROM_COURSE,
        },
      });
    }
  }
}
