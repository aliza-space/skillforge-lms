import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CourseStatus, EnrollmentStatus, InteractionEventType, Role } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { CoursesService } from '../courses/courses.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthService } from '../queue/redis-health.service';
import { AdminOverviewQueryDto, AnalyticsDateRangeQueryDto } from './dto/analytics-query.dto';

const MAX_DATE_RANGE_DAYS = 365;

interface DateWindow {
  from: Date | null;
  to: Date | null;
  rangeKey: string;
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Provides bounded, timezone-consistent (UTC) database aggregations for learners,
 * course-owning instructors, and administrators.
 */
@Injectable()
export class AnalyticsService {
  private readonly cacheTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly coursesService: CoursesService,
    private readonly redisCache: RedisHealthService,
    configService: ConfigService,
  ) {
    this.cacheTtlSeconds = configService.get<number>('ANALYTICS_CACHE_TTL_SECONDS', 60);
  }

  /**
   * Computes learner-scoped metrics strictly for the authenticated user.
   */
  async getLearnerAnalytics(currentUser: AuthenticatedUser, query: AnalyticsDateRangeQueryDto) {
    const window = this.resolveDateWindow(query.from, query.to);
    const cacheKey = `analytics:v1:learner:${currentUser.id}:${window.rangeKey}`;

    const cached = await this.redisCache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return cached;
    }

    const startedFilter = this.buildDateFilter(window);
    const attemptedFilter = this.buildDateFilter(window);
    const issuedFilter = this.buildDateFilter(window);

    const [enrollGroups, quizGroups, certificatesCount, userSkills] = await Promise.all([
      this.prisma.enrollment.groupBy({
        by: ['status'],
        where: {
          userId: currentUser.id,
          ...(startedFilter ? { startedAt: startedFilter } : {}),
        },
        _count: { _all: true },
        _avg: { progressPercent: true },
      }),
      this.prisma.quizAttempt.groupBy({
        by: ['passed'],
        where: {
          userId: currentUser.id,
          ...(attemptedFilter ? { attemptedAt: attemptedFilter } : {}),
        },
        _count: { _all: true },
        _avg: { scorePercent: true },
      }),
      this.prisma.certificate.count({
        where: {
          userId: currentUser.id,
          ...(issuedFilter ? { issuedAt: issuedFilter } : {}),
        },
      }),
      this.prisma.userSkill.findMany({
        where: { userId: currentUser.id },
        select: {
          proficiencyLevel: true,
          source: true,
          updatedAt: true,
          skill: {
            select: {
              id: true,
              name: true,
              slug: true,
              category: true,
            },
          },
        },
        orderBy: { skill: { name: 'asc' } },
        take: 100,
      }),
    ]);

    let activeCount = 0;
    let completedCount = 0;
    let droppedCount = 0;
    let weightedProgressSum = 0;
    let nonDroppedCount = 0;

    for (const row of enrollGroups) {
      const cnt = row._count._all;
      if (row.status === EnrollmentStatus.ACTIVE) {
        activeCount = cnt;
        weightedProgressSum += (row._avg.progressPercent ?? 0) * cnt;
        nonDroppedCount += cnt;
      } else if (row.status === EnrollmentStatus.COMPLETED) {
        completedCount = cnt;
        weightedProgressSum += (row._avg.progressPercent ?? 0) * cnt;
        nonDroppedCount += cnt;
      } else if (row.status === EnrollmentStatus.DROPPED) {
        droppedCount = cnt;
      }
    }

    let quizAttemptsCount = 0;
    let quizPassedCount = 0;
    let quizScoreSum = 0;
    for (const row of quizGroups) {
      const cnt = row._count._all;
      quizAttemptsCount += cnt;
      quizScoreSum += (row._avg.scorePercent ?? 0) * cnt;
      if (row.passed) {
        quizPassedCount = cnt;
      }
    }

    const totalEnrollments = activeCount + completedCount + droppedCount;
    const averageProgressPercent =
      nonDroppedCount > 0 ? roundTwo(weightedProgressSum / nonDroppedCount) : 0;
    const quizPassRate =
      quizAttemptsCount > 0 ? roundTwo((quizPassedCount / quizAttemptsCount) * 100) : 0;
    const averageQuizScore = quizAttemptsCount > 0 ? roundTwo(quizScoreSum / quizAttemptsCount) : 0;

    const payload = {
      period: {
        from: window.from?.toISOString() ?? null,
        to: window.to?.toISOString() ?? null,
      },
      enrollments: {
        total: totalEnrollments,
        active: activeCount,
        completed: completedCount,
        dropped: droppedCount,
      },
      enrolledCount: activeCount + completedCount,
      completedCount,
      averageProgressPercent,
      quizzes: {
        totalAttempts: quizAttemptsCount,
        passedAttempts: quizPassedCount,
        passRate: quizPassRate,
        averageScore: averageQuizScore,
      },
      certificatesCount,
      acquiredSkills: userSkills.map((us) => ({
        id: us.skill.id,
        name: us.skill.name,
        slug: us.skill.slug,
        category: us.skill.category,
        proficiencyLevel: us.proficiencyLevel,
        source: us.source,
        updatedAt: us.updatedAt.toISOString(),
      })),
    };

    await this.redisCache.setJson(cacheKey, payload, this.cacheTtlSeconds);
    return payload;
  }

  /**
   * Computes non-PII analytics for a single course, strictly verifying ownership or ADMIN role first.
   */
  async getCourseAnalytics(
    courseId: string,
    currentUser: AuthenticatedUser,
    query: AnalyticsDateRangeQueryDto,
  ) {
    // Enforce course existence & ownership BEFORE cache read to prevent authorization bypass.
    await this.coursesService.findCourseAndAssertOwnership(courseId, currentUser);

    const window = this.resolveDateWindow(query.from, query.to);
    const cacheKey = `analytics:v1:course:${courseId}:${window.rangeKey}`;

    const cached = await this.redisCache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return cached;
    }

    const dateFilter = this.buildDateFilter(window);
    const hasWindow = Boolean(dateFilter);

    const [
      courseMeta,
      interactionViewsCount,
      enrollGroups,
      activeProgressAgg,
      quizGroups,
      ratingGroups,
      wishlistCount,
    ] = await Promise.all([
      this.prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          viewsCount: true,
          enrollmentsCount: true,
          averageRating: true,
          ratingsCount: true,
        },
      }),
      this.prisma.interaction.count({
        where: {
          courseId,
          eventType: InteractionEventType.COURSE_VIEW,
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
      }),
      this.prisma.enrollment.groupBy({
        by: ['status'],
        where: {
          courseId,
          ...(dateFilter ? { startedAt: dateFilter } : {}),
        },
        _count: { _all: true },
      }),
      this.prisma.enrollment.aggregate({
        where: {
          courseId,
          status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
          ...(dateFilter ? { startedAt: dateFilter } : {}),
        },
        _avg: { progressPercent: true },
      }),
      this.prisma.quizAttempt.groupBy({
        by: ['passed'],
        where: {
          quiz: { courseId },
          ...(dateFilter ? { attemptedAt: dateFilter } : {}),
        },
        _count: { _all: true },
        _avg: { scorePercent: true },
      }),
      this.prisma.rating.groupBy({
        by: ['stars'],
        where: {
          courseId,
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        _count: { _all: true },
        _avg: { stars: true },
      }),
      this.prisma.wishlist.count({
        where: {
          courseId,
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
      }),
    ]);

    let activeEnrollments = 0;
    let completedEnrollments = 0;
    let droppedEnrollments = 0;
    for (const row of enrollGroups) {
      if (row.status === EnrollmentStatus.ACTIVE) activeEnrollments = row._count._all;
      if (row.status === EnrollmentStatus.COMPLETED) completedEnrollments = row._count._all;
      if (row.status === EnrollmentStatus.DROPPED) droppedEnrollments = row._count._all;
    }

    const windowedEnrollmentsTotal = activeEnrollments + completedEnrollments + droppedEnrollments;
    const viewsCount = hasWindow
      ? interactionViewsCount
      : Math.max(courseMeta.viewsCount, interactionViewsCount);

    const conversionRate =
      viewsCount > 0 ? Math.min(100, roundTwo((windowedEnrollmentsTotal / viewsCount) * 100)) : 0;
    const lessonCompletionRate = roundTwo(activeProgressAgg._avg.progressPercent ?? 0);

    let quizAttemptsCount = 0;
    let quizPassedCount = 0;
    let quizScoreSum = 0;
    for (const row of quizGroups) {
      const cnt = row._count._all;
      quizAttemptsCount += cnt;
      quizScoreSum += (row._avg.scorePercent ?? 0) * cnt;
      if (row.passed) {
        quizPassedCount = cnt;
      }
    }

    const ratingDistribution: Record<'1' | '2' | '3' | '4' | '5', number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };
    let ratingsTotal = 0;
    let ratingStarsSum = 0;
    for (const row of ratingGroups) {
      const cnt = row._count._all;
      ratingsTotal += cnt;
      ratingStarsSum += (row._avg.stars ?? row.stars) * cnt;
      const key = String(row.stars) as keyof typeof ratingDistribution;
      if (key in ratingDistribution) {
        ratingDistribution[key] = cnt;
      }
    }

    const payload = {
      period: {
        from: window.from?.toISOString() ?? null,
        to: window.to?.toISOString() ?? null,
      },
      course: {
        id: courseMeta.id,
        title: courseMeta.title,
        slug: courseMeta.slug,
        status: courseMeta.status,
      },
      viewsCount,
      interactionViewsCount,
      enrollmentsCount: windowedEnrollmentsTotal,
      activeEnrollmentsCount: activeEnrollments,
      completedEnrollmentsCount: completedEnrollments,
      droppedEnrollmentsCount: droppedEnrollments,
      conversionRate,
      lessonCompletionRate,
      quizAttemptsCount,
      quizPassedCount,
      quizPassRate:
        quizAttemptsCount > 0 ? roundTwo((quizPassedCount / quizAttemptsCount) * 100) : 0,
      averageQuizScore: quizAttemptsCount > 0 ? roundTwo(quizScoreSum / quizAttemptsCount) : 0,
      ratingsCount: hasWindow ? ratingsTotal : courseMeta.ratingsCount,
      averageRating: hasWindow
        ? ratingsTotal > 0
          ? roundTwo(ratingStarsSum / ratingsTotal)
          : 0
        : roundTwo(courseMeta.averageRating),
      ratingDistribution,
      wishlistCount,
    };

    await this.redisCache.setJson(cacheKey, payload, this.cacheTtlSeconds);
    return payload;
  }

  /**
   * Computes platform-wide KPIs for administrators using PostgreSQL aggregations only.
   */
  async getAdminOverview(query: AdminOverviewQueryDto) {
    const window = this.resolveDateWindow(query.from, query.to);
    const cacheKey = `analytics:v1:overview:${window.rangeKey}:p${query.page}:l${query.limit}`;

    const cached = await this.redisCache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return cached;
    }

    const dateFilter = this.buildDateFilter(window);
    const skip = (query.page - 1) * query.limit;

    const [
      userGroups,
      courseGroups,
      enrollGroups,
      globalProgressAgg,
      quizGroups,
      recoInteractionGroups,
      topCourses,
      publishedCoursesCount,
    ] = await Promise.all([
      this.prisma.user.groupBy({
        by: ['role'],
        where: dateFilter ? { createdAt: dateFilter } : undefined,
        _count: { _all: true },
      }),
      this.prisma.course.groupBy({
        by: ['status'],
        where: dateFilter ? { createdAt: dateFilter } : undefined,
        _count: { _all: true },
      }),
      this.prisma.enrollment.groupBy({
        by: ['status'],
        where: dateFilter ? { startedAt: dateFilter } : undefined,
        _count: { _all: true },
      }),
      this.prisma.enrollment.aggregate({
        where: {
          status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
          ...(dateFilter ? { startedAt: dateFilter } : {}),
        },
        _avg: { progressPercent: true },
      }),
      this.prisma.quizAttempt.groupBy({
        by: ['passed'],
        where: dateFilter ? { attemptedAt: dateFilter } : undefined,
        _count: { _all: true },
      }),
      this.prisma.interaction.groupBy({
        by: ['eventType'],
        where: {
          eventType: {
            in: [
              InteractionEventType.RECOMMENDATION_IMPRESSION,
              InteractionEventType.RECOMMENDATION_CLICK,
            ],
          },
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        _count: { _all: true },
      }),
      this.prisma.course.findMany({
        where: { status: CourseStatus.PUBLISHED },
        select: {
          id: true,
          title: true,
          slug: true,
          category: true,
          level: true,
          enrollmentsCount: true,
          viewsCount: true,
          averageRating: true,
          ratingsCount: true,
        },
        orderBy: [{ enrollmentsCount: 'desc' }, { viewsCount: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.course.count({ where: { status: CourseStatus.PUBLISHED } }),
    ]);

    const usersByRole: Record<Role, number> = {
      STUDENT: 0,
      INSTRUCTOR: 0,
      ADMIN: 0,
    };
    let usersTotal = 0;
    for (const row of userGroups) {
      usersByRole[row.role] = row._count._all;
      usersTotal += row._count._all;
    }

    const coursesByStatus: Record<CourseStatus, number> = {
      DRAFT: 0,
      PUBLISHED: 0,
      ARCHIVED: 0,
    };
    let coursesTotal = 0;
    for (const row of courseGroups) {
      coursesByStatus[row.status] = row._count._all;
      coursesTotal += row._count._all;
    }

    const enrollmentsByStatus: Record<EnrollmentStatus, number> = {
      ACTIVE: 0,
      COMPLETED: 0,
      DROPPED: 0,
    };
    let enrollmentsTotal = 0;
    for (const row of enrollGroups) {
      enrollmentsByStatus[row.status] = row._count._all;
      enrollmentsTotal += row._count._all;
    }

    let quizTotalAttempts = 0;
    let quizPassedAttempts = 0;
    for (const row of quizGroups) {
      quizTotalAttempts += row._count._all;
      if (row.passed) {
        quizPassedAttempts = row._count._all;
      }
    }

    let impressionsCount = 0;
    let clicksCount = 0;
    for (const row of recoInteractionGroups) {
      if (row.eventType === InteractionEventType.RECOMMENDATION_IMPRESSION) {
        impressionsCount = row._count._all;
      } else if (row.eventType === InteractionEventType.RECOMMENDATION_CLICK) {
        clicksCount = row._count._all;
      }
    }

    const totalPages = Math.max(1, Math.ceil(publishedCoursesCount / query.limit));

    const payload = {
      period: {
        from: window.from?.toISOString() ?? null,
        to: window.to?.toISOString() ?? null,
      },
      users: {
        total: usersTotal,
        byRole: usersByRole,
      },
      courses: {
        total: coursesTotal,
        byStatus: coursesByStatus,
      },
      enrollments: {
        total: enrollmentsTotal,
        byStatus: enrollmentsByStatus,
      },
      globalLessonCompletionRate: roundTwo(globalProgressAgg._avg.progressPercent ?? 0),
      quizzes: {
        totalAttempts: quizTotalAttempts,
        passedAttempts: quizPassedAttempts,
        globalPassRate:
          quizTotalAttempts > 0 ? roundTwo((quizPassedAttempts / quizTotalAttempts) * 100) : 0,
      },
      recommendations: {
        impressionsCount,
        clicksCount,
        ctrPercent: impressionsCount > 0 ? roundTwo((clicksCount / impressionsCount) * 100) : 0,
      },
      topCourses: {
        data: topCourses.map((c) => ({
          courseId: c.id,
          title: c.title,
          slug: c.slug,
          category: c.category,
          level: c.level,
          enrollmentsCount: c.enrollmentsCount,
          viewsCount: c.viewsCount,
          averageRating: roundTwo(c.averageRating),
          ratingsCount: c.ratingsCount,
        })),
        meta: {
          total: publishedCoursesCount,
          page: query.page,
          limit: query.limit,
          totalPages,
          hasNextPage: query.page < totalPages,
          hasPrevPage: query.page > 1,
        },
      },
    };

    await this.redisCache.setJson(cacheKey, payload, this.cacheTtlSeconds);
    return payload;
  }

  private resolveDateWindow(fromRaw?: string, toRaw?: string): DateWindow {
    const from = fromRaw ? new Date(fromRaw) : null;
    const to = toRaw ? new Date(toRaw) : null;

    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new BadRequestException({
        message: 'Invalid ISO-8601 date range parameter',
        code: 'INVALID_DATE_RANGE',
      });
    }

    if (from && to) {
      if (from.getTime() > to.getTime()) {
        throw new BadRequestException({
          message: "'from' date must be earlier than or equal to 'to' date",
          code: 'INVALID_DATE_RANGE',
        });
      }
      const spanDays = (to.getTime() - from.getTime()) / 86_400_000;
      if (spanDays > MAX_DATE_RANGE_DAYS) {
        throw new BadRequestException({
          message: `Date range cannot exceed ${MAX_DATE_RANGE_DAYS} days`,
          code: 'INVALID_DATE_RANGE',
        });
      }
    }

    return {
      from,
      to,
      rangeKey: `${from?.toISOString() ?? 'all'}_${to?.toISOString() ?? 'all'}`,
    };
  }

  private buildDateFilter(window: DateWindow): { gte?: Date; lte?: Date } | null {
    if (!window.from && !window.to) {
      return null;
    }
    return {
      ...(window.from ? { gte: window.from } : {}),
      ...(window.to ? { lte: window.to } : {}),
    };
  }
}
