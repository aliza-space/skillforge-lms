import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { UpdateLessonProgressDto } from './dto/update-progress.dto';
import { ProgressService } from './progress.service';

@Controller('progress')
export class ProgressController {
  constructor(private readonly progressService: ProgressService) {}

  @Get('enrollment/:enrollmentId')
  getEnrollmentProgress(
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.progressService.getEnrollmentProgress(enrollmentId, user);
  }

  @HttpCode(HttpStatus.OK)
  @Post('lessons/:lessonId/complete')
  completeLesson(
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.progressService.completeLesson(lessonId, user);
  }

  @Patch('lessons/:lessonId')
  updateWatchProgress(
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Body() dto: UpdateLessonProgressDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.progressService.updateWatchProgress(lessonId, dto, user);
  }
}
