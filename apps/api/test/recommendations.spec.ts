import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { DEFAULT_BULLMQ_JOB_OPTIONS, RECO_JOB_NAMES } from '../src/queue/queue.constants';
import { RecoRefreshJobPayload, RecoRefreshService } from '../src/queue/reco-refresh.service';
import { RecoClientService } from '../src/recommendations/reco-client.service';
import { RecoRefreshProcessor } from '../src/recommendations/reco-refresh.processor';

function createConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    RECO_SERVICE_URL: 'http://reco.internal:8000',
    RECO_INTERNAL_API_KEY: 'super_secret_internal_key_1234',
    RECO_TIMEOUT_MS: 2000,
    ...overrides,
  };
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in values ? values[key] : defaultValue,
    ),
  } as unknown as ConfigService;
}

describe('RecoClientService, RecoRefreshService & RecoRefreshProcessor (Unit)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('forwards X-Internal-API-Key server-side and validates personalized response payload', async () => {
    const validResponse = {
      strategy: 'HYBRID',
      cached: false,
      generatedAt: '2026-12-07T00:00:00Z',
      items: [
        {
          courseId: '11111111-1111-1111-1111-111111111111',
          title: 'FastAPI Microservices',
          slug: 'fastapi-microservices',
          category: 'Backend Engineering',
          level: 'INTERMEDIATE',
          averageRating: 4.9,
          ratingsCount: 10,
          enrollmentsCount: 55,
          score: 0.92,
          reason: 'Matches Python',
          matchedSkills: ['Python'],
        },
      ],
    };

    const fetchMock = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValue(new Response(JSON.stringify(validResponse), { status: 200 }));
    global.fetch = fetchMock;

    const client = new RecoClientService(createConfigService());
    const result = await client.getUserRecommendations({
      userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      limit: 5,
      excludeEnrolled: true,
    });

    expect(result.strategy).toBe('HYBRID');
    expect(result.items).toHaveLength(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(
      'http://reco.internal:8000/internal/v1/recommend/user?user_id=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa&limit=5&exclude_enrolled=true',
    );
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers['X-Internal-API-Key']).toBe('super_secret_internal_key_1234');
  });

  it('maps downstream 404 to NotFoundException, 422 to BadRequestException, and 401/5xx/timeouts to 503 without leaking secrets', async () => {
    const client = new RecoClientService(createConfigService());

    global.fetch = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValue(
        new Response(JSON.stringify({ code: 'COURSE_NOT_FOUND' }), { status: 404 }),
      );
    await expect(
      client.getSimilarCourses({ courseId: '11111111-1111-1111-1111-111111111111', limit: 6 }),
    ).rejects.toBeInstanceOf(NotFoundException);

    global.fetch = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValue(
        new Response(JSON.stringify({ code: 'VALIDATION_ERROR' }), { status: 422 }),
      );
    await expect(client.getTrending(10)).rejects.toBeInstanceOf(BadRequestException);

    // Downstream 401 secret mismatch must return sanitized 503 with zero secret leakage
    global.fetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'super_secret_internal_key_1234 mismatch' }), {
        status: 401,
      }),
    );

    try {
      await client.getTrending(10);
      throw new Error('Expected ServiceUnavailableException');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const body = (error as ServiceUnavailableException).getResponse();
      expect(JSON.stringify(body)).not.toContain('super_secret_internal_key_1234');
    }

    // Transient network outage triggers 1 bounded retry for GET (2 calls max) then 503
    const netFail = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    global.fetch = netFail;
    await expect(client.getTrending(5)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(netFail).toHaveBeenCalledTimes(2);

    // Non-GET (POST skillgap) does NOT auto-retry on network failure (1 call only)
    const postFail = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockRejectedValue(new Error('ECONNREFUSED'));
    global.fetch = postFail;
    await expect(
      client.analyzeSkillGap({
        targetSkills: ['Docker'],
        currentSkills: [],
        userId: 'u-1',
        limit: 5,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(postFail).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed downstream payloads with RECO_INVALID_RESPONSE', async () => {
    const client = new RecoClientService(createConfigService());
    global.fetch = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValue(new Response(JSON.stringify({ unexpected: 'shape' }), { status: 200 }));

    await expect(client.getTrending(5)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('enqueues deduplicated reco-refresh jobs safely without throwing if Redis is down', async () => {
    const addMock = jest.fn().mockResolvedValue({ id: 'job-1' });
    const queue = { add: addMock } as unknown as Queue<RecoRefreshJobPayload>;
    const service = new RecoRefreshService(queue);

    const res = await service.enqueueRefresh({
      reason: 'course_published',
      scope: 'catalog',
      courseId: 'c-99',
    });

    expect(res).toEqual({ queued: true, deduplicationId: 'reco-refresh:catalog:c-99' });
    expect(addMock).toHaveBeenCalledWith(
      RECO_JOB_NAMES.REFRESH_CACHE,
      expect.objectContaining({
        reason: 'course_published',
        scope: 'catalog',
        courseId: 'c-99',
      }),
      expect.objectContaining({
        attempts: DEFAULT_BULLMQ_JOB_OPTIONS.attempts,
        backoff: DEFAULT_BULLMQ_JOB_OPTIONS.backoff,
        deduplication: {
          id: 'reco-refresh:catalog:c-99',
          keepLastIfActive: true,
        },
      }),
    );

    const failingQueue = {
      add: jest.fn().mockRejectedValue(new Error('Redis offline')),
    } as unknown as Queue<RecoRefreshJobPayload>;
    const tolerantService = new RecoRefreshService(failingQueue);
    await expect(
      tolerantService.enqueueRefresh({
        reason: 'enrollment_created',
        scope: 'user',
        userId: 'u-1',
      }),
    ).resolves.toEqual({ queued: false, deduplicationId: 'reco-refresh:user:u-1' });
  });

  it('invokes FastAPI cache refresh in RecoRefreshProcessor, throws on outage, and closes gracefully', async () => {
    const refreshCache = jest
      .fn()
      .mockResolvedValueOnce({ clearedKeys: 4, refreshedAt: '2026-12-07T00:00:00Z' })
      .mockRejectedValueOnce(new ServiceUnavailableException('Reco down'));

    const processor = new RecoRefreshProcessor({ refreshCache } as unknown as RecoClientService);
    const job = {
      id: 'job-123',
      attemptsMade: 1,
      data: {
        reason: 'rating_upserted',
        scope: 'catalog',
        courseId: 'c-1',
        triggeredAt: '2026-12-07T00:00:00Z',
      },
    } as Job<RecoRefreshJobPayload>;

    const ok = await processor.process(job);
    expect(ok).toEqual({ refreshed: true, clearedKeys: 4, reason: 'rating_upserted' });

    await expect(processor.process(job)).rejects.toBeInstanceOf(ServiceUnavailableException);

    const closeMock = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(processor, 'worker', {
      value: { close: closeMock },
      configurable: true,
    });
    await processor.onModuleDestroy();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });
});
