import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CoursesService } from './courses.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { ManageCoursesQueryDto, QueryCoursesDto } from './dto/query-courses.dto';
import { UpsertRatingDto } from './dto/rating.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { RatingsWishlistService } from './ratings-wishlist.service';

@Controller('courses')
export class CoursesController {
  constructor(
    private readonly coursesService: CoursesService,
    private readonly ratingsWishlistService: RatingsWishlistService,
  ) {}

  @Public()
  @Get()
  findAllPublished(@Query() query: QueryCoursesDto) {
    return this.coursesService.findAllPublished(query);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Get('manage')
  findManaged(@Query() query: ManageCoursesQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.findManaged(query, user);
  }

  @Get('wishlist/me')
  findMyWishlist(@Query() query: PaginationQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.ratingsWishlistService.findMyWishlist(query, user);
  }

  @OptionalAuth()
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.coursesService.findOne(id, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Post()
  create(@Body() dto: CreateCourseDto, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.create(dto, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.coursesService.update(id, dto, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Post(':id/publish')
  publish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.publish(id, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Post(':id/archive')
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.archive(id, user);
  }

  @Roles(Role.INSTRUCTOR, Role.ADMIN)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.remove(id, user);
  }

  @OptionalAuth()
  @Get(':id/ratings')
  findRatings(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.ratingsWishlistService.findCourseRatings(id, query, user);
  }

  @Post(':id/ratings')
  upsertRating(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertRatingDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.ratingsWishlistService.upsertRating(id, dto, user);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/wishlist')
  addToWishlist(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.ratingsWishlistService.addToWishlist(id, user);
  }

  @Delete(':id/wishlist')
  removeFromWishlist(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.ratingsWishlistService.removeFromWishlist(id, user);
  }
}
