import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { AnalyticsService } from './analytics.service';
import { AdminOverviewQueryDto, AnalyticsDateRangeQueryDto } from './dto/analytics-query.dto';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('learner/me')
  getLearnerAnalytics(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query() query: AnalyticsDateRangeQueryDto,
  ) {
    return this.analyticsService.getLearnerAnalytics(currentUser, query);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Get('courses/:id')
  getCourseAnalytics(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query() query: AnalyticsDateRangeQueryDto,
  ) {
    return this.analyticsService.getCourseAnalytics(id, currentUser, query);
  }

  @Roles(Role.ADMIN)
  @Get('overview')
  getAdminOverview(@Query() query: AdminOverviewQueryDto) {
    return this.analyticsService.getAdminOverview(query);
  }
}
