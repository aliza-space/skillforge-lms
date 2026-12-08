import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnalyticsEventsProcessor } from './processors/analytics-events.processor';
import { DEFAULT_BULLMQ_JOB_OPTIONS, QUEUE_NAMES } from './queue.constants';
import { RecoRefreshService } from './reco-refresh.service';
import { RedisHealthService } from './redis-health.service';

export function parseRedisConnection(redisUrl: string): {
  host: string;
  port: number;
  password?: string;
  db?: number;
} {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace('/', '');
  const db = dbText ? Number(dbText) : undefined;
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: db !== undefined && !Number.isNaN(db) ? db : undefined,
  };
}

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const redisUrl = configService.get<string>('REDIS_URL', 'redis://localhost:6379');
        const conn = parseRedisConnection(redisUrl);
        return {
          connection: {
            ...conn,
            maxRetriesPerRequest: null,
          },
          defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS,
        };
      },
    }),
    BullModule.registerQueue(
      { name: QUEUE_NAMES.SEARCH_INDEX, defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS },
      { name: QUEUE_NAMES.RECO_REFRESH, defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS },
      { name: QUEUE_NAMES.ANALYTICS_EVENTS, defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS },
    ),
  ],
  providers: [RedisHealthService, RecoRefreshService, AnalyticsEventsProcessor],
  exports: [BullModule, RedisHealthService, RecoRefreshService],
})
export class QueueModule {}
