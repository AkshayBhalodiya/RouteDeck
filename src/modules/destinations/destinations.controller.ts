import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public, ResponseMessage } from '../../common/decorators';
import { DestinationsService } from './destinations.service';
import { ListDestinationsQueryDto } from './dto/destinations.dto';

@ApiTags('Destinations')
@Controller('destinations')
export class DestinationsController {
  constructor(private readonly destinationsService: DestinationsService) {}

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

  @Public()
  @Get(':id')
  @ResponseMessage('Destination retrieved successfully')
  @ApiOperation({ summary: 'Get destination details and related places' })
  getById(@Param('id') id: string): Promise<any> {
    return this.destinationsService.getById(id);
  }
}
