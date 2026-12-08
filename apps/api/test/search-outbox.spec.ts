import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CourseLevel, CourseStatus, SearchOutboxAction, SearchOutboxStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { PrismaService } from '../src/prisma/prisma.service';
import { DEFAULT_BULLMQ_JOB_OPTIONS, SEARCH_JOB_NAMES } from '../src/queue/queue.constants';
import { SearchSortOption } from '../src/search/dto/search-courses.dto';
import { SearchIndexProcessor } from '../src/search/search-index.processor';
import { COURSE_SEARCH_INDEX_SETTINGS, SearchService } from '../src/search/search.service';
import { OutboxJobPayload } from '../src/search/search.types';

describe('SearchService & SearchIndexProcessor (Unit)', () => {
  const makeService = () => {
    const configService = {
      get: jest.fn((key: string, defaultVal?: unknown) => {
        const map: Record<string, unknown> = {
          MEILI_HOST: 'http://localhost:7700',
          MEILI_MASTER_KEY: 'test-key-never-exposed',
          MEILI_INDEX_COURSES: 'courses',
        };
        return map[key] ?? defaultVal;
      }),
    } as unknown as ConfigService;

    const prismaMock = {
      course: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      searchOutboxEvent: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        groupBy: jest.fn(),
      },
    };

    const queueMock = {
      add: jest.fn().mockResolvedValue({ id: 'job-1' }),
      getJobCounts: jest.fn().mockResolvedValue({ waiting: 0, active: 0, failed: 0 }),
      getFailed: jest.fn().mockResolvedValue([]),
    };

    const service = new SearchService(
      configService,
      prismaMock as unknown as PrismaService,
      queueMock as unknown as Queue<OutboxJobPayload | Record<string, never>>,
    );

    const mockIndex = {
      getRawInfo: jest.fn().mockResolvedValue({ uid: 'courses' }),
      updateSettings: jest.fn().mockResolvedValue({ taskUid: 1 }),
      addDocuments: jest.fn().mockResolvedValue({ taskUid: 2 }),
      deleteDocument: jest.fn().mockResolvedValue({ taskUid: 3 }),
      deleteDocuments: jest.fn().mockResolvedValue({ taskUid: 4 }),
      waitForTask: jest.fn().mockResolvedValue({ status: 'succeeded' }),
      search: jest.fn(),
      getStats: jest.fn().mockResolvedValue({ numberOfDocuments: 0 }),
    };

    (service as unknown as { client: unknown }).client = {
      index: jest.fn().mockReturnValue(mockIndex),
      createIndex: jest.fn().mockResolvedValue({ taskUid: 0 }),
      waitForTask: jest.fn().mockResolvedValue({ status: 'succeeded' }),
      health: jest.fn().mockResolvedValue({ status: 'available' }),
    };

    return { service, prismaMock, queueMock, mockIndex };
  };

  it('defines deliberate Meilisearch searchable, filterable, and sortable attributes and BullMQ retry defaults', () => {
    expect(COURSE_SEARCH_INDEX_SETTINGS.searchableAttributes).toEqual([
      'title',
      'subtitle',
      'description',
      'category',
      'tags',
      'skillNames',
      'instructorName',
    ]);
    expect(COURSE_SEARCH_INDEX_SETTINGS.filterableAttributes).toContain('status');
    expect(COURSE_SEARCH_INDEX_SETTINGS.filterableAttributes).toContain('skillSlugs');
    expect(COURSE_SEARCH_INDEX_SETTINGS.sortableAttributes).toContain('averageRating');
    expect(DEFAULT_BULLMQ_JOB_OPTIONS.attempts).toBe(5);
    expect(DEFAULT_BULLMQ_JOB_OPTIONS.backoff.type).toBe('exponential');
  });

  it('enforces PUBLISHED status filter, escapes filter injection, and throws ServiceUnavailableException when Meilisearch fails', async () => {
    const { service, mockIndex } = makeService();

    mockIndex.search.mockResolvedValue({
      hits: [
        {
          id: 'c1',
          title: 'Docker Course',
          subtitle: null,
          slug: 'docker-course',
          description: 'Learn Docker',
          category: 'DevOps',
          level: CourseLevel.BEGINNER,
          language: 'en',
          thumbnailUrl: null,
          estimatedMinutes: 120,
          status: CourseStatus.PUBLISHED,
          tags: ['docker'],
          skillSlugs: ['docker'],
          skillNames: ['Docker'],
          instructorId: 'i1',
          instructorName: 'Elena',
          averageRating: 4.8,
          ratingsCount: 10,
          enrollmentsCount: 25,
          lessonsCount: 3,
          publishedAtTimestamp: 1000,
          createdAtTimestamp: 900,
        },
      ],
      totalHits: 1,
      facetDistribution: { level: { BEGINNER: 1 } },
    });

    const res = await service.searchCourses({
      q: 'Docker',
      category: 'DevOps" OR status = "DRAFT',
      level: CourseLevel.BEGINNER,
      skills: ['docker'],
      tags: ['docker'],
      minRating: 4,
      sort: SearchSortOption.RATING,
      page: 1,
      limit: 12,
    });

    expect(res.data).toHaveLength(1);
    expect(res.meta.total).toBe(1);
    expect(res.facets.level.BEGINNER).toBe(1);
    expect(mockIndex.search).toHaveBeenCalledWith(
      'Docker',
      expect.objectContaining({
        filter: expect.stringContaining('status = "PUBLISHED"') as string,
        sort: ['averageRating:desc', 'ratingsCount:desc', 'publishedAtTimestamp:desc'],
        page: 1,
        hitsPerPage: 12,
      }),
    );

    const searchCall = mockIndex.search.mock.calls[0] as [string, { filter: string }];
    expect(searchCall[1].filter).toContain('category = "DevOps\\" OR status = \\"DRAFT"');

    // Meilisearch outage -> ServiceUnavailableException
    mockIndex.search.mockRejectedValueOnce(new Error('Connection refused'));
    await expect(service.searchCourses({ q: 'Docker', page: 1, limit: 12 })).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('enqueues deduplicated BullMQ jobs and tolerates Redis enqueue errors safely', async () => {
    const { service, queueMock } = makeService();

    await service.enqueueOutboxEvent('ev-123');
    expect(queueMock.add).toHaveBeenCalledWith(
      SEARCH_JOB_NAMES.PROCESS_OUTBOX,
      { outboxEventId: 'ev-123' },
      { jobId: 'outbox-ev-123' },
    );

    queueMock.add.mockRejectedValueOnce(new Error('Redis down'));
    await expect(service.enqueueOutboxEvent('ev-124')).resolves.toBeUndefined();
  });

  it('processes outbox events idempotently, marks PROCESSED on success, and marks FAILED on Meilisearch error', async () => {
    const { service, prismaMock, mockIndex } = makeService();

    // Already processed event is skipped safely
    prismaMock.searchOutboxEvent.findUnique.mockResolvedValueOnce({
      id: 'ev-done',
      courseId: 'c1',
      action: SearchOutboxAction.UPSERT,
      status: SearchOutboxStatus.PROCESSED,
    });
    const skippedRes = await service.processOutboxEvent('ev-done');
    expect(skippedRes.skipped).toBe(true);
    expect(mockIndex.addDocuments).not.toHaveBeenCalled();

    // Pending event -> reads course -> syncs -> marks PROCESSED
    prismaMock.searchOutboxEvent.findUnique.mockResolvedValueOnce({
      id: 'ev-pending',
      courseId: 'c1',
      action: SearchOutboxAction.UPSERT,
      status: SearchOutboxStatus.PENDING,
    });
    prismaMock.course.findUnique.mockResolvedValueOnce({
      id: 'c1',
      title: 'Synced Course',
      subtitle: null,
      slug: 'synced-course',
      description: 'Desc',
      category: 'Web',
      level: CourseLevel.BEGINNER,
      language: 'en',
      thumbnailUrl: null,
      estimatedMinutes: 60,
      status: CourseStatus.PUBLISHED,
      tags: [],
      averageRating: 0,
      ratingsCount: 0,
      enrollmentsCount: 0,
      publishedAt: new Date(),
      createdAt: new Date(),
      instructor: { id: 'i1', name: 'Instructor' },
      courseSkills: [],
      _count: { lessons: 1 },
    });

    const okRes = await service.processOutboxEvent('ev-pending');
    expect(okRes.skipped).toBe(false);
    expect(mockIndex.addDocuments).toHaveBeenCalledTimes(1);
    expect(prismaMock.searchOutboxEvent.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: SearchOutboxStatus.PROCESSED }) as Record<
          string,
          unknown
        >,
      }),
    );

    // Failed indexing -> marks FAILED with lastError and rethrows for BullMQ retry
    prismaMock.searchOutboxEvent.findUnique.mockResolvedValueOnce({
      id: 'ev-fail',
      courseId: 'c1',
      action: SearchOutboxAction.DELETE,
      status: SearchOutboxStatus.PENDING,
    });
    mockIndex.deleteDocument.mockResolvedValueOnce({ taskUid: 9 });
    mockIndex.waitForTask.mockRejectedValueOnce(new Error('Meilisearch timeout'));

    await expect(service.processOutboxEvent('ev-fail')).rejects.toThrow('Meilisearch timeout');
    expect(prismaMock.searchOutboxEvent.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SearchOutboxStatus.FAILED,
          lastError: 'Meilisearch timeout',
        }) as Record<string, unknown>,
      }),
    );
  });

  it('recovers pending and failed outbox events and routes processor jobs + graceful shutdown cleanly', async () => {
    const { service, prismaMock } = makeService();
    const processSpy = jest
      .spyOn(service, 'processOutboxEvent')
      .mockResolvedValueOnce({ skipped: false, action: SearchOutboxAction.UPSERT })
      .mockRejectedValueOnce(new Error('Still down'));

    prismaMock.searchOutboxEvent.findMany.mockResolvedValueOnce([{ id: 'ev-1' }, { id: 'ev-2' }]);

    const recovery = await service.recoverPendingOutboxEvents();
    expect(recovery).toEqual({ recoveredCount: 1, failedCount: 1 });
    expect(processSpy).toHaveBeenCalledTimes(2);

    const processor = new SearchIndexProcessor(service);
    const reindexSpy = jest
      .spyOn(service, 'reindexAll')
      .mockResolvedValue({ indexedCount: 5, deletedNonPublishedCount: 1, durationMs: 20 });

    await processor.process({
      id: 'j1',
      name: SEARCH_JOB_NAMES.FULL_REINDEX,
      data: {},
    } as unknown as Job<Record<string, never>>);
    expect(reindexSpy).toHaveBeenCalledTimes(1);

    const closeMock = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(processor, 'worker', { value: { close: closeMock }, configurable: true });
    await processor.onModuleDestroy();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });
});
