import { Module } from '@nestjs/common';
import { CoursesModule } from '../courses/courses.module';
import { SearchModule } from '../search/search.module';
import { CompletionService } from './completion.service';
import { EnrollmentsController } from './enrollments.controller';
import { EnrollmentsService } from './enrollments.service';

@Module({
  imports: [CoursesModule, SearchModule],
  controllers: [EnrollmentsController],
  providers: [EnrollmentsService, CompletionService],
  exports: [EnrollmentsService, CompletionService],
})
export class EnrollmentsModule {}
