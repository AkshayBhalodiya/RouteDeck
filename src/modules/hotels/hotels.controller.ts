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
import { HotelsIntegrationService } from '../../integrations/hotels/hotels-integration.service';
import { SearchHotelsDto } from './dto/hotels.dto';

@ApiTags('Hotels')
@ApiBearerAuth('access-token')
@Controller('hotels')
export class HotelsController {
  constructor(
    @InjectModel(SearchSession.name)
    private readonly sessionModel: Model<SearchSessionDocument>,
    private readonly hotelsIntegration: HotelsIntegrationService,
  ) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Hotel search completed')
  @ApiOperation({ summary: 'Search hotels through configured provider' })
  async search(
    @CurrentUser('id') userId: string,
    @Body() dto: SearchHotelsDto,
  ) {
    const res = await this.hotelsIntegration.searchHotels(dto);
    const session = await this.sessionModel.create({
      userId,
      kind: 'HOTEL',
      provider: res.provider,
      query: dto,
      results: res.hotels,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    return {
      searchId: session._id,
      provider: res.provider,
      providerConfigured: res.providerConfigured,
      hotels: res.hotels,
    };
  }

  @Get('search/:searchId')
  @ResponseMessage('Hotel search results retrieved')
  @ApiOperation({ summary: 'Retrieve previous hotel search session' })
  async getSearch(
    @CurrentUser('id') userId: string,
    @Param('searchId') searchId: string,
  ) {
    const session = await this.sessionModel
      .findOne({ _id: searchId, userId, kind: 'HOTEL' })
      .exec();
    if (!session) throw new NotFoundException('Hotel search session not found');
    return {
      searchId: session._id,
      provider: session.provider,
      hotels: session.results,
    };
  }

  @Get(':providerHotelId')
  @ResponseMessage('Hotel details retrieved')
  @ApiOperation({ summary: 'Get hotel details by providerHotelId' })
  async getHotel(
    @CurrentUser('id') userId: string,
    @Param('providerHotelId') providerHotelId: string,
  ) {
    const session = await this.sessionModel
      .findOne({
        userId,
        kind: 'HOTEL',
        'results.providerHotelId': providerHotelId,
      })
      .exec();
    const hotel = session?.results.find(
      (h: any) => h.providerHotelId === providerHotelId,
    );
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }
}
