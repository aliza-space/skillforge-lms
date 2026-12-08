import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateInteractionDto } from './dto/create-interaction.dto';
import { InteractionsService } from './interactions.service';

@Controller('interactions')
export class InteractionsController {
  constructor(private readonly interactionsService: InteractionsService) {}

  @OptionalAuth()
  @Post()
  record(@Body() dto: CreateInteractionDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.interactionsService.record(dto, user);
  }

  @Get('me')
  findMine(@Query() query: PaginationQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.interactionsService.findMine(query, user);
  }
}
