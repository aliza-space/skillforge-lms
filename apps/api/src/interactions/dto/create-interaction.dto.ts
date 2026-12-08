import { InteractionEventType } from '@prisma/client';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateInteractionDto {
  @IsEnum(InteractionEventType)
  eventType!: InteractionEventType;

  @IsOptional()
  @IsUUID()
  courseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientEventId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
