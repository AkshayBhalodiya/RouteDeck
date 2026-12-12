import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public, ResponseMessage } from '../../common/decorators';
import { SearchService } from './search.service';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Public()
  @Get()
  @ResponseMessage('Search completed successfully')
  @ApiOperation({ summary: 'Unified search across destinations and places' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'type', required: false, enum: ['ALL', 'DESTINATION', 'PLACE'] })
  @ApiQuery({ name: 'country', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  search(
    @Query('q') q?: string,
    @Query('type') type?: 'ALL' | 'DESTINATION' | 'PLACE',
    @Query('country') country?: string,
    @Query('category') category?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.searchService.unifiedSearch({
      q,
      type,
      country,
      category,
      page: Math.max(1, parseInt(page, 10) || 1),
      limit: Math.min(100, Math.max(1, parseInt(limit, 10) || 20)),
    });
  }

  @Public()
  @Get('suggestions')
  @ResponseMessage('Search suggestions retrieved successfully')
  @ApiOperation({ summary: 'Get autocomplete search suggestions' })
  @ApiQuery({ name: 'q', required: true })
  suggestions(@Query('q') q = '') {
    return this.searchService.suggestions(q);
  }
}
