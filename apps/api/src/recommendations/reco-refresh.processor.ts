import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue.constants';
import { RecoRefreshJobPayload } from '../queue/reco-refresh.service';
import { RecoClientService } from './reco-client.service';

/**
 * BullMQ worker processing `reco-refresh` jobs by invoking FastAPI `/internal/v1/cache/refresh`.
 * Failures throw so BullMQ retries with exponential backoff across transient recommender outages.
 */
@Processor(QUEUE_NAMES.RECO_REFRESH, { concurrency: 2 })
export class RecoRefreshProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(RecoRefreshProcessor.name);

  constructor(private readonly recoClient: RecoClientService) {
    super();
  }

  async process(
    job: Job<RecoRefreshJobPayload>,
  ): Promise<{ refreshed: true; clearedKeys: number; reason: string }> {
    const result = await this.recoClient.refreshCache();
    this.logger.log(
      `Processed reco-refresh job ${job.id ?? 'unknown'} reason=${job.data.reason} scope=${job.data.scope} clearedKeys=${result.clearedKeys}`,
    );
    return {
      refreshed: true,
      clearedKeys: result.clearedKeys,
      reason: job.data.reason,
    };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<RecoRefreshJobPayload> | undefined, error: Error): void {
    this.logger.error(
      `reco-refresh job ${job?.id ?? 'unknown'} attempt=${job?.attemptsMade ?? 0} failed: ${error.message}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
