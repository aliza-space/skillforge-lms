import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { CourseStatus, InteractionEventType, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { buildPaginatedResponse, PaginationQueryDto } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateInteractionDto } from './dto/create-interaction.dto';

const CLIENT_ALLOWED_EVENTS = new Set<InteractionEventType>([
  InteractionEventType.COURSE_VIEW,
  InteractionEventType.SEARCH,
  InteractionEventType.RECOMMENDATION_IMPRESSION,
  InteractionEventType.RECOMMENDATION_CLICK,
]);

const ANONYMOUS_ALLOWED_EVENTS = new Set<InteractionEventType>([
  InteractionEventType.COURSE_VIEW,
  InteractionEventType.SEARCH,
]);

const RECOMMENDATION_EVENTS = new Set<InteractionEventType>([
  InteractionEventType.RECOMMENDATION_IMPRESSION,
  InteractionEventType.RECOMMENDATION_CLICK,
]);

@Injectable()
export class InteractionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records a validated client telemetry interaction event, rejecting server-managed
   * lifecycle events and performing idempotent duplicate suppression when requested or repeated rapidly.
   */
  async record(dto: CreateInteractionDto, currentUser?: AuthenticatedUser) {
    if (!CLIENT_ALLOWED_EVENTS.has(dto.eventType)) {
      throw new ForbiddenException({
        message: 'Clients cannot record privileged or lifecycle interaction events directly',
        code: 'FORBIDDEN_INTERACTION_EVENT',
      });
    }

    if (!currentUser && !ANONYMOUS_ALLOWED_EVENTS.has(dto.eventType)) {
      throw new UnauthorizedException({
        message: 'Authentication required for this interaction event type',
        code: 'UNAUTHORIZED',
      });
    }

    if (dto.courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: dto.courseId },
        select: { id: true, status: true },
      });
      if (!course || course.status !== CourseStatus.PUBLISHED) {
        throw new NotFoundException({
          message: 'Published course not found',
          code: 'COURSE_NOT_FOUND',
        });
      }
    }

    const trimmedSource = dto.source?.trim() ?? null;
    const trimmedClientEventId = dto.clientEventId?.trim() || undefined;

    if (currentUser && trimmedClientEventId) {
      const duplicateByKey = await this.prisma.interaction.findFirst({
        where: {
          userId: currentUser.id,
          eventType: dto.eventType,
          metadata: {
            path: ['clientEventId'],
            equals: trimmedClientEventId,
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (duplicateByKey) {
        return { ...duplicateByKey, deduplicated: true };
      }
    }

    if (currentUser && RECOMMENDATION_EVENTS.has(dto.eventType) && dto.courseId) {
      const dedupeWindowStart = new Date(Date.now() - 10_000);
      const recentDuplicate = await this.prisma.interaction.findFirst({
        where: {
          userId: currentUser.id,
          courseId: dto.courseId,
          eventType: dto.eventType,
          source: trimmedSource,
          createdAt: { gte: dedupeWindowStart },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recentDuplicate) {
        return { ...recentDuplicate, deduplicated: true };
      }
    }

    const metadataPayload: Record<string, unknown> | undefined =
      dto.metadata || trimmedClientEventId
        ? {
            ...(dto.metadata ?? {}),
            ...(trimmedClientEventId ? { clientEventId: trimmedClientEventId } : {}),
          }
        : undefined;

    const created = await this.prisma.interaction.create({
      data: {
        userId: currentUser?.id ?? null,
        courseId: dto.courseId ?? null,
        eventType: dto.eventType,
        source: trimmedSource,
        metadata: metadataPayload ? (metadataPayload as Prisma.InputJsonValue) : undefined,
      },
    });

    return { ...created, deduplicated: false };
  }

  /**
   * Returns paginated interaction history for the authenticated user.
   */
  async findMine(query: PaginationQueryDto, currentUser: AuthenticatedUser) {
    const where: Prisma.InteractionWhereInput = { userId: currentUser.id };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.interaction.findMany({
        where,
        include: {
          course: {
            select: {
              id: true,
              title: true,
              slug: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.interaction.count({ where }),
    ]);

    return buildPaginatedResponse(items, total, query.page, query.limit);
  }
}
