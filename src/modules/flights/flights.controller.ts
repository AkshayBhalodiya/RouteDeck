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
import { FlightsIntegrationService } from '../../integrations/flights/flights-integration.service';
import { SearchFlightsDto } from './dto/flights.dto';

@ApiTags('Flights')
@ApiBearerAuth('access-token')
@Controller('flights')
export class FlightsController {
  constructor(
    @InjectModel(SearchSession.name)
    private readonly sessionModel: Model<SearchSessionDocument>,
    private readonly flightsIntegration: FlightsIntegrationService,
  ) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Flight search completed')
  @ApiOperation({ summary: 'Search flights through configured provider' })
  async search(
    @CurrentUser('id') userId: string,
    @Body() dto: SearchFlightsDto,
  ) {
    const res = await this.flightsIntegration.searchFlights(dto);
    const session = await this.sessionModel.create({
      userId,
      kind: 'FLIGHT',
      provider: res.provider,
      query: dto,
      results: res.offers,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    return {
      searchId: session._id,
      provider: res.provider,
      providerConfigured: res.providerConfigured,
      offers: res.offers,
    };
  }

  @Get('search/:searchId')
  @ResponseMessage('Flight search results retrieved')
  @ApiOperation({ summary: 'Retrieve previous flight search session' })
  async getSearch(
    @CurrentUser('id') userId: string,
    @Param('searchId') searchId: string,
  ) {
    const session = await this.sessionModel
      .findOne({ _id: searchId, userId, kind: 'FLIGHT' })
      .exec();
    if (!session) throw new NotFoundException('Flight search session not found');
    return {
      searchId: session._id,
      provider: session.provider,
      offers: session.results,
    };
  }

  @Get('details/:offerId')
  @ResponseMessage('Flight offer details retrieved')
  @ApiOperation({ summary: 'Get flight offer details by offerId' })
  async getOffer(
    @CurrentUser('id') userId: string,
    @Param('offerId') offerId: string,
  ) {
    const session = await this.sessionModel
      .findOne({ userId, kind: 'FLIGHT', 'results.id': offerId })
      .exec();
    const offer = session?.results.find((o: any) => o.id === offerId);
    if (!offer) throw new NotFoundException('Flight offer not found');
    return offer;
  }
}
