import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CourseStatus, Prisma, SearchOutboxAction, SearchOutboxStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { MeiliSearch, Task } from 'meilisearch';
import { buildPaginatedResponse } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { QUEUE_NAMES, SEARCH_JOB_NAMES } from '../queue/queue.constants';
import { SearchCoursesQueryDto, SearchSortOption } from './dto/search-courses.dto';
import {
  CourseSearchDocument,
  CourseSearchResponse,
  CourseSearchResultItem,
  OutboxJobPayload,
  RecoveryResult,
  ReindexResult,
} from './search.types';

export const COURSE_SEARCH_INDEX_SETTINGS = {
  searchableAttributes: [
    'title',
    'subtitle',
    'description',
    'category',
    'tags',
    'skillNames',
    'instructorName',
  ],
  filterableAttributes: ['status', 'category', 'level', 'skillSlugs', 'tags', 'averageRating'],
  sortableAttributes: [
    'averageRating',
    'ratingsCount',
    'publishedAtTimestamp',
    'createdAtTimestamp',
    'enrollmentsCount',
  ],
};

const SEARCH_COURSE_SELECT = {
  id: true,
  title: true,
  subtitle: true,
  slug: true,
  description: true,
  category: true,
  level: true,
  language: true,
  thumbnailUrl: true,
  estimatedMinutes: true,
  status: true,
  tags: true,
  averageRating: true,
  ratingsCount: true,
  enrollmentsCount: true,
  publishedAt: true,
  createdAt: true,
  instructor: {
    select: {
      id: true,
      name: true,
    },
  },
  courseSkills: {
    select: {
      skill: {
        select: {
          name: true,
          slug: true,
        },
      },
    },
  },
  _count: {
    select: {
      lessons: true,
    },
  },
} satisfies Prisma.CourseSelect;

@Injectable()
export class SearchService implements OnModuleInit {
  private readonly logger = new Logger(SearchService.name);
  private readonly client: MeiliSearch;
  private readonly indexName: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_NAMES.SEARCH_INDEX)
    private readonly searchQueue: Queue<OutboxJobPayload | Record<string, never>>,
  ) {
    const host = this.configService.get<string>('MEILI_HOST', 'http://localhost:7700');
    const apiKey = this.configService.get<string>('MEILI_MASTER_KEY');
    this.indexName = this.configService.get<string>('MEILI_INDEX_COURSES', 'courses');
    this.client = new MeiliSearch({ host, apiKey });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureIndexSettings();
      const stats = await this.client.index(this.indexName).getStats();
      if (stats.numberOfDocuments === 0) {
        const publishedCount = await this.prisma.course.count({
          where: { status: CourseStatus.PUBLISHED },
        });
        if (publishedCount > 0) {
          const result = await this.reindexAll();
          this.logger.log(
            `Initial Meilisearch backfill indexed ${result.indexedCount} published courses`,
          );
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(`Meilisearch startup initialization deferred: ${msg}`);
    }
  }

  /**
   * Ensures the Meilisearch courses index exists with explicit searchable, filterable, and sortable attributes.
   */
  async ensureIndexSettings(): Promise<void> {
    const index = this.client.index<CourseSearchDocument>(this.indexName);
    try {
      await index.getRawInfo();
    } catch {
      const createTask = await this.client.createIndex(this.indexName, { primaryKey: 'id' });
      await this.assertTaskSucceeded(await this.client.waitForTask(createTask.taskUid));
    }
    const settingsTask = await index.updateSettings(COURSE_SEARCH_INDEX_SETTINGS);
    await this.assertTaskSucceeded(await index.waitForTask(settingsTask.taskUid));
  }

  /**
   * Persists a search indexing event inside the same PostgreSQL transaction as the data change.
   */
  async recordOutboxEvent(
    tx: Prisma.TransactionClient,
    courseId: string,
    action: SearchOutboxAction,
  ) {
    return tx.searchOutboxEvent.create({
      data: {
        courseId,
        action,
        status: SearchOutboxStatus.PENDING,
      },
    });
  }

  /**
   * Enqueues a deduplicated BullMQ job for an outbox event after the DB transaction commits.
   */
  async enqueueOutboxEvent(outboxEventId: string): Promise<void> {
    try {
      await this.searchQueue.add(
        SEARCH_JOB_NAMES.PROCESS_OUTBOX,
        { outboxEventId },
        { jobId: `outbox-${outboxEventId}` },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown queue error';
      this.logger.error(
        `Failed to enqueue outbox event ${outboxEventId} (remains PENDING in PostgreSQL): ${msg}`,
      );
    }
  }

  /**
   * Enqueues an asynchronous full reindex job on the BullMQ search-index queue.
   */
  async enqueueFullReindex(): Promise<{ enqueued: true; jobId: string }> {
    const jobId = `full-reindex-${Date.now()}`;
    await this.searchQueue.add(SEARCH_JOB_NAMES.FULL_REINDEX, {}, { jobId });
    return { enqueued: true, jobId };
  }

  /**
   * Processes a single SearchOutboxEvent idempotently against authoritative PostgreSQL data.
   */
  async processOutboxEvent(
    outboxEventId: string,
  ): Promise<{ skipped: boolean; action: SearchOutboxAction }> {
    const event = await this.prisma.searchOutboxEvent.findUnique({
      where: { id: outboxEventId },
    });

    if (!event) {
      this.logger.warn(`Outbox event ${outboxEventId} not found; skipping`);
      return { skipped: true, action: SearchOutboxAction.UPSERT };
    }

    if (event.status === SearchOutboxStatus.PROCESSED) {
      return { skipped: true, action: event.action };
    }

    await this.prisma.searchOutboxEvent.update({
      where: { id: outboxEventId },
      data: {
        status: SearchOutboxStatus.PROCESSING,
        attempts: { increment: 1 },
      },
    });

    try {
      if (event.action === SearchOutboxAction.DELETE) {
        await this.deleteCourseDocument(event.courseId);
      } else {
        await this.syncCourseById(event.courseId);
      }

      await this.prisma.searchOutboxEvent.update({
        where: { id: outboxEventId },
        data: {
          status: SearchOutboxStatus.PROCESSED,
          processedAt: new Date(),
          lastError: null,
        },
      });

      return { skipped: false, action: event.action };
    } catch (error) {
      const sanitizedError = error instanceof Error ? error.message.slice(0, 500) : 'Sync failed';
      await this.prisma.searchOutboxEvent.update({
        where: { id: outboxEventId },
        data: {
          status: SearchOutboxStatus.FAILED,
          lastError: sanitizedError,
        },
      });
      throw error;
    }
  }

  /**
   * Synchronizes a single course from PostgreSQL into Meilisearch (upserts PUBLISHED, deletes non-PUBLISHED).
   */
  async syncCourseById(courseId: string): Promise<'indexed' | 'deleted'> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: SEARCH_COURSE_SELECT,
    });

    if (!course || course.status !== CourseStatus.PUBLISHED) {
      await this.deleteCourseDocument(courseId);
      return 'deleted';
    }

    const doc = this.toSearchDocument(course);
    const index = this.client.index<CourseSearchDocument>(this.indexName);
    const task = await index.addDocuments([doc]);
    await this.assertTaskSucceeded(await index.waitForTask(task.taskUid));
    return 'indexed';
  }

  /**
   * Removes a course document from Meilisearch safely.
   */
  async deleteCourseDocument(courseId: string): Promise<void> {
    const index = this.client.index<CourseSearchDocument>(this.indexName);
    const task = await index.deleteDocument(courseId);
    await this.assertTaskSucceeded(await index.waitForTask(task.taskUid));
  }

  /**
   * Performs a full backfill of all PUBLISHED courses from PostgreSQL and removes non-published docs.
   */
  async reindexAll(): Promise<ReindexResult> {
    const startedAt = Date.now();
    await this.ensureIndexSettings();

    const [publishedCourses, nonPublishedCourses] = await Promise.all([
      this.prisma.course.findMany({
        where: { status: CourseStatus.PUBLISHED },
        select: SEARCH_COURSE_SELECT,
      }),
      this.prisma.course.findMany({
        where: { status: { not: CourseStatus.PUBLISHED } },
        select: { id: true },
      }),
    ]);

    const index = this.client.index<CourseSearchDocument>(this.indexName);
    const docs = publishedCourses.map((course) => this.toSearchDocument(course));

    if (docs.length > 0) {
      const addTask = await index.addDocuments(docs);
      await this.assertTaskSucceeded(await index.waitForTask(addTask.taskUid));
    }

    const nonPublishedIds = nonPublishedCourses.map((c) => c.id);
    if (nonPublishedIds.length > 0) {
      const delTask = await index.deleteDocuments(nonPublishedIds);
      await this.assertTaskSucceeded(await index.waitForTask(delTask.taskUid));
    }

    await this.prisma.searchOutboxEvent.updateMany({
      where: {
        status: { in: [SearchOutboxStatus.PENDING, SearchOutboxStatus.FAILED] },
      },
      data: {
        status: SearchOutboxStatus.PROCESSED,
        processedAt: new Date(),
        lastError: null,
      },
    });

    return {
      indexedCount: docs.length,
      deletedNonPublishedCount: nonPublishedIds.length,
      durationMs: Date.now() - startedAt,
    };
  }

  /**
   * Recovers pending or previously failed outbox events synchronously or via queue.
   */
  async recoverPendingOutboxEvents(): Promise<RecoveryResult> {
    const staleThreshold = new Date(Date.now() - 2 * 60 * 1000);
    const pendingEvents = await this.prisma.searchOutboxEvent.findMany({
      where: {
        OR: [
          { status: { in: [SearchOutboxStatus.PENDING, SearchOutboxStatus.FAILED] } },
          { status: SearchOutboxStatus.PROCESSING, updatedAt: { lt: staleThreshold } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });

    let recoveredCount = 0;
    let failedCount = 0;

    for (const event of pendingEvents) {
      try {
        await this.processOutboxEvent(event.id);
        recoveredCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    return { recoveredCount, failedCount };
  }

  /**
   * Queries Meilisearch for PUBLISHED courses using filters, sorting, facets, and pagination.
   */
  async searchCourses(query: SearchCoursesQueryDto): Promise<CourseSearchResponse> {
    const filters: string[] = [`status = "${CourseStatus.PUBLISHED}"`];

    if (query.category?.trim()) {
      filters.push(`category = "${this.escapeFilterValue(query.category.trim())}"`);
    }

    if (query.level) {
      filters.push(`level = "${query.level}"`);
    }

    const combinedSkills = new Set<string>(query.skills ?? []);
    if (query.skill?.trim()) {
      combinedSkills.add(query.skill.trim().toLowerCase());
    }
    if (combinedSkills.size > 0) {
      const list = Array.from(combinedSkills)
        .map((s) => `"${this.escapeFilterValue(s)}"`)
        .join(', ');
      filters.push(`skillSlugs IN [${list}]`);
    }

    if (query.tags && query.tags.length > 0) {
      const tagList = query.tags.map((t) => `"${this.escapeFilterValue(t)}"`).join(', ');
      filters.push(`tags IN [${tagList}]`);
    }

    if (query.minRating !== undefined) {
      filters.push(`averageRating >= ${query.minRating}`);
    }

    const keyword = query.q?.trim() ?? '';
    const effectiveSort =
      query.sort ?? (keyword ? SearchSortOption.RELEVANCE : SearchSortOption.NEWEST);

    const sort: string[] | undefined =
      effectiveSort === SearchSortOption.RATING
        ? ['averageRating:desc', 'ratingsCount:desc', 'publishedAtTimestamp:desc']
        : effectiveSort === SearchSortOption.NEWEST
          ? ['publishedAtTimestamp:desc', 'createdAtTimestamp:desc']
          : undefined;

    try {
      const result = await this.client.index<CourseSearchDocument>(this.indexName).search(keyword, {
        filter: filters.join(' AND '),
        sort,
        facets: ['category', 'level', 'skillSlugs'],
        page: query.page,
        hitsPerPage: query.limit,
      });

      const items: CourseSearchResultItem[] = result.hits.map((hit) => ({
        id: hit.id,
        title: hit.title,
        subtitle: hit.subtitle,
        slug: hit.slug,
        description: hit.description,
        category: hit.category,
        level: hit.level,
        language: hit.language,
        thumbnailUrl: hit.thumbnailUrl,
        estimatedMinutes: hit.estimatedMinutes,
        status: hit.status,
        tags: hit.tags,
        skillSlugs: hit.skillSlugs,
        skillNames: hit.skillNames,
        instructor: {
          id: hit.instructorId,
          name: hit.instructorName,
        },
        averageRating: hit.averageRating,
        ratingsCount: hit.ratingsCount,
        enrollmentsCount: hit.enrollmentsCount,
        lessonsCount: hit.lessonsCount,
      }));

      const total = result.totalHits ?? items.length;
      const paginated = buildPaginatedResponse(items, total, query.page, query.limit);

      return {
        ...paginated,
        facets: (result.facetDistribution as Record<string, Record<string, number>>) ?? {},
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown Meilisearch error';
      this.logger.error(`Meilisearch query failed: ${msg}`);
      throw new ServiceUnavailableException({
        message: 'Course search service is temporarily unavailable',
        code: 'SEARCH_UNAVAILABLE',
      });
    }
  }

  /**
   * Returns outbox event counts and BullMQ queue counts for operational inspection.
   */
  async getOutboxAndQueueStats() {
    const [groupedOutbox, jobCounts, failedJobs] = await Promise.all([
      this.prisma.searchOutboxEvent.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.searchQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      this.searchQueue.getFailed(0, 10),
    ]);

    const outbox: Record<string, number> = {
      PENDING: 0,
      PROCESSING: 0,
      PROCESSED: 0,
      FAILED: 0,
    };
    for (const row of groupedOutbox) {
      outbox[row.status] = row._count._all;
    }

    return {
      outbox,
      queue: jobCounts,
      recentFailedJobs: failedJobs.map((j) => ({
        id: j.id,
        name: j.name,
        attemptsMade: j.attemptsMade,
        failedReason: j.failedReason,
      })),
    };
  }

  /**
   * Probes Meilisearch health endpoint.
   */
  async isHealthy(): Promise<boolean> {
    try {
      const health = await this.client.health();
      return health.status === 'available';
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown Meilisearch error';
      this.logger.warn(`Meilisearch health check failed: ${msg}`);
      return false;
    }
  }

  private toSearchDocument(
    course: Prisma.CourseGetPayload<{ select: typeof SEARCH_COURSE_SELECT }>,
  ): CourseSearchDocument {
    return {
      id: course.id,
      title: course.title,
      subtitle: course.subtitle,
      slug: course.slug,
      description: course.description,
      category: course.category,
      level: course.level,
      language: course.language,
      thumbnailUrl: course.thumbnailUrl,
      estimatedMinutes: course.estimatedMinutes,
      status: course.status,
      tags: course.tags,
      skillSlugs: course.courseSkills.map((cs) => cs.skill.slug),
      skillNames: course.courseSkills.map((cs) => cs.skill.name),
      instructorId: course.instructor.id,
      instructorName: course.instructor.name,
      averageRating: course.averageRating,
      ratingsCount: course.ratingsCount,
      enrollmentsCount: course.enrollmentsCount,
      lessonsCount: course._count.lessons,
      publishedAtTimestamp: course.publishedAt ? course.publishedAt.getTime() : 0,
      createdAtTimestamp: course.createdAt.getTime(),
    };
  }

  private escapeFilterValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  private assertTaskSucceeded(task: Task): Promise<void> {
    if (task.status === 'failed') {
      throw new Error(task.error?.message ?? 'Meilisearch indexing task failed');
    }
    return Promise.resolve();
  }
}
