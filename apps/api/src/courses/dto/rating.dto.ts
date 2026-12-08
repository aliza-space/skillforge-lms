import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpsertRatingDto {
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'Rating must be between 1 and 5 stars' })
  @Max(5, { message: 'Rating must be between 1 and 5 stars' })
  stars!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
