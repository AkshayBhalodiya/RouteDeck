import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, ResponseMessage } from '../../common/decorators';
import { AUTO_FILL_TARGET, DestinationDiscoveryService } from './destination-discovery.service';
import { DestinationsService } from './destinations.service';
import {
  DiscoverDestinationDto,
  ListDestinationsQueryDto,
  LookupDestinationsQueryDto,
} from './dto/destinations.dto';

@ApiTags('Destinations')
@Controller('destinations')
export class DestinationsController {
  constructor(
    private readonly destinationsService: DestinationsService,
    private readonly discovery: DestinationDiscoveryService,
  ) {}

  @Public()
  @Get()
  @ResponseMessage('Destinations retrieved successfully')
  @ApiOperation({ summary: 'List active destinations with pagination and filters' })
  list(@Query() query: ListDestinationsQueryDto) {
    return this.destinationsService.list(query, false);
  }

  @Public()
  @Get('featured')
  @ResponseMessage('Featured destinations retrieved successfully')
  @ApiOperation({ summary: 'Get featured destinations' })
  featured() {
    return this.destinationsService.featured();
  }

  @Public()
  @Get('popular')
  @ResponseMessage('Popular destinations retrieved successfully')
  @ApiOperation({ summary: 'Get popular destinations' })
  popular() {
    return this.destinationsService.popular();
  }

  @Public()
  @Get('search')
  @ResponseMessage('Destinations search completed')
  @ApiOperation({ summary: 'Search destinations by keyword' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  search(
    @Query('q') q = '',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.destinationsService.search(
      q,
      Math.max(1, parseInt(page, 10) || 1),
      Math.min(100, Math.max(1, parseInt(limit, 10) || 20)),
    );
  }

  // Signed-in users only, with an hourly limit: each call can use Geoapify credits.
  @Get('lookup')
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @ResponseMessage('Destination matches')
  @ApiOperation({
    summary:
      'When search finds no destination: towns, cities, regions and countries on the map that match. Each says if we already have it (existingId). Nothing is saved',
  })
  lookup(@Query() query: LookupDestinationsQueryDto) {
    return this.discovery.search(query.q);
  }

  // Open to guests too, limited per IP: picking a map match must not need an account.
  @Public()
  @Post('discover')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @ResponseMessage('Destination ready')
  @ApiOperation({
    summary:
      'Adds a map match (from search suggestions or lookup) as a destination, or returns the one we have. Returns at once without places; then call POST destinations/:id/auto-fill until autoFill.done. Live at once, tagged auto-added for admin review',
  })
  discover(@CurrentUser('id') userId: string | undefined, @Body() dto: DiscoverDestinationDto) {
    return this.discovery.discover(dto.q, dto.placeId, userId);
  }

  @Public()
  @Post(':id/auto-fill')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 3_600_000 } })
  @ResponseMessage('Places added')
  @ApiOperation({
    summary: `Adds the next few well-known places (up to ${AUTO_FILL_TARGET} in all) to a destination that search added. Each call works about 6 seconds; call again until done. Does nothing for other destinations`,
  })
  autoFill(@Param('id') id: string) {
    return this.discovery.fillPublic(id);
  }

  @Public()
  @Post(':id/cities')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 3_600_000 } })
  @ResponseMessage('Cities of the state')
  @ApiOperation({
    summary:
      'A state\'s cities. The first call for a state finds the cities travellers visit (map towns ranked by Wikivoyage and Wikipedia, free) and adds them; later calls just list them. Call when citiesStatus.done is false',
  })
  cities(@Param('id') id: string) {
    return this.discovery.fillCities(id);
  }

  @Public()
  @Get(':id/cities/search')
  @Throttle({ default: { limit: 120, ttl: 3_600_000 } })
  @ResponseMessage('Cities found')
  @ApiOperation({
    summary: 'Towns of a state matching q, to add to a state trip: the state\'s cities we have, then towns on the map we don\'t have yet (placeId, destinationId null). Nothing is saved',
  })
  @ApiQuery({ name: 'q', required: true })
  searchCities(@Param('id') id: string, @Query('q') q: string) {
    return this.discovery.searchStateCities(id, q);
  }

  @Public()
  @Post(':id/cities/add')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @ResponseMessage('City added')
  @ApiOperation({
    summary:
      'Adds a town from cities/search (q and placeId) to the state: created as an auto-added city of the state, live at once, or the one we have. Then call POST destinations/:cityId/auto-fill until autoFill.done for its places',
  })
  addCity(@CurrentUser('id') userId: string | undefined, @Param('id') id: string, @Body() dto: DiscoverDestinationDto) {
    return this.discovery.addStateCity(id, dto.q, dto.placeId, userId);
  }

  @Public()
  @Get(':id')
  @ResponseMessage('Destination retrieved successfully')
  @ApiOperation({ summary: 'Get destination details and related places' })
  async getById(@Param('id') id: string): Promise<any> {
    const dest = await this.destinationsService.getById(id);
    this.destinationsService.countView(id).catch(() => undefined);
    return dest;
  }
}
