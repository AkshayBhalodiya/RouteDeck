import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public, ResponseMessage } from '../../common/decorators';
import {
  ListPlacesQueryDto,
  NearbyPlacesQueryDto,
} from './dto/places.dto';
import { PlacesService } from './places.service';

@ApiTags('Places')
@Controller()
export class PlacesController {
  constructor(private readonly placesService: PlacesService) {}

  @Public()
  @Get('places')
  @ResponseMessage('Places retrieved successfully')
  @ApiOperation({ summary: 'List places and attractions with pagination' })
  list(@Query() query: ListPlacesQueryDto) {
    return this.placesService.list(query, false);
  }

  @Public()
  @Get('places/search')
  @ResponseMessage('Places search completed')
  @ApiOperation({ summary: 'Search places by keyword, category, and destination' })
  search(@Query() query: ListPlacesQueryDto) {
    return this.placesService.search(query);
  }

  @Public()
  @Get('places/nearby')
  @ResponseMessage('Nearby places retrieved successfully')
  @ApiOperation({ summary: 'Find places near a latitude/longitude' })
  nearby(@Query() query: NearbyPlacesQueryDto) {
    return this.placesService.nearby(query);
  }

  @Public()
  @Get('places/:id')
  @ResponseMessage('Place retrieved successfully')
  @ApiOperation({ summary: 'Get place details' })
  getById(@Param('id') id: string) {
    return this.placesService.getById(id);
  }

  @Public()
  @Get('destinations/:id/places')
  @ResponseMessage('Destination places retrieved successfully')
  @ApiOperation({ summary: 'List places belonging to a destination' })
  listByDestination(
    @Param('id') destinationId: string,
    @Query() query: ListPlacesQueryDto,
  ) {
    return this.placesService.listByDestination(destinationId, query);
  }
}
