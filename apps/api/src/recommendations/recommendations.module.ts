import { Module } from '@nestjs/common';
import { RecoClientService } from './reco-client.service';
import { RecoRefreshProcessor } from './reco-refresh.processor';
import { RecommendationsController } from './recommendations.controller';
import { RecommendationsService } from './recommendations.service';

@Module({
  controllers: [RecommendationsController],
  providers: [RecoClientService, RecommendationsService, RecoRefreshProcessor],
  exports: [RecoClientService, RecommendationsService],
})
export class RecommendationsModule {}
