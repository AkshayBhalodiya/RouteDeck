import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import {
  CreateTripDto,
  ListTripsQueryDto,
  UpdateTripDto,
  UpdateTripStatusDto,
} from './dto/trips.dto';
import { TripsService } from './trips.service';

@ApiTags('Trips')
@ApiBearerAuth('access-token')
@Controller('trips')
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Post()
  @ResponseMessage('Trip created successfully')
  @ApiOperation({ summary: 'Create a new trip' })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateTripDto) {
    return this.tripsService.create(userId, dto);
  }

  @Get()
  @ResponseMessage('Trips retrieved successfully')
  @ApiOperation({ summary: 'List trips accessible by the current user' })
  list(
    @CurrentUser('id') userId: string,
    @Query() query: ListTripsQueryDto,
  ) {
    return this.tripsService.list(userId, query);
  }

  @Get(':id')
  @ResponseMessage('Trip retrieved successfully')
  @ApiOperation({ summary: 'Get trip details' })
  getById(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.tripsService.getById(userId, id);
  }

  @Put(':id')
  @ResponseMessage('Trip updated successfully')
  @ApiOperation({ summary: 'Update trip details' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateTripDto,
  ) {
    return this.tripsService.update(userId, id, dto);
  }

  @Patch(':id/status')
  @ResponseMessage('Trip status updated successfully')
  @ApiOperation({ summary: 'Update trip status' })
  updateStatus(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateTripStatusDto,
  ) {
    return this.tripsService.updateStatus(userId, id, dto);
  }

  @Delete(':id')
  @ResponseMessage('Trip deleted successfully')
  @ApiOperation({ summary: 'Soft-delete a trip (Owner only)' })
  remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.tripsService.remove(userId, id);
  }

  @Post(':id/archive')
  @ResponseMessage('Trip archived successfully')
  @ApiOperation({ summary: 'Archive a trip (Owner only)' })
  archive(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.tripsService.archive(userId, id);
  }

  @Post(':id/duplicate')
  @ResponseMessage('Trip duplicated successfully')
  @ApiOperation({ summary: 'Duplicate a trip and its itinerary' })
  duplicate(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.tripsService.duplicate(userId, id);
  }
}
