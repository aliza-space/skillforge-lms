import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue.constants';

export interface AnalyticsEventJobPayload {
  eventType: string;
  courseId?: string;
}

/**
 * Placeholder BullMQ processor for async analytics rollups (populated in Step 8).
 */
@Processor(QUEUE_NAMES.ANALYTICS_EVENTS, { concurrency: 2 })
export class AnalyticsEventsProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(AnalyticsEventsProcessor.name);

  process(job: Job<AnalyticsEventJobPayload>): Promise<{ acknowledged: true }> {
    this.logger.debug(`Acknowledged analytics-events job ${job.id}: ${job.data.eventType}`);
    return Promise.resolve({ acknowledged: true });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<AnalyticsEventJobPayload> | undefined, error: Error): void {
    this.logger.error(`analytics-events job ${job?.id ?? 'unknown'} failed: ${error.message}`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
