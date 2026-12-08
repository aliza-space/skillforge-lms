import { Module } from '@nestjs/common';
import { CoursesModule } from '../courses/courses.module';
import { SearchModule } from '../search/search.module';
import { LessonsController } from './lessons.controller';
import { LessonsService } from './lessons.service';

@Module({
  imports: [CoursesModule, SearchModule],
  controllers: [LessonsController],
  providers: [LessonsService],
  exports: [LessonsService],
})
export class LessonsModule {}
