import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';

export class UpdateLessonProgressDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  secondsWatched?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lastPositionSeconds?: number;
}
