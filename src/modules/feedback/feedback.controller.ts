import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, ResponseMessage, Roles } from '../../common/decorators';
import { UserRole } from '../../common/enums';
import {
  CreateFeedbackDto,
  FeedbackSummaryQueryDto,
  ListFeedbackQueryDto,
  UpdateFeedbackDto,
} from './dto/feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags('Feedback')
@ApiBearerAuth('access-token')
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @ResponseMessage('Thanks! Your feedback was sent')
  @ApiOperation({ summary: 'Send feedback or a suggestion about the app (login required, rate limited)' })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateFeedbackDto) {
    return this.feedbackService.create(userId, dto);
  }

  @Get('mine')
  @ResponseMessage('Your feedback retrieved')
  @ApiOperation({ summary: "The signed-in user's own feedback with its status" })
  mine(@CurrentUser('id') userId: string, @Query() query: PaginationQueryDto) {
    return this.feedbackService.listMine(userId, query.page, query.limit);
  }
}

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN, UserRole.EDITOR)
@Controller('admin/feedback')
export class AdminFeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Get()
  @ResponseMessage('Feedback retrieved successfully')
  @ApiOperation({ summary: 'List app feedback and suggestions (Admin, Editor)' })
  list(@Query() query: ListFeedbackQueryDto) {
    return this.feedbackService.list(query);
  }

  @Get('summary')
  @ResponseMessage('Feedback counts retrieved')
  @ApiOperation({ summary: 'Feedback counts per status, per type for one status (NEW by default), and average rating' })
  summary(@Query() query: FeedbackSummaryQueryDto) {
    return this.feedbackService.summary(query.status);
  }

  @Patch(':id')
  @ResponseMessage('Feedback updated')
  @ApiOperation({ summary: 'Mark feedback planned, done, dismissed or new again, with an optional staff note. Audited' })
  update(@CurrentUser('id') actorId: string, @Param('id') id: string, @Body() dto: UpdateFeedbackDto) {
    return this.feedbackService.update(id, dto, actorId);
  }
}
