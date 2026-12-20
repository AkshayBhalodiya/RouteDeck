import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Public, ResponseMessage, Roles } from '../../common/decorators';
import { UserRole } from '../../common/enums';
import {
  CreatePlaceReportDto,
  ListPlaceReportsQueryDto,
  PlaceReportsSummaryQueryDto,
  UpdatePlaceReportDto,
} from './dto/place-report.dto';
import { PlaceReportsService } from './place-reports.service';
import {
  ListPlacesQueryDto,
  NearbyPlacesQueryDto,
} from './dto/places.dto';
import { PlacesService } from './places.service';

@ApiTags('Places')
@Controller()
export class PlacesController {
  constructor(
    private readonly placesService: PlacesService,
    private readonly reportsService: PlaceReportsService,
  ) {}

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

  @Post('places/:id/reports')
  @HttpCode(201)
  @ApiBearerAuth('access-token')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @ResponseMessage('Thanks! Your report was sent')
  @ApiOperation({ summary: 'Report wrong information about a place (login required, rate limited)' })
  report(
    @CurrentUser('id') userId: string,
    @Param('id') placeId: string,
    @Body() dto: CreatePlaceReportDto,
  ) {
    return this.reportsService.create(userId, placeId, dto);
  }
}

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN, UserRole.EDITOR)
@Controller('admin/place-reports')
export class AdminPlaceReportsController {
  constructor(private readonly reportsService: PlaceReportsService) {}

  @Get()
  @ResponseMessage('Place reports retrieved successfully')
  @ApiOperation({ summary: 'List place reports' })
  list(@Query() query: ListPlaceReportsQueryDto) {
    return this.reportsService.list(query);
  }

  @Get('summary')
  @ResponseMessage('Place report counts retrieved')
  @ApiOperation({ summary: 'Report counts per status, and per type for one status (OPEN by default)' })
  summary(@Query() query: PlaceReportsSummaryQueryDto) {
    return this.reportsService.summary(query.status);
  }

  @Patch(':reportId')
  @ResponseMessage('Place report updated')
  @ApiOperation({ summary: 'Resolve, dismiss or reopen a place report. Audited on the place (Admin, Editor)' })
  update(
    @CurrentUser('id') actorId: string,
    @Param('reportId') reportId: string,
    @Body() dto: UpdatePlaceReportDto,
  ) {
    return this.reportsService.update(reportId, dto, actorId);
  }
}
