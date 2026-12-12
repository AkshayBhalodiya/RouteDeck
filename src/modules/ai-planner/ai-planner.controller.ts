import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import { AiPlannerService } from './ai-planner.service';
import {
  GenerateAiItineraryDto,
  ModifyAiItineraryDto,
  SaveAiItineraryDto,
} from './dto/ai-planner.dto';

@ApiTags('AI Travel Planner')
@ApiBearerAuth('access-token')
@Controller('ai/itinerary')
export class AiPlannerController {
  constructor(private readonly aiPlannerService: AiPlannerService) {}

  @Post('generate')
  @HttpCode(HttpStatus.ACCEPTED)
  @ResponseMessage('Itinerary generation started')
  @ApiOperation({ summary: 'Start asynchronous AI itinerary generation (HTTP 202)' })
  generate(
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateAiItineraryDto,
  ) {
    return this.aiPlannerService.startGeneration(userId, dto);
  }

  @Get('jobs/:jobId')
  @ResponseMessage('Generation status retrieved')
  @ApiOperation({ summary: 'Check AI itinerary generation job status and result' })
  getJobStatus(
    @CurrentUser('id') userId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.aiPlannerService.getJobStatus(userId, jobId);
  }

  @Post('preview')
  @ResponseMessage('Itinerary preview generated')
  @ApiOperation({ summary: 'Generate a synchronous AI itinerary preview' })
  preview(
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateAiItineraryDto,
  ) {
    return this.aiPlannerService.preview(userId, dto);
  }

  @Post(':id/regenerate')
  @ResponseMessage('Itinerary regenerated successfully')
  @ApiOperation({ summary: 'Regenerate an existing AI itinerary job' })
  regenerate(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.aiPlannerService.regenerate(userId, id);
  }

  @Post(':id/modify')
  @ResponseMessage('Itinerary modified successfully')
  @ApiOperation({ summary: 'Modify an AI itinerary with natural-language instructions' })
  modify(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: ModifyAiItineraryDto,
  ) {
    return this.aiPlannerService.modify(userId, id, dto);
  }

  @Post(':id/save')
  @ResponseMessage('AI itinerary saved as trip successfully')
  @ApiOperation({ summary: 'Save an approved AI itinerary as a Trip' })
  save(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: SaveAiItineraryDto,
  ) {
    return this.aiPlannerService.saveToTrip(userId, id, dto);
  }
}
