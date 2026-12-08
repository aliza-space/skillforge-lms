import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EnrollmentStatus, InteractionEventType, Role } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { CompletionService } from '../enrollments/completion.service';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { UpdateLessonProgressDto } from './dto/update-progress.dto';

@Injectable()
export class ProgressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly completionService: CompletionService,
    private readonly recoRefresh: RecoRefreshService,
  ) {}

  /**
   * Returns overall enrollment progress and per-lesson Progress records.
   */
  async getEnrollmentProgress(enrollmentId: string, currentUser: AuthenticatedUser) {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { id: enrollmentId },
      include: {
        certificate: true,
        progress: {
          orderBy: { lesson: { orderIndex: 'asc' } },
          include: {
            lesson: {
              select: {
                id: true,
                title: true,
                orderIndex: true,
                contentType: true,
                durationSeconds: true,
              },
            },
          },
        },
      },
    });

    if (!enrollment) {
      throw new NotFoundException({
        message: 'Enrollment not found',
        code: 'ENROLLMENT_NOT_FOUND',
      });
    }

    if (currentUser.role !== Role.ADMIN && enrollment.userId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to view this enrollment progress',
        code: 'FORBIDDEN',
      });
    }

    return enrollment;
  }

  /**
   * Marks a lesson as completed for the enrolled user and evaluates course completion.
   */
  async completeLesson(lessonId: string, currentUser: AuthenticatedUser) {
    const { enrollment, lesson } = await this.findEnrolledLessonOrThrow(lessonId, currentUser.id);

    const result = await this.prisma.$transaction(async (tx) => {
      const existingProgress = await tx.progress.findUnique({
        where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId } },
        select: { isCompleted: true },
      });

      const progress = await tx.progress.upsert({
        where: {
          enrollmentId_lessonId: {
            enrollmentId: enrollment.id,
            lessonId,
          },
        },
        update: {
          isCompleted: true,
          completedAt: new Date(),
        },
        create: {
          enrollmentId: enrollment.id,
          lessonId,
          isCompleted: true,
          secondsWatched: lesson.durationSeconds,
          lastPositionSeconds: lesson.durationSeconds,
          completedAt: new Date(),
        },
      });

      if (!existingProgress?.isCompleted) {
        await tx.interaction.create({
          data: {
            userId: currentUser.id,
            courseId: lesson.courseId,
            eventType: InteractionEventType.LESSON_COMPLETE,
            source: 'lesson_player',
            metadata: { lessonId },
          },
        });
      }

      const evaluation = await this.completionService.evaluateEnrollment(tx, enrollment.id);

      return {
        progress,
        enrollmentId: enrollment.id,
        progressPercent: evaluation.progressPercent,
        courseCompleted: evaluation.isCompleted,
        newlyCompleted: evaluation.newlyCompleted,
        certificate: evaluation.certificate,
      };
    });

    if (result.newlyCompleted) {
      await this.recoRefresh.enqueueRefresh({
        reason: 'enrollment_completed',
        scope: 'user',
        courseId: lesson.courseId,
        userId: currentUser.id,
      });
    }

    const { newlyCompleted: _ignored, ...response } = result;
    void _ignored;
    return response;
  }

  /**
   * Updates watch time and playback position for an enrolled learner's lesson.
   */
  async updateWatchProgress(
    lessonId: string,
    dto: UpdateLessonProgressDto,
    currentUser: AuthenticatedUser,
  ) {
    const { enrollment } = await this.findEnrolledLessonOrThrow(lessonId, currentUser.id);

    return this.prisma.$transaction(async (tx) => {
      const progress = await tx.progress.upsert({
        where: {
          enrollmentId_lessonId: {
            enrollmentId: enrollment.id,
            lessonId,
          },
        },
        update: {
          secondsWatched: dto.secondsWatched,
          lastPositionSeconds: dto.lastPositionSeconds,
        },
        create: {
          enrollmentId: enrollment.id,
          lessonId,
          isCompleted: false,
          secondsWatched: dto.secondsWatched ?? 0,
          lastPositionSeconds: dto.lastPositionSeconds ?? 0,
        },
      });

      await tx.enrollment.update({
        where: { id: enrollment.id },
        data: { lastAccessedAt: new Date() },
      });

      return progress;
    });
  }

  private async findEnrolledLessonOrThrow(lessonId: string, userId: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { id: true, courseId: true, durationSeconds: true },
    });

    if (!lesson) {
      throw new NotFoundException({
        message: 'Lesson not found',
        code: 'LESSON_NOT_FOUND',
      });
    }

    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        userId,
        courseId: lesson.courseId,
        status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
      },
      select: { id: true, status: true },
    });

    if (!enrollment) {
      throw new ForbiddenException({
        message: 'You must be enrolled in this course to track lesson progress',
        code: 'ENROLLMENT_REQUIRED',
      });
    }

    return { lesson, enrollment };
  }
}
