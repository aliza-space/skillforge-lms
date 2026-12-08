import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { DEFAULT_BULLMQ_JOB_OPTIONS, QUEUE_NAMES, RECO_JOB_NAMES } from './queue.constants';

export type RecoRefreshReason =
  | 'course_published'
  | 'course_updated'
  | 'course_archived'
  | 'course_deleted'
  | 'lesson_changed'
  | 'enrollment_created'
  | 'enrollment_completed'
  | 'enrollment_dropped'
  | 'rating_upserted'
  | 'wishlist_changed';

export interface RecoRefreshJobPayload {
  reason: RecoRefreshReason;
  scope: 'catalog' | 'user';
  courseId?: string;
  userId?: string;
  triggeredAt: string;
}

/**
 * Enqueues bounded, deduplicated cache-refresh jobs onto BullMQ queue `reco-refresh`.
 */
@Injectable()
export class RecoRefreshService {
  private readonly logger = new Logger(RecoRefreshService.name);

  constructor(
    @InjectQueue(QUEUE_NAMES.RECO_REFRESH)
    private readonly recoQueue: Queue<RecoRefreshJobPayload>,
  ) {}

  /**
   * Queues a cache-refresh signal with BullMQ deduplication (`keepLastIfActive`) so bursts
   * coalesce safely without missing updates during active job execution or failing user mutations.
   */
  async enqueueRefresh(params: {
    reason: RecoRefreshReason;
    scope: 'catalog' | 'user';
    courseId?: string;
    userId?: string;
  }): Promise<{ queued: boolean; deduplicationId: string }> {
    const deduplicationId =
      params.scope === 'catalog'
        ? `reco-refresh:catalog:${params.courseId ?? 'all'}`
        : `reco-refresh:user:${params.userId ?? 'unknown'}`;

    const payload: RecoRefreshJobPayload = {
      reason: params.reason,
      scope: params.scope,
      courseId: params.courseId,
      userId: params.userId,
      triggeredAt: new Date().toISOString(),
    };

    try {
      await this.recoQueue.add(RECO_JOB_NAMES.REFRESH_CACHE, payload, {
        ...DEFAULT_BULLMQ_JOB_OPTIONS,
        deduplication: {
          id: deduplicationId,
          keepLastIfActive: true,
        },
      });
      return { queued: true, deduplicationId };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to enqueue reco-refresh (${params.reason}): ${msg}`);
      return { queued: false, deduplicationId };
    }
  }
}
