import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES, SEARCH_JOB_NAMES } from '../queue/queue.constants';
import { SearchService } from './search.service';
import { OutboxJobPayload } from './search.types';

/**
 * Processes Meilisearch synchronization jobs from the BullMQ search-index queue.
 */
@Processor(QUEUE_NAMES.SEARCH_INDEX, { concurrency: 5 })
export class SearchIndexProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(SearchIndexProcessor.name);

  constructor(private readonly searchService: SearchService) {
    super();
  }

  async process(job: Job<OutboxJobPayload | Record<string, never>>): Promise<unknown> {
    switch (job.name) {
      case SEARCH_JOB_NAMES.PROCESS_OUTBOX: {
        const payload = job.data as OutboxJobPayload;
        if (!payload?.outboxEventId) {
          this.logger.warn(`Job ${job.id} missing outboxEventId; skipping`);
          return { skipped: true };
        }
        return this.searchService.processOutboxEvent(payload.outboxEventId);
      }
      case SEARCH_JOB_NAMES.FULL_REINDEX:
        return this.searchService.reindexAll();
      case SEARCH_JOB_NAMES.RECOVER_OUTBOX:
        return this.searchService.recoverPendingOutboxEvents();
      default:
        this.logger.warn(`Unknown job name '${job.name}' on ${QUEUE_NAMES.SEARCH_INDEX}`);
        return { ignored: true };
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<OutboxJobPayload> | undefined, error: Error): void {
    this.logger.error(
      `search-index job ${job?.id ?? 'unknown'} (${job?.name ?? 'unknown'}) attempt ${job?.attemptsMade ?? 0} failed: ${error.message}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
