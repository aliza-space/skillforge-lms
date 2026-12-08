import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CourseStatus, Lesson, LessonContentType, Role, SearchOutboxAction } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { CoursesService } from '../courses/courses.service';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { SearchService } from '../search/search.service';
import { CreateLessonDto } from './dto/create-lesson.dto';
import { ReorderLessonsDto, UpdateLessonDto } from './dto/update-lesson.dto';

@Injectable()
export class LessonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coursesService: CoursesService,
    private readonly searchService: SearchService,
    private readonly recoRefresh: RecoRefreshService,
  ) {}

  /**
   * Lists ordered lessons for a course, masking non-preview content unless enrolled/owner/admin.
   */
  async findByCourse(courseId: string, currentUser?: AuthenticatedUser): Promise<Lesson[]> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, instructorId: true, status: true },
    });

    if (!course) {
      throw new NotFoundException({ message: 'Course not found', code: 'COURSE_NOT_FOUND' });
    }

    const isOwnerOrAdmin =
      currentUser !== undefined &&
      (currentUser.role === Role.ADMIN || course.instructorId === currentUser.id);

    if (course.status !== CourseStatus.PUBLISHED && !isOwnerOrAdmin) {
      throw new NotFoundException({ message: 'Course not found', code: 'COURSE_NOT_FOUND' });
    }

    const hasFullAccess = await this.hasCourseContentAccess(
      course.id,
      isOwnerOrAdmin,
      currentUser?.id,
    );

    const lessons = await this.prisma.lesson.findMany({
      where: { courseId },
      orderBy: { orderIndex: 'asc' },
    });

    return lessons.map((lesson) => {
      if (hasFullAccess || lesson.isPreview) {
        return lesson;
      }
      return {
        ...lesson,
        videoUrl: null,
        textContent: null,
      };
    });
  }

  /**
   * Retrieves a single lesson if it is a preview on a published course or caller has course access.
   */
  async findOne(id: string, currentUser?: AuthenticatedUser): Promise<Lesson> {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id },
      include: {
        course: { select: { id: true, instructorId: true, status: true } },
      },
    });

    if (!lesson) {
      throw new NotFoundException({ message: 'Lesson not found', code: 'LESSON_NOT_FOUND' });
    }

    const isOwnerOrAdmin =
      currentUser !== undefined &&
      (currentUser.role === Role.ADMIN || lesson.course.instructorId === currentUser.id);

    if (lesson.course.status !== CourseStatus.PUBLISHED && !isOwnerOrAdmin) {
      throw new NotFoundException({ message: 'Lesson not found', code: 'LESSON_NOT_FOUND' });
    }

    const hasFullAccess = await this.hasCourseContentAccess(
      lesson.course.id,
      isOwnerOrAdmin,
      currentUser?.id,
    );

    if (!hasFullAccess && !lesson.isPreview) {
      throw new ForbiddenException({
        message: 'Enrollment required to access this lesson',
        code: 'LESSON_ACCESS_FORBIDDEN',
      });
    }

    const { course: _course, ...lessonData } = lesson;
    void _course;
    return lessonData;
  }

  /**
   * Creates a VIDEO or TEXT lesson after verifying parent course ownership.
   */
  async create(dto: CreateLessonDto, currentUser: AuthenticatedUser): Promise<Lesson> {
    const parentCourse = await this.coursesService.findCourseAndAssertOwnership(
      dto.courseId,
      currentUser,
    );

    this.assertValidContent(dto.contentType, dto.videoUrl, dto.textContent);

    if (dto.moduleId) {
      const mod = await this.prisma.courseModule.findUnique({
        where: { id: dto.moduleId },
        select: { courseId: true },
      });
      if (!mod || mod.courseId !== dto.courseId) {
        throw new BadRequestException({
          message: 'moduleId does not belong to the specified course',
          code: 'INVALID_MODULE',
        });
      }
    }

    let orderIndex = dto.orderIndex;
    if (orderIndex === undefined) {
      const maxAgg = await this.prisma.lesson.aggregate({
        where: { courseId: dto.courseId },
        _max: { orderIndex: true },
      });
      orderIndex = (maxAgg._max.orderIndex ?? 0) + 1;
    } else {
      const collision = await this.prisma.lesson.findUnique({
        where: { courseId_orderIndex: { courseId: dto.courseId, orderIndex } },
        select: { id: true },
      });
      if (collision) {
        throw new ConflictException({
          message: `A lesson with orderIndex ${orderIndex} already exists in this course`,
          code: 'LESSON_ORDER_CONFLICT',
        });
      }
    }

    const { lesson, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.lesson.create({
        data: {
          courseId: dto.courseId,
          moduleId: dto.moduleId ?? null,
          title: dto.title.trim(),
          contentType: dto.contentType,
          videoUrl: dto.videoUrl?.trim() ?? null,
          textContent: dto.textContent ?? null,
          durationSeconds: dto.durationSeconds,
          orderIndex,
          isPreview: dto.isPreview,
        },
      });

      let eventId: string | null = null;
      if (parentCourse.status === CourseStatus.PUBLISHED) {
        const ev = await this.searchService.recordOutboxEvent(
          tx,
          dto.courseId,
          SearchOutboxAction.UPSERT,
        );
        eventId = ev.id;
      }

      return { lesson: created, outboxEventId: eventId };
    });

    if (outboxEventId) {
      await this.searchService.enqueueOutboxEvent(outboxEventId);
      await this.recoRefresh.enqueueRefresh({
        reason: 'lesson_changed',
        scope: 'catalog',
        courseId: dto.courseId,
      });
    }

    return lesson;
  }

  /**
   * Updates lesson content, metadata, or order index after verifying parent course ownership.
   */
  async update(id: string, dto: UpdateLessonDto, currentUser: AuthenticatedUser): Promise<Lesson> {
    const existing = await this.findLessonAndAssertOwnership(id, currentUser);

    const nextContentType = dto.contentType ?? existing.contentType;
    const nextVideoUrl = dto.videoUrl !== undefined ? dto.videoUrl : existing.videoUrl;
    const nextTextContent = dto.textContent !== undefined ? dto.textContent : existing.textContent;
    this.assertValidContent(nextContentType, nextVideoUrl, nextTextContent);

    if (dto.moduleId) {
      const mod = await this.prisma.courseModule.findUnique({
        where: { id: dto.moduleId },
        select: { courseId: true },
      });
      if (!mod || mod.courseId !== existing.courseId) {
        throw new BadRequestException({
          message: 'moduleId does not belong to the parent course',
          code: 'INVALID_MODULE',
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.orderIndex !== undefined && dto.orderIndex !== existing.orderIndex) {
        const conflicting = await tx.lesson.findUnique({
          where: {
            courseId_orderIndex: { courseId: existing.courseId, orderIndex: dto.orderIndex },
          },
          select: { id: true },
        });
        if (conflicting) {
          await tx.lesson.update({
            where: { id: conflicting.id },
            data: { orderIndex: -Math.abs(existing.orderIndex) - 1000 },
          });
          await tx.lesson.update({
            where: { id },
            data: { orderIndex: dto.orderIndex },
          });
          await tx.lesson.update({
            where: { id: conflicting.id },
            data: { orderIndex: existing.orderIndex },
          });
        }
      }

      return tx.lesson.update({
        where: { id },
        data: {
          moduleId: dto.moduleId !== undefined ? dto.moduleId : undefined,
          title: dto.title !== undefined ? dto.title.trim() : undefined,
          contentType: dto.contentType,
          videoUrl: dto.videoUrl !== undefined ? (dto.videoUrl?.trim() ?? null) : undefined,
          textContent: dto.textContent !== undefined ? dto.textContent : undefined,
          durationSeconds: dto.durationSeconds,
          orderIndex: dto.orderIndex,
          isPreview: dto.isPreview,
        },
      });
    });
  }

  /**
   * Reorders all lessons of a course atomically given the complete ordered list of lesson IDs.
   */
  async reorder(
    courseId: string,
    dto: ReorderLessonsDto,
    currentUser: AuthenticatedUser,
  ): Promise<Lesson[]> {
    await this.coursesService.findCourseAndAssertOwnership(courseId, currentUser);

    const existingLessons = await this.prisma.lesson.findMany({
      where: { courseId },
      select: { id: true },
    });

    const existingIds = new Set(existingLessons.map((l) => l.id));
    const uniqueInputIds = new Set(dto.lessonIds);

    if (
      uniqueInputIds.size !== dto.lessonIds.length ||
      uniqueInputIds.size !== existingIds.size ||
      dto.lessonIds.some((id) => !existingIds.has(id))
    ) {
      throw new BadRequestException({
        message: 'lessonIds must contain every lesson ID of the course exactly once',
        code: 'INVALID_LESSON_REORDER',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < dto.lessonIds.length; i++) {
        await tx.lesson.update({
          where: { id: dto.lessonIds[i] },
          data: { orderIndex: -(i + 1) },
        });
      }
      for (let i = 0; i < dto.lessonIds.length; i++) {
        await tx.lesson.update({
          where: { id: dto.lessonIds[i] },
          data: { orderIndex: i + 1 },
        });
      }
    });

    return this.prisma.lesson.findMany({
      where: { courseId },
      orderBy: { orderIndex: 'asc' },
    });
  }

  /**
   * Deletes a lesson if no progress records exist, and re-normalizes orderIndex 1..N.
   */
  async remove(id: string, currentUser: AuthenticatedUser): Promise<{ deleted: true; id: string }> {
    const existing = await this.findLessonAndAssertOwnership(id, currentUser);

    const progressCount = await this.prisma.progress.count({
      where: { lessonId: id },
    });

    if (progressCount > 0) {
      throw new ConflictException({
        message: 'Cannot delete a lesson that already has student progress records',
        code: 'LESSON_HAS_PROGRESS',
      });
    }

    const outboxEventId = await this.prisma.$transaction(async (tx) => {
      await tx.lesson.delete({ where: { id } });

      const remaining = await tx.lesson.findMany({
        where: { courseId: existing.courseId },
        orderBy: { orderIndex: 'asc' },
        select: { id: true },
      });

      for (let i = 0; i < remaining.length; i++) {
        await tx.lesson.update({
          where: { id: remaining[i].id },
          data: { orderIndex: -(i + 1) },
        });
      }
      for (let i = 0; i < remaining.length; i++) {
        await tx.lesson.update({
          where: { id: remaining[i].id },
          data: { orderIndex: i + 1 },
        });
      }

      if (existing.course.status === CourseStatus.PUBLISHED) {
        const ev = await this.searchService.recordOutboxEvent(
          tx,
          existing.courseId,
          SearchOutboxAction.UPSERT,
        );
        return ev.id;
      }

      return null;
    });

    if (outboxEventId) {
      await this.searchService.enqueueOutboxEvent(outboxEventId);
      await this.recoRefresh.enqueueRefresh({
        reason: 'lesson_changed',
        scope: 'catalog',
        courseId: existing.courseId,
      });
    }

    return { deleted: true, id };
  }

  private async findLessonAndAssertOwnership(lessonId: string, currentUser: AuthenticatedUser) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: {
        course: { select: { id: true, instructorId: true, status: true } },
      },
    });

    if (!lesson) {
      throw new NotFoundException({ message: 'Lesson not found', code: 'LESSON_NOT_FOUND' });
    }

    if (currentUser.role !== Role.ADMIN && lesson.course.instructorId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to modify lessons for this course',
        code: 'COURSE_OWNERSHIP_REQUIRED',
      });
    }

    return lesson;
  }

  private async hasCourseContentAccess(
    courseId: string,
    isOwnerOrAdmin: boolean,
    userId?: string,
  ): Promise<boolean> {
    if (isOwnerOrAdmin) {
      return true;
    }
    if (!userId) {
      return false;
    }
    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        userId,
        courseId,
        status: { in: ['ACTIVE', 'COMPLETED'] },
      },
      select: { id: true },
    });
    return Boolean(enrollment);
  }

  private assertValidContent(
    contentType: LessonContentType,
    videoUrl?: string | null,
    textContent?: string | null,
  ): void {
    if (contentType === LessonContentType.VIDEO && (!videoUrl || videoUrl.trim().length === 0)) {
      throw new BadRequestException({
        message: 'VIDEO lessons require a non-empty videoUrl',
        code: 'INVALID_LESSON_CONTENT',
      });
    }
    if (
      contentType === LessonContentType.TEXT &&
      (!textContent || textContent.trim().length === 0)
    ) {
      throw new BadRequestException({
        message: 'TEXT lessons require non-empty textContent',
        code: 'INVALID_LESSON_CONTENT',
      });
    }
  }
}
