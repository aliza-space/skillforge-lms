import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { EnrollmentsService } from './enrollments.service';

@Controller('enrollments')
export class EnrollmentsController {
  constructor(private readonly enrollmentsService: EnrollmentsService) {}

  @Post()
  enroll(@Body() dto: CreateEnrollmentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.enrollmentsService.enroll(dto.courseId, user);
  }

  @Get('me')
  findMine(@Query() query: PaginationQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.enrollmentsService.findMyEnrollments(query, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Get('course/:courseId')
  findByCourse(
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.enrollmentsService.findByCourse(courseId, query, user);
  }

  @Get(':id/certificate')
  getCertificate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.enrollmentsService.getOrIssueCertificate(id, user);
  }

  @Delete(':id')
  drop(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.enrollmentsService.dropEnrollment(id, user);
  }
}
