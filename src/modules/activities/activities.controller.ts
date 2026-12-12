import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Model } from 'mongoose';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import {
  SearchSession,
  SearchSessionDocument,
} from '../../database/schemas/search-session.schema';
import { ActivitiesIntegrationService } from '../../integrations/activities/activities-integration.service';
import { SearchActivitiesDto } from './dto/activities.dto';

@ApiTags('Activities & Experiences')
@ApiBearerAuth('access-token')
@Controller('activities')
export class ActivitiesController {
  constructor(
    @InjectModel(SearchSession.name)
    private readonly sessionModel: Model<SearchSessionDocument>,
    private readonly activitiesIntegration: ActivitiesIntegrationService,
  ) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Activity search completed')
  @ApiOperation({ summary: 'Search activities and experiences' })
  async search(
    @CurrentUser('id') userId: string,
    @Body() dto: SearchActivitiesDto,
  ) {
    const res = await this.activitiesIntegration.searchActivities(dto);
    const session = await this.sessionModel.create({
      userId,
      kind: 'ACTIVITY',
      provider: res.provider,
      query: dto,
      results: res.activities,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    return {
      searchId: session._id,
      provider: res.provider,
      providerConfigured: res.providerConfigured,
      activities: res.activities,
    };
  }

  @Get('search/:searchId')
  @ResponseMessage('Activity search results retrieved')
  @ApiOperation({ summary: 'Retrieve previous activity search session' })
  async getSearch(
    @CurrentUser('id') userId: string,
    @Param('searchId') searchId: string,
  ) {
    const session = await this.sessionModel
      .findOne({ _id: searchId, userId, kind: 'ACTIVITY' })
      .exec();
    if (!session) {
      throw new NotFoundException('Activity search session not found');
    }
    return {
      searchId: session._id,
      provider: session.provider,
      activities: session.results,
    };
  }

  @Get(':providerActivityId')
  @ResponseMessage('Activity details retrieved')
  @ApiOperation({ summary: 'Get activity details by providerActivityId' })
  async getActivity(
    @CurrentUser('id') userId: string,
    @Param('providerActivityId') providerActivityId: string,
  ) {
    const session = await this.sessionModel
      .findOne({
        userId,
        kind: 'ACTIVITY',
        'results.providerActivityId': providerActivityId,
      })
      .exec();
    const activity = session?.results.find(
      (a: any) => a.providerActivityId === providerActivityId,
    );
    if (!activity) throw new NotFoundException('Activity not found');
    return activity;
  }
}
