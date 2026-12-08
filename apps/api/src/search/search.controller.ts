import { Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { SearchCoursesQueryDto } from './dto/search-courses.dto';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Public()
  @Get('courses')
  searchCourses(@Query() query: SearchCoursesQueryDto) {
    return this.searchService.searchCourses(query);
  }

  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Post('reindex')
  reindex(@Query('async') asyncMode?: string) {
    if (asyncMode === 'true') {
      return this.searchService.enqueueFullReindex();
    }
    return this.searchService.reindexAll();
  }

  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Post('recover')
  recoverOutbox() {
    return this.searchService.recoverPendingOutboxEvents();
  }

  @Roles(Role.ADMIN)
  @Get('outbox/stats')
  getOutboxStats() {
    return this.searchService.getOutboxAndQueueStats();
  }
}
