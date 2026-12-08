import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CourseStatus,
  EnrollmentStatus,
  InteractionEventType,
  Prisma,
  Role,
  SearchOutboxAction,
} from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { buildPaginatedResponse, PaginationQueryDto } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { SearchService } from '../search/search.service';
import { UpsertRatingDto } from './dto/rating.dto';

@Injectable()
export class RatingsWishlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
    private readonly recoRefresh: RecoRefreshService,
  ) {}

  /**
   * Creates or updates a user's rating for an enrolled published course and recalculates course aggregates.
   */
  async upsertRating(courseId: string, dto: UpsertRatingDto, currentUser: AuthenticatedUser) {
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

    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        userId: currentUser.id,
        courseId,
        status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
      },
      select: { id: true },
    });

    if (!enrollment) {
      throw new ForbiddenException({
        message: 'You must be enrolled in this course to submit a rating',
        code: 'ENROLLMENT_REQUIRED',
      });
    }

    const { rating, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      const savedRating = await tx.rating.upsert({
        where: { userId_courseId: { userId: currentUser.id, courseId } },
        update: {
          stars: dto.stars,
          comment: dto.comment?.trim() ?? null,
        },
        create: {
          userId: currentUser.id,
          courseId,
          stars: dto.stars,
          comment: dto.comment?.trim() ?? null,
        },
        include: {
          user: {
            select: { id: true, name: true, avatarUrl: true },
          },
        },
      });

      const agg = await tx.rating.aggregate({
        where: { courseId },
        _avg: { stars: true },
        _count: { stars: true },
      });

      await tx.course.update({
        where: { id: courseId },
        data: {
          averageRating: agg._avg.stars ?? 0,
          ratingsCount: agg._count.stars,
        },
      });

      await tx.interaction.create({
        data: {
          userId: currentUser.id,
          courseId,
          eventType: InteractionEventType.RATE,
          source: 'course_ratings',
          metadata: { stars: dto.stars },
        },
      });

      const ev = await this.searchService.recordOutboxEvent(
        tx,
        courseId,
        SearchOutboxAction.UPSERT,
      );

      return { rating: savedRating, outboxEventId: ev.id };
    });

    await this.searchService.enqueueOutboxEvent(outboxEventId);
    await this.recoRefresh.enqueueRefresh({
      reason: 'rating_upserted',
      scope: 'catalog',
      courseId,
      userId: currentUser.id,
    });
    return rating;
  }

  /**
   * Lists paginated ratings for a published course (or draft/archived for owner/ADMIN).
   */
  async findCourseRatings(
    courseId: string,
    query: PaginationQueryDto,
    currentUser?: AuthenticatedUser,
  ) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, status: true, instructorId: true },
    });

    const isOwnerOrAdmin =
      currentUser !== undefined &&
      (currentUser.role === Role.ADMIN || course?.instructorId === currentUser.id);

    if (!course || (course.status !== CourseStatus.PUBLISHED && !isOwnerOrAdmin)) {
      throw new NotFoundException({
        message: 'Course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    const where: Prisma.RatingWhereInput = { courseId };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.rating.findMany({
        where,
        include: {
          user: {
            select: { id: true, name: true, avatarUrl: true },
          },
        },
        orderBy: [{ updatedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.rating.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }

  /**
   * Idempotently adds a published course to the current user's wishlist.
   */
  async addToWishlist(courseId: string, currentUser: AuthenticatedUser) {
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

    const { entry, createdNew } = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.wishlist.findUnique({
        where: { userId_courseId: { userId: currentUser.id, courseId } },
      });

      if (existing) {
        return { entry: existing, createdNew: false };
      }

      const created = await tx.wishlist.create({
        data: {
          userId: currentUser.id,
          courseId,
        },
      });

      await tx.interaction.create({
        data: {
          userId: currentUser.id,
          courseId,
          eventType: InteractionEventType.WISHLIST_ADD,
          source: 'course_wishlist',
        },
      });

      return { entry: created, createdNew: true };
    });

    if (createdNew) {
      await this.recoRefresh.enqueueRefresh({
        reason: 'wishlist_changed',
        scope: 'user',
        courseId,
        userId: currentUser.id,
      });
    }

    return entry;
  }

  /**
   * Removes a course from the current user's wishlist.
   */
  async removeFromWishlist(
    courseId: string,
    currentUser: AuthenticatedUser,
  ): Promise<{ removed: boolean; courseId: string }> {
    const result = await this.prisma.wishlist.deleteMany({
      where: { userId: currentUser.id, courseId },
    });

    if (result.count > 0) {
      await this.recoRefresh.enqueueRefresh({
        reason: 'wishlist_changed',
        scope: 'user',
        courseId,
        userId: currentUser.id,
      });
    }

    return { removed: result.count > 0, courseId };
  }

  /**
   * Lists wishlisted published courses for the current user.
   */
  async findMyWishlist(query: PaginationQueryDto, currentUser: AuthenticatedUser) {
    const where: Prisma.WishlistWhereInput = {
      userId: currentUser.id,
      course: { status: CourseStatus.PUBLISHED },
    };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.wishlist.findMany({
        where,
        include: {
          course: {
            include: {
              instructor: { select: { id: true, name: true, avatarUrl: true } },
              courseSkills: {
                select: {
                  weight: true,
                  targetLevel: true,
                  skill: { select: { id: true, name: true, slug: true, category: true } },
                },
              },
              _count: { select: { lessons: true } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.wishlist.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }
}
