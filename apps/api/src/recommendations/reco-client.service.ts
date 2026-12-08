import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RecoCacheRefreshResponse,
  RecommendationCourseItem,
  RecommendationListResponse,
  RecommendationStrategy,
  SkillGapCourseItem,
  SkillGapResponse,
} from './recommendations.types';

const VALID_STRATEGIES = new Set<RecommendationStrategy>([
  'HYBRID',
  'CONTENT_SIMILARITY',
  'COLD_START',
  'TRENDING',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Typed internal HTTP client communicating strictly server-to-server with FastAPI (`apps/reco`).
 */
@Injectable()
export class RecoClientService {
  private readonly logger = new Logger(RecoClientService.name);
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;

  constructor(configService: ConfigService) {
    const rawUrl = configService.get<string>('RECO_SERVICE_URL', 'http://localhost:8000');
    this.baseUrl = rawUrl.replace(/\/+$/, '');
    this.apiKey = configService.get<string>('RECO_INTERNAL_API_KEY')?.trim() || undefined;
    this.timeoutMs = configService.get<number>('RECO_TIMEOUT_MS', 5000);
  }

  async getUserRecommendations(params: {
    userId: string;
    limit: number;
    excludeEnrolled: boolean;
  }): Promise<RecommendationListResponse> {
    const query = new URLSearchParams({
      user_id: params.userId,
      limit: String(params.limit),
      exclude_enrolled: String(params.excludeEnrolled),
    });
    const payload = await this.requestJson(
      `/internal/v1/recommend/user?${query.toString()}`,
      { method: 'GET' },
      { allowRetryOnTransientGet: true },
    );
    return this.validateRecommendationList(payload);
  }

  async getSimilarCourses(params: {
    courseId: string;
    limit: number;
  }): Promise<RecommendationListResponse> {
    const query = new URLSearchParams({
      course_id: params.courseId,
      limit: String(params.limit),
    });
    const payload = await this.requestJson(
      `/internal/v1/recommend/similar?${query.toString()}`,
      { method: 'GET' },
      { allowRetryOnTransientGet: true },
    );
    return this.validateRecommendationList(payload);
  }

  async getTrending(limit: number): Promise<RecommendationListResponse> {
    const query = new URLSearchParams({ limit: String(limit) });
    const payload = await this.requestJson(
      `/internal/v1/recommend/trending?${query.toString()}`,
      { method: 'GET' },
      { allowRetryOnTransientGet: true },
    );
    return this.validateRecommendationList(payload);
  }

  async analyzeSkillGap(body: {
    targetSkills: string[];
    currentSkills: string[];
    targetRole?: string;
    userId: string;
    limit: number;
  }): Promise<SkillGapResponse> {
    const payload = await this.requestJson(
      '/internal/v1/recommend/skillgap',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      { allowRetryOnTransientGet: false },
    );
    return this.validateSkillGap(payload);
  }

  async refreshCache(): Promise<RecoCacheRefreshResponse> {
    const payload = await this.requestJson(
      '/internal/v1/cache/refresh',
      { method: 'POST' },
      { allowRetryOnTransientGet: false },
    );
    if (
      !isRecord(payload) ||
      !isFiniteNumber(payload.clearedKeys) ||
      typeof payload.refreshedAt !== 'string'
    ) {
      throw this.unavailableError('RECO_INVALID_RESPONSE', 'Invalid cache refresh payload');
    }
    return {
      clearedKeys: payload.clearedKeys,
      refreshedAt: payload.refreshedAt,
    };
  }

  async isHealthy(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(1500, this.timeoutMs));
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async requestJson(
    path: string,
    init: { method: 'GET' | 'POST'; body?: string },
    options: { allowRetryOnTransientGet: boolean },
  ): Promise<unknown> {
    if (!this.apiKey) {
      this.logger.error('RECO_INTERNAL_API_KEY is missing in NestJS configuration');
      throw this.unavailableError(
        'RECO_SERVICE_UNAVAILABLE',
        'Recommendation service is temporarily unavailable',
      );
    }

    const maxAttempts = options.allowRetryOnTransientGet ? 2 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'X-Internal-API-Key': this.apiKey,
        };
        if (init.body !== undefined) {
          headers['Content-Type'] = 'application/json';
        }

        const response = await fetch(`${this.baseUrl}${path}`, {
          method: init.method,
          headers,
          body: init.body,
          signal: controller.signal,
        });

        if (!response.ok) {
          if (response.status === 404) {
            throw new NotFoundException({
              message: 'Published course not found',
              code: 'COURSE_NOT_FOUND',
            });
          }
          if (response.status === 400 || response.status === 422) {
            throw new BadRequestException({
              message: 'Invalid recommendation parameters',
              code: 'INVALID_RECOMMENDATION_REQUEST',
            });
          }

          // Retry at most once on transient 502/503/504 for idempotent GET calls
          if (
            options.allowRetryOnTransientGet &&
            attempt < maxAttempts &&
            response.status >= 502 &&
            response.status <= 504
          ) {
            continue;
          }

          this.logger.error(
            `Recommender downstream error status=${response.status} path=${path.split('?')[0]}`,
          );
          throw this.unavailableError(
            'RECO_SERVICE_UNAVAILABLE',
            'Recommendation service is temporarily unavailable',
          );
        }

        const text = await response.text();
        if (!text) {
          throw this.unavailableError(
            'RECO_INVALID_RESPONSE',
            'Recommendation service returned an empty response',
          );
        }

        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw this.unavailableError(
            'RECO_INVALID_RESPONSE',
            'Recommendation service returned malformed JSON',
          );
        }
      } catch (error: unknown) {
        if (
          error instanceof NotFoundException ||
          error instanceof BadRequestException ||
          error instanceof ServiceUnavailableException
        ) {
          throw error;
        }
        lastError = error;
        if (options.allowRetryOnTransientGet && attempt < maxAttempts) {
          continue;
        }
      } finally {
        clearTimeout(timer);
      }
    }

    const reason =
      lastError && typeof lastError === 'object' && 'name' in lastError
        ? String(lastError.name)
        : 'UnknownError';
    const cause =
      lastError && typeof lastError === 'object' && 'cause' in lastError
        ? lastError.cause
        : undefined;
    const causeDetail =
      cause && typeof cause === 'object'
        ? JSON.stringify({
            name: 'name' in cause ? cause.name : undefined,
            code: 'code' in cause ? cause.code : undefined,
          })
        : '';
    this.logger.error(
      `Recommender request failed (${reason}${causeDetail ? ` | ${causeDetail}` : ''}) path=${path.split('?')[0]}`,
    );
    throw this.unavailableError(
      'RECO_SERVICE_UNAVAILABLE',
      'Recommendation service is temporarily unavailable',
    );
  }

  private validateRecommendationList(payload: unknown): RecommendationListResponse {
    if (
      !isRecord(payload) ||
      typeof payload.strategy !== 'string' ||
      !VALID_STRATEGIES.has(payload.strategy as RecommendationStrategy) ||
      typeof payload.cached !== 'boolean' ||
      typeof payload.generatedAt !== 'string' ||
      !Array.isArray(payload.items)
    ) {
      throw this.unavailableError(
        'RECO_INVALID_RESPONSE',
        'Recommendation service returned an unexpected response contract',
      );
    }

    const items: RecommendationCourseItem[] = payload.items.map((item) => {
      if (
        !isRecord(item) ||
        typeof item.courseId !== 'string' ||
        typeof item.title !== 'string' ||
        typeof item.slug !== 'string' ||
        typeof item.category !== 'string' ||
        typeof item.level !== 'string' ||
        !isFiniteNumber(item.averageRating) ||
        !isFiniteNumber(item.ratingsCount) ||
        !isFiniteNumber(item.enrollmentsCount) ||
        !isFiniteNumber(item.score) ||
        typeof item.reason !== 'string' ||
        !isStringArray(item.matchedSkills)
      ) {
        throw this.unavailableError(
          'RECO_INVALID_RESPONSE',
          'Recommendation item payload failed contract validation',
        );
      }

      return {
        courseId: item.courseId,
        title: item.title,
        slug: item.slug,
        category: item.category,
        level: item.level,
        averageRating: item.averageRating,
        ratingsCount: item.ratingsCount,
        enrollmentsCount: item.enrollmentsCount,
        score: item.score,
        reason: item.reason,
        matchedSkills: item.matchedSkills,
      };
    });

    return {
      strategy: payload.strategy as RecommendationStrategy,
      cached: payload.cached,
      generatedAt: payload.generatedAt,
      items,
    };
  }

  private validateSkillGap(payload: unknown): SkillGapResponse {
    if (
      !isRecord(payload) ||
      payload.strategy !== 'SKILL_GAP' ||
      typeof payload.cached !== 'boolean' ||
      typeof payload.generatedAt !== 'string' ||
      !isStringArray(payload.currentSkills) ||
      !isStringArray(payload.targetSkills) ||
      !isStringArray(payload.missingSkills) ||
      !isFiniteNumber(payload.coveragePercent) ||
      !Array.isArray(payload.items)
    ) {
      throw this.unavailableError(
        'RECO_INVALID_RESPONSE',
        'Skill-gap response failed contract validation',
      );
    }

    const items: SkillGapCourseItem[] = payload.items.map((item) => {
      if (
        !isRecord(item) ||
        typeof item.courseId !== 'string' ||
        typeof item.title !== 'string' ||
        typeof item.slug !== 'string' ||
        typeof item.category !== 'string' ||
        typeof item.level !== 'string' ||
        !isFiniteNumber(item.averageRating) ||
        !isFiniteNumber(item.score) ||
        !isStringArray(item.coveredMissingSkills) ||
        typeof item.reason !== 'string'
      ) {
        throw this.unavailableError(
          'RECO_INVALID_RESPONSE',
          'Skill-gap course item failed contract validation',
        );
      }

      return {
        courseId: item.courseId,
        title: item.title,
        slug: item.slug,
        category: item.category,
        level: item.level,
        averageRating: item.averageRating,
        score: item.score,
        coveredMissingSkills: item.coveredMissingSkills,
        reason: item.reason,
      };
    });

    return {
      strategy: 'SKILL_GAP',
      cached: payload.cached,
      generatedAt: payload.generatedAt,
      currentSkills: payload.currentSkills,
      targetSkills: payload.targetSkills,
      missingSkills: payload.missingSkills,
      coveragePercent: payload.coveragePercent,
      items,
    };
  }

  private unavailableError(code: string, message: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      message,
      code,
    });
  }
}
