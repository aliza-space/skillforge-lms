import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Certificate,
  CourseStatus,
  EnrollmentStatus,
  InteractionEventType,
  Prisma,
  Role,
  SearchOutboxAction,
} from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import {
  buildPaginatedResponse,
  PaginatedResponse,
  PaginationQueryDto,
} from '../common/dto/pagination.dto';
import { CoursesService } from '../courses/courses.service';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { SearchService } from '../search/search.service';
import { CompletionService } from './completion.service';

const ENROLLMENT_INCLUDE = {
  course: {
    select: {
      id: true,
      title: true,
      slug: true,
      thumbnailUrl: true,
      level: true,
      category: true,
      instructor: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  certificate: true,
} satisfies Prisma.EnrollmentInclude;

export type EnrollmentSummary = Prisma.EnrollmentGetPayload<{
  include: typeof ENROLLMENT_INCLUDE;
}>;

@Injectable()
export class EnrollmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coursesService: CoursesService,
    private readonly completionService: CompletionService,
    private readonly searchService: SearchService,
    private readonly recoRefresh: RecoRefreshService,
  ) {}

  /**
   * Enrolls the authenticated user in a PUBLISHED course, preventing duplicate ACTIVE or COMPLETED enrollments.
   */
  async enroll(courseId: string, currentUser: AuthenticatedUser): Promise<EnrollmentSummary> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, status: true },
    });

    if (!course || course.status !== CourseStatus.PUBLISHED) {
      throw new NotFoundException({
        message: 'Published course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    const existing = await this.prisma.enrollment.findFirst({
      where: {
        userId: currentUser.id,
        courseId,
        status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
      },
      select: { id: true, status: true },
    });

    if (existing) {
      throw new ConflictException({
        message:
          existing.status === EnrollmentStatus.COMPLETED
            ? 'You have already completed this course'
            : 'You are already actively enrolled in this course',
        code: 'ALREADY_ENROLLED',
      });
    }

    try {
      const { enrollment, outboxEventId } = await this.prisma.$transaction(async (tx) => {
        const created = await tx.enrollment.create({
          data: {
            userId: currentUser.id,
            courseId,
            status: EnrollmentStatus.ACTIVE,
            progressPercent: 0,
          },
          include: ENROLLMENT_INCLUDE,
        });

        await tx.course.update({
          where: { id: courseId },
          data: { enrollmentsCount: { increment: 1 } },
        });

        await tx.interaction.create({
          data: {
            userId: currentUser.id,
            courseId,
            eventType: InteractionEventType.ENROLL,
            source: 'enrollment_api',
          },
        });

        const ev = await this.searchService.recordOutboxEvent(
          tx,
          courseId,
          SearchOutboxAction.UPSERT,
        );

        return { enrollment: created, outboxEventId: ev.id };
      });

      await this.searchService.enqueueOutboxEvent(outboxEventId);
      await this.recoRefresh.enqueueRefresh({
        reason: 'enrollment_created',
        scope: 'user',
        courseId,
        userId: currentUser.id,
      });
      return enrollment;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          message: 'You are already actively enrolled in this course',
          code: 'ALREADY_ENROLLED',
        });
      }
      throw error;
    }
  }

  /**
   * Lists the authenticated user's enrollments with pagination.
   */
  async findMyEnrollments(
    query: PaginationQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<PaginatedResponse<EnrollmentSummary>> {
    const where: Prisma.EnrollmentWhereInput = { userId: currentUser.id };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.enrollment.findMany({
        where,
        include: ENROLLMENT_INCLUDE,
        orderBy: [{ startedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.enrollment.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }

  /**
   * Lists enrollments for a specific course (owner INSTRUCTOR or ADMIN only).
   */
  async findByCourse(courseId: string, query: PaginationQueryDto, currentUser: AuthenticatedUser) {
    await this.coursesService.findCourseAndAssertOwnership(courseId, currentUser);

    const where: Prisma.EnrollmentWhereInput = { courseId };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.enrollment.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
          certificate: {
            select: {
              id: true,
              certificateCode: true,
              issuedAt: true,
            },
          },
        },
        orderBy: [{ startedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.enrollment.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }

  /**
   * Marks an ACTIVE enrollment as DROPPED (cannot drop an already COMPLETED enrollment).
   */
  async dropEnrollment(
    enrollmentId: string,
    currentUser: AuthenticatedUser,
  ): Promise<EnrollmentSummary> {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { id: enrollmentId },
      select: { id: true, userId: true, courseId: true, status: true },
    });

    if (!enrollment) {
      throw new NotFoundException({
        message: 'Enrollment not found',
        code: 'ENROLLMENT_NOT_FOUND',
      });
    }

    if (currentUser.role !== Role.ADMIN && enrollment.userId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to modify this enrollment',
        code: 'FORBIDDEN',
      });
    }

    if (enrollment.status === EnrollmentStatus.COMPLETED) {
      throw new BadRequestException({
        message: 'Completed enrollments cannot be dropped',
        code: 'INVALID_ENROLLMENT_TRANSITION',
      });
    }

    if (enrollment.status === EnrollmentStatus.DROPPED) {
      throw new BadRequestException({
        message: 'Enrollment is already dropped',
        code: 'INVALID_ENROLLMENT_TRANSITION',
      });
    }

    const { updatedEnrollment, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.enrollment.update({
        where: { id: enrollmentId },
        data: { status: EnrollmentStatus.DROPPED },
        include: ENROLLMENT_INCLUDE,
      });

      await tx.course.updateMany({
        where: { id: enrollment.courseId, enrollmentsCount: { gt: 0 } },
        data: { enrollmentsCount: { decrement: 1 } },
      });

      const ev = await this.searchService.recordOutboxEvent(
        tx,
        enrollment.courseId,
        SearchOutboxAction.UPSERT,
      );

      return { updatedEnrollment: updated, outboxEventId: ev.id };
    });

    await this.searchService.enqueueOutboxEvent(outboxEventId);
    await this.recoRefresh.enqueueRefresh({
      reason: 'enrollment_dropped',
      scope: 'user',
      courseId: enrollment.courseId,
      userId: enrollment.userId,
    });
    return updatedEnrollment;
  }

  /**
   * Retrieves an issued certificate or issues one if all completion criteria are satisfied.
   */
  async getOrIssueCertificate(
    enrollmentId: string,
    currentUser: AuthenticatedUser,
  ): Promise<Certificate> {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { id: enrollmentId },
      select: { id: true, userId: true, status: true },
    });

    if (!enrollment) {
      throw new NotFoundException({
        message: 'Enrollment not found',
        code: 'ENROLLMENT_NOT_FOUND',
      });
    }

    if (currentUser.role !== Role.ADMIN && enrollment.userId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to access this certificate',
        code: 'FORBIDDEN',
      });
    }

    if (enrollment.status === EnrollmentStatus.DROPPED) {
      throw new BadRequestException({
        message: 'Dropped enrollments are not eligible for certificates',
        code: 'CERTIFICATE_REQUIREMENTS_NOT_MET',
      });
    }

    const evaluation = await this.prisma.$transaction((tx) =>
      this.completionService.evaluateEnrollment(tx, enrollmentId),
    );

    if (!evaluation.isCompleted || !evaluation.certificate) {
      throw new BadRequestException({
        message:
          'Complete all course lessons and pass all required quizzes before requesting a certificate',
        code: 'CERTIFICATE_REQUIREMENTS_NOT_MET',
      });
    }

    return evaluation.certificate;
  }
}
