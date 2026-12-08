import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';
import { RatingsWishlistService } from './ratings-wishlist.service';

@Module({
  imports: [SearchModule],
  controllers: [CoursesController],
  providers: [CoursesService, RatingsWishlistService],
  exports: [CoursesService, RatingsWishlistService],
})
export class CoursesModule {}
