import * as crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CourseStatus,
  InteractionEventType,
  Prisma,
  Role,
  SearchOutboxAction,
} from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { buildPaginatedResponse, PaginatedResponse } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { SearchSortOption } from '../search/dto/search-courses.dto';
import { SearchService } from '../search/search.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { CourseSortOption, ManageCoursesQueryDto, QueryCoursesDto } from './dto/query-courses.dto';
import { UpdateCourseDto } from './dto/update-course.dto';

const COURSE_LIST_INCLUDE = {
  instructor: {
    select: {
      id: true,
      name: true,
      avatarUrl: true,
    },
  },
  courseSkills: {
    select: {
      weight: true,
      targetLevel: true,
      skill: {
        select: {
          id: true,
          name: true,
          slug: true,
          category: true,
        },
      },
    },
  },
  _count: {
    select: {
      lessons: true,
    },
  },
} satisfies Prisma.CourseInclude;

export type CourseSummary = Prisma.CourseGetPayload<{
  include: typeof COURSE_LIST_INCLUDE;
}>;

@Injectable()
export class CoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
    private readonly recoRefresh: RecoRefreshService,
  ) {}

  /**
   * Creates a new DRAFT course owned by the authenticated instructor (or target instructor for ADMIN).
   */
  async create(dto: CreateCourseDto, currentUser: AuthenticatedUser): Promise<CourseSummary> {
    let targetInstructorId = currentUser.id;
    if (dto.instructorId && dto.instructorId !== currentUser.id) {
      if (currentUser.role !== Role.ADMIN) {
        throw new ForbiddenException({
          message: 'Only administrators can assign courses to another instructor',
          code: 'FORBIDDEN',
        });
      }
      const targetInstructor = await this.prisma.user.findUnique({
        where: { id: dto.instructorId },
        select: { id: true, role: true, isActive: true },
      });
      if (
        !targetInstructor ||
        !targetInstructor.isActive ||
        (targetInstructor.role !== Role.INSTRUCTOR && targetInstructor.role !== Role.ADMIN)
      ) {
        throw new BadRequestException({
          message: 'Target instructorId must belong to an active INSTRUCTOR or ADMIN user',
          code: 'INVALID_INSTRUCTOR',
        });
      }
      targetInstructorId = targetInstructor.id;
    }

    const slug = await this.resolveUniqueSlug(dto.slug, dto.title);
    const skillRecords = await this.resolveSkills(dto.skillSlugs);
    const tags = this.normalizeTags(dto.tags);

    return this.prisma.course.create({
      data: {
        instructorId: targetInstructorId,
        title: dto.title.trim(),
        subtitle: dto.subtitle?.trim() ?? null,
        slug,
        description: dto.description.trim(),
        category: dto.category.trim(),
        level: dto.level,
        language: dto.language.trim(),
        thumbnailUrl: dto.thumbnailUrl?.trim() ?? null,
        estimatedMinutes: dto.estimatedMinutes,
        tags,
        status: CourseStatus.DRAFT,
        courseSkills: skillRecords.length
          ? {
              create: skillRecords.map((skill) => ({
                skillId: skill.id,
                targetLevel: dto.level,
                weight: 1.0,
              })),
            }
          : undefined,
      },
      include: COURSE_LIST_INCLUDE,
    });
  }

  /**
   * Queries published courses via Meilisearch discovery and hydrates authoritative CourseSummary rows from PostgreSQL.
   */
  async findAllPublished(query: QueryCoursesDto): Promise<PaginatedResponse<CourseSummary>> {
    const searchSort =
      query.sort === CourseSortOption.RATING ? SearchSortOption.RATING : SearchSortOption.NEWEST;

    const searchResult = await this.searchService.searchCourses({
      q: query.q,
      category: query.category,
      level: query.level,
      skill: query.skill,
      tags: query.tags,
      minRating: query.minRating,
      sort: searchSort,
      page: query.page,
      limit: query.limit,
    });

    const hitIds = searchResult.data.map((hit) => hit.id);
    if (hitIds.length === 0) {
      return buildPaginatedResponse([], searchResult.meta.total, query.page, query.limit);
    }

    const rows = await this.prisma.course.findMany({
      where: {
        id: { in: hitIds },
        status: CourseStatus.PUBLISHED,
      },
      include: COURSE_LIST_INCLUDE,
    });

    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = hitIds
      .map((id) => byId.get(id))
      .filter((row): row is CourseSummary => row !== undefined);

    return buildPaginatedResponse(ordered, searchResult.meta.total, query.page, query.limit);
  }

  /**
   * Lists courses for management: INSTRUCTOR sees own courses; ADMIN sees all courses.
   */
  async findManaged(
    query: ManageCoursesQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<PaginatedResponse<CourseSummary>> {
    const where: Prisma.CourseWhereInput = {};

    if (currentUser.role !== Role.ADMIN) {
      where.instructorId = currentUser.id;
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.q?.trim()) {
      const keyword = query.q.trim();
      where.OR = [
        { title: { contains: keyword, mode: 'insensitive' } },
        { subtitle: { contains: keyword, mode: 'insensitive' } },
        { category: { contains: keyword, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.course.findMany({
        where,
        include: COURSE_LIST_INCLUDE,
        orderBy: [{ updatedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.course.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }

  /**
   * Retrieves course details, enforcing visibility rules for DRAFT/ARCHIVED courses
   * and masking non-preview lesson content for non-enrolled callers.
   */
  async findOne(id: string, currentUser?: AuthenticatedUser) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: {
        ...COURSE_LIST_INCLUDE,
        lessons: {
          orderBy: { orderIndex: 'asc' },
          select: {
            id: true,
            title: true,
            contentType: true,
            videoUrl: true,
            textContent: true,
            durationSeconds: true,
            orderIndex: true,
            isPreview: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!course) {
      throw new NotFoundException({
        message: 'Course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    const isOwnerOrAdmin =
      currentUser !== undefined &&
      (currentUser.role === Role.ADMIN || course.instructorId === currentUser.id);

    if (course.status !== CourseStatus.PUBLISHED && !isOwnerOrAdmin) {
      throw new NotFoundException({
        message: 'Course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    let hasFullLessonAccess = isOwnerOrAdmin;
    if (!hasFullLessonAccess && currentUser) {
      const enrollment = await this.prisma.enrollment.findFirst({
        where: {
          userId: currentUser.id,
          courseId: course.id,
          status: { in: ['ACTIVE', 'COMPLETED'] },
        },
        select: { id: true },
      });
      hasFullLessonAccess = Boolean(enrollment);
    }

    if (course.status === CourseStatus.PUBLISHED) {
      await this.prisma.$transaction([
        this.prisma.course.update({
          where: { id: course.id },
          data: { viewsCount: { increment: 1 } },
        }),
        this.prisma.interaction.create({
          data: {
            userId: currentUser?.id ?? null,
            courseId: course.id,
            eventType: InteractionEventType.COURSE_VIEW,
            source: 'course_detail',
          },
        }),
      ]);
    }

    const lessons = course.lessons.map((lesson) => {
      if (hasFullLessonAccess || lesson.isPreview) {
        return lesson;
      }
      return {
        ...lesson,
        videoUrl: null,
        textContent: null,
      };
    });

    return {
      ...course,
      lessons,
    };
  }

  /**
   * Updates course metadata and optional skill mappings after verifying ownership.
   */
  async update(
    id: string,
    dto: UpdateCourseDto,
    currentUser: AuthenticatedUser,
  ): Promise<CourseSummary> {
    const existing = await this.findCourseAndAssertOwnership(id, currentUser);

    let nextSlug: string | undefined;
    if (dto.slug && dto.slug !== existing.slug) {
      const collision = await this.prisma.course.findUnique({
        where: { slug: dto.slug },
        select: { id: true },
      });
      if (collision) {
        throw new ConflictException({
          message: `Course slug '${dto.slug}' is already in use`,
          code: 'COURSE_SLUG_EXISTS',
        });
      }
      nextSlug = dto.slug;
    }

    const skillRecords =
      dto.skillSlugs !== undefined ? await this.resolveSkills(dto.skillSlugs) : undefined;
    const nextLevel = dto.level ?? existing.level;

    const { updatedCourse, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      if (skillRecords !== undefined) {
        await tx.courseSkill.deleteMany({ where: { courseId: id } });
      }

      const updated = await tx.course.update({
        where: { id },
        data: {
          title: dto.title !== undefined ? dto.title.trim() : undefined,
          subtitle: dto.subtitle !== undefined ? (dto.subtitle?.trim() ?? null) : undefined,
          slug: nextSlug,
          description: dto.description !== undefined ? dto.description.trim() : undefined,
          category: dto.category !== undefined ? dto.category.trim() : undefined,
          level: dto.level,
          language: dto.language !== undefined ? dto.language.trim() : undefined,
          thumbnailUrl:
            dto.thumbnailUrl !== undefined ? (dto.thumbnailUrl?.trim() ?? null) : undefined,
          estimatedMinutes: dto.estimatedMinutes,
          tags: dto.tags !== undefined ? this.normalizeTags(dto.tags) : undefined,
          courseSkills:
            skillRecords !== undefined && skillRecords.length > 0
              ? {
                  create: skillRecords.map((skill) => ({
                    skillId: skill.id,
                    targetLevel: nextLevel,
                    weight: 1.0,
                  })),
                }
              : undefined,
        },
        include: COURSE_LIST_INCLUDE,
      });

      let eventId: string | null = null;
      if (updated.status === CourseStatus.PUBLISHED) {
        const ev = await this.searchService.recordOutboxEvent(tx, id, SearchOutboxAction.UPSERT);
        eventId = ev.id;
      }

      return { updatedCourse: updated, outboxEventId: eventId };
    });

    if (outboxEventId) {
      await this.searchService.enqueueOutboxEvent(outboxEventId);
      await this.recoRefresh.enqueueRefresh({
        reason: 'course_updated',
        scope: 'catalog',
        courseId: id,
      });
    }

    return updatedCourse;
  }

  /**
   * Validates publication completeness rules and transitions course status to PUBLISHED.
   */
  async publish(id: string, currentUser: AuthenticatedUser): Promise<CourseSummary> {
    await this.findCourseAndAssertOwnership(id, currentUser);

    const course = await this.prisma.course.findUnique({
      where: { id },
      include: {
        instructor: { select: { id: true, isActive: true } },
        _count: { select: { lessons: true } },
      },
    });

    if (!course) {
      throw new NotFoundException({ message: 'Course not found', code: 'COURSE_NOT_FOUND' });
    }

    const issues: string[] = [];
    if (!course.title || course.title.trim().length < 5) {
      issues.push('Course title must be at least 5 characters');
    }
    if (!course.description || course.description.trim().length < 20) {
      issues.push('Course description must be at least 20 characters');
    }
    if (!course.thumbnailUrl || course.thumbnailUrl.trim().length === 0) {
      issues.push('A valid thumbnailUrl is required before publishing');
    }
    if (!course.category || course.category.trim().length < 2) {
      issues.push('A valid category is required');
    }
    if (!course.instructor.isActive) {
      issues.push('Course instructor account must be active');
    }
    if (course._count.lessons < 1) {
      issues.push('At least one lesson is required before publishing');
    }

    if (issues.length > 0) {
      throw new BadRequestException({
        message: issues,
        code: 'COURSE_PUBLISH_VALIDATION_FAILED',
      });
    }

    const { publishedCourse, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      const published = await tx.course.update({
        where: { id },
        data: {
          status: CourseStatus.PUBLISHED,
          publishedAt: course.publishedAt ?? new Date(),
        },
        include: COURSE_LIST_INCLUDE,
      });
      const ev = await this.searchService.recordOutboxEvent(tx, id, SearchOutboxAction.UPSERT);
      return { publishedCourse: published, outboxEventId: ev.id };
    });

    await this.searchService.enqueueOutboxEvent(outboxEventId);
    await this.recoRefresh.enqueueRefresh({
      reason: 'course_published',
      scope: 'catalog',
      courseId: id,
    });
    return publishedCourse;
  }

  /**
   * Transitions a course to ARCHIVED status.
   */
  async archive(id: string, currentUser: AuthenticatedUser): Promise<CourseSummary> {
    await this.findCourseAndAssertOwnership(id, currentUser);

    const { archivedCourse, outboxEventId } = await this.prisma.$transaction(async (tx) => {
      const archived = await tx.course.update({
        where: { id },
        data: { status: CourseStatus.ARCHIVED },
        include: COURSE_LIST_INCLUDE,
      });
      const ev = await this.searchService.recordOutboxEvent(tx, id, SearchOutboxAction.DELETE);
      return { archivedCourse: archived, outboxEventId: ev.id };
    });

    await this.searchService.enqueueOutboxEvent(outboxEventId);
    await this.recoRefresh.enqueueRefresh({
      reason: 'course_archived',
      scope: 'catalog',
      courseId: id,
    });
    return archivedCourse;
  }

  /**
   * Safely deletes an unused DRAFT course or archives courses with historical records (ADR-003).
   */
  async remove(
    id: string,
    currentUser: AuthenticatedUser,
  ): Promise<{ deleted: boolean; archived: boolean; id: string }> {
    const course = await this.findCourseAndAssertOwnership(id, currentUser);

    const [enrollmentsCount, certificatesCount, quizzesCount] = await Promise.all([
      this.prisma.enrollment.count({ where: { courseId: id } }),
      this.prisma.certificate.count({ where: { courseId: id } }),
      this.prisma.quiz.count({ where: { courseId: id } }),
    ]);

    const hasHistoricalRecords = enrollmentsCount > 0 || certificatesCount > 0 || quizzesCount > 0;

    if (hasHistoricalRecords || course.status !== CourseStatus.DRAFT) {
      const outboxEventId = await this.prisma.$transaction(async (tx) => {
        await tx.course.update({
          where: { id },
          data: { status: CourseStatus.ARCHIVED },
        });
        const ev = await this.searchService.recordOutboxEvent(tx, id, SearchOutboxAction.DELETE);
        return ev.id;
      });
      await this.searchService.enqueueOutboxEvent(outboxEventId);
      await this.recoRefresh.enqueueRefresh({
        reason: 'course_archived',
        scope: 'catalog',
        courseId: id,
      });
      return { deleted: false, archived: true, id };
    }

    const outboxEventId = await this.prisma.$transaction(async (tx) => {
      await tx.course.delete({ where: { id } });
      const ev = await this.searchService.recordOutboxEvent(tx, id, SearchOutboxAction.DELETE);
      return ev.id;
    });
    await this.searchService.enqueueOutboxEvent(outboxEventId);
    await this.recoRefresh.enqueueRefresh({
      reason: 'course_deleted',
      scope: 'catalog',
      courseId: id,
    });
    return { deleted: true, archived: false, id };
  }

  /**
   * Verifies that a course exists and the current user is the owning instructor or an ADMIN.
   */
  async findCourseAndAssertOwnership(courseId: string, currentUser: AuthenticatedUser) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        instructorId: true,
        slug: true,
        level: true,
        status: true,
      },
    });

    if (!course) {
      throw new NotFoundException({
        message: 'Course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    if (currentUser.role !== Role.ADMIN && course.instructorId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to modify this course',
        code: 'COURSE_OWNERSHIP_REQUIRED',
      });
    }

    return course;
  }

  private async resolveUniqueSlug(
    explicitSlug: string | undefined,
    title: string,
  ): Promise<string> {
    if (explicitSlug) {
      const exists = await this.prisma.course.findUnique({
        where: { slug: explicitSlug },
        select: { id: true },
      });
      if (exists) {
        throw new ConflictException({
          message: `Course slug '${explicitSlug}' is already in use`,
          code: 'COURSE_SLUG_EXISTS',
        });
      }
      return explicitSlug;
    }

    const baseSlug = title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);

    const candidate = baseSlug || 'course';
    const collision = await this.prisma.course.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });

    if (!collision) {
      return candidate;
    }

    return `${candidate}-${crypto.randomUUID().slice(0, 6)}`;
  }

  private async resolveSkills(skillSlugs?: string[]): Promise<Array<{ id: string; slug: string }>> {
    if (!skillSlugs || skillSlugs.length === 0) {
      return [];
    }

    const normalized = Array.from(
      new Set(skillSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    );

    if (normalized.length === 0) {
      return [];
    }

    const skills = await this.prisma.skill.findMany({
      where: {
        OR: [{ slug: { in: normalized } }, { name: { in: normalized, mode: 'insensitive' } }],
      },
      select: { id: true, slug: true, name: true },
    });

    const matched = new Set<string>();
    for (const skill of skills) {
      matched.add(skill.slug.toLowerCase());
      matched.add(skill.name.toLowerCase());
    }

    const missing = normalized.filter((item) => !matched.has(item));
    if (missing.length > 0) {
      throw new BadRequestException({
        message: `Unknown skill(s): ${missing.join(', ')}`,
        code: 'INVALID_SKILLS',
      });
    }

    return skills.map((s) => ({ id: s.id, slug: s.slug }));
  }

  private normalizeTags(tags?: string[]): string[] {
    if (!tags || tags.length === 0) {
      return [];
    }
    return Array.from(new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)));
  }
}
