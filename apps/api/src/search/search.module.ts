import { Module } from '@nestjs/common';
import { SearchIndexProcessor } from './search-index.processor';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  controllers: [SearchController],
  providers: [SearchService, SearchIndexProcessor],
  exports: [SearchService],
})
export class SearchModule {}
