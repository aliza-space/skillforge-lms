import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CourseStatus } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  SimilarCoursesQueryDto,
  SkillGapDto,
  TrendingRecommendationsQueryDto,
  UserRecommendationsQueryDto,
} from './dto/recommendations.dto';
import { RecoClientService } from './reco-client.service';
import { RecommendationListResponse, SkillGapResponse } from './recommendations.types';

/**
 * Orchestrates recommendation gateway authorization, visibility checks, and FastAPI forwarding.
 */
@Injectable()
export class RecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recoClient: RecoClientService,
  ) {}

  async getUserRecommendations(
    query: UserRecommendationsQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<RecommendationListResponse> {
    return this.recoClient.getUserRecommendations({
      userId: currentUser.id,
      limit: query.limit,
      excludeEnrolled: query.exclude_enrolled,
    });
  }

  async getSimilarCourses(query: SimilarCoursesQueryDto): Promise<RecommendationListResponse> {
    const course = await this.prisma.course.findUnique({
      where: { id: query.course_id },
      select: { id: true, status: true },
    });

    if (!course || course.status !== CourseStatus.PUBLISHED) {
      throw new NotFoundException({
        message: 'Published course not found',
        code: 'COURSE_NOT_FOUND',
      });
    }

    return this.recoClient.getSimilarCourses({
      courseId: course.id,
      limit: query.limit,
    });
  }

  async getTrending(query: TrendingRecommendationsQueryDto): Promise<RecommendationListResponse> {
    return this.recoClient.getTrending(query.limit);
  }

  async analyzeSkillGap(
    dto: SkillGapDto,
    currentUser: AuthenticatedUser,
  ): Promise<SkillGapResponse> {
    const cleanedTargets = dto.targetSkills.map((s) => s.trim()).filter(Boolean);
    const cleanedCurrent = dto.currentSkills.map((s) => s.trim()).filter(Boolean);
    const cleanedRole = dto.targetRole?.trim() || undefined;

    if (cleanedTargets.length === 0 && !cleanedRole) {
      throw new BadRequestException({
        message: ['At least one non-empty targetSkills entry or targetRole is required'],
        code: 'VALIDATION_ERROR',
      });
    }

    return this.recoClient.analyzeSkillGap({
      targetSkills: cleanedTargets,
      currentSkills: cleanedCurrent,
      targetRole: cleanedRole,
      userId: currentUser.id,
      limit: dto.limit,
    });
  }
}
