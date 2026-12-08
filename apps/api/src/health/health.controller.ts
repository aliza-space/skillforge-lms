import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthService } from '../queue/redis-health.service';
import { SearchService } from '../search/search.service';

export interface HealthCheckResponse {
  status: 'ok' | 'degraded';
  service: string;
  database: 'up' | 'down';
  redis: 'up' | 'down';
  meilisearch: 'up' | 'down';
  uptimeSeconds: number;
  timestamp: string;
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisHealth: RedisHealthService,
    private readonly searchService: SearchService,
  ) {}

  /**
   * Lightweight process liveness probe (does not fail on transient backing dependency drops).
   */
  @Public()
  @Get('live')
  live(): { status: 'ok'; service: string; uptimeSeconds: number; timestamp: string } {
    return {
      status: 'ok',
      service: 'api',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Strict readiness probe requiring PostgreSQL, Redis, and Meilisearch to all be reachable.
   */
  @Public()
  @Get('ready')
  async ready(): Promise<HealthCheckResponse> {
    const payload = await this.probeDependencies();
    if (payload.status !== 'ok') {
      throw new ServiceUnavailableException(payload);
    }
    return payload;
  }

  /**
   * Reports API process status and live PostgreSQL, Redis, and Meilisearch connectivity.
   */
  @Public()
  @Get()
  async check(): Promise<HealthCheckResponse> {
    const payload = await this.probeDependencies();
    if (payload.database !== 'up') {
      throw new ServiceUnavailableException(payload);
    }
    return payload;
  }

  private async probeDependencies(): Promise<HealthCheckResponse> {
    const [dbUp, redisUp, searchUp] = await Promise.all([
      this.prisma.isHealthy(),
      this.redisHealth.isHealthy(),
      this.searchService.isHealthy(),
    ]);

    return {
      status: dbUp && redisUp && searchUp ? 'ok' : 'degraded',
      service: 'api',
      database: dbUp ? 'up' : 'down',
      redis: redisUp ? 'up' : 'down',
      meilisearch: searchUp ? 'up' : 'down',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
