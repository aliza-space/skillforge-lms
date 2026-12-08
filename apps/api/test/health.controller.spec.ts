import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../src/health/health.controller';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisHealthService } from '../src/queue/redis-health.service';
import { SearchService } from '../src/search/search.service';

describe('HealthController', () => {
  let controller: HealthController;
  let prismaService: { isHealthy: jest.Mock };
  let redisHealthService: { isHealthy: jest.Mock };
  let searchService: { isHealthy: jest.Mock };

  beforeEach(async () => {
    prismaService = { isHealthy: jest.fn() };
    redisHealthService = { isHealthy: jest.fn() };
    searchService = { isHealthy: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prismaService },
        { provide: RedisHealthService, useValue: redisHealthService },
        { provide: SearchService, useValue: searchService },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('returns ok status when PostgreSQL, Redis, and Meilisearch are reachable', async () => {
    prismaService.isHealthy.mockResolvedValue(true);
    redisHealthService.isHealthy.mockResolvedValue(true);
    searchService.isHealthy.mockResolvedValue(true);

    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('api');
    expect(result.database).toBe('up');
    expect(result.redis).toBe('up');
    expect(result.meilisearch).toBe('up');
    expect(typeof result.uptimeSeconds).toBe('number');
    expect(typeof result.timestamp).toBe('string');
  });

  it('returns degraded status with 200 when DB is up but Meilisearch or Redis is down', async () => {
    prismaService.isHealthy.mockResolvedValue(true);
    redisHealthService.isHealthy.mockResolvedValue(true);
    searchService.isHealthy.mockResolvedValue(false);

    const result = await controller.check();

    expect(result.status).toBe('degraded');
    expect(result.database).toBe('up');
    expect(result.meilisearch).toBe('down');
  });

  it('throws ServiceUnavailableException when PostgreSQL is unreachable', async () => {
    prismaService.isHealthy.mockResolvedValue(false);
    redisHealthService.isHealthy.mockResolvedValue(true);
    searchService.isHealthy.mockResolvedValue(true);

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });
});
