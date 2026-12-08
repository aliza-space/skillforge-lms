import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import {
  SimilarCoursesQueryDto,
  SkillGapDto,
  TrendingRecommendationsQueryDto,
  UserRecommendationsQueryDto,
} from './dto/recommendations.dto';
import { RecommendationsService } from './recommendations.service';

@Controller('recommend')
export class RecommendationsController {
  constructor(private readonly recommendationsService: RecommendationsService) {}

  @Get('user')
  getUserRecommendations(
    @Query() query: UserRecommendationsQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.recommendationsService.getUserRecommendations(query, currentUser);
  }

  @Public()
  @Get('similar')
  getSimilarCourses(@Query() query: SimilarCoursesQueryDto) {
    return this.recommendationsService.getSimilarCourses(query);
  }

  @Public()
  @Get('trending')
  getTrending(@Query() query: TrendingRecommendationsQueryDto) {
    return this.recommendationsService.getTrending(query);
  }

  @Post('skillgap')
  analyzeSkillGap(@Body() dto: SkillGapDto, @CurrentUser() currentUser: AuthenticatedUser) {
    return this.recommendationsService.analyzeSkillGap(dto, currentUser);
  }
}
