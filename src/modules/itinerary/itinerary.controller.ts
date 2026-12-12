import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import {
  CreateItineraryDayDto,
  CreateItineraryItemDto,
  ReorderItineraryDto,
  UpdateItineraryDayDto,
  UpdateItineraryItemDto,
} from './dto/itinerary.dto';
import { ItineraryService } from './itinerary.service';

@ApiTags('Itinerary')
@ApiBearerAuth('access-token')
@Controller('trips/:id/itinerary')
export class ItineraryController {
  constructor(private readonly itineraryService: ItineraryService) {}

  @Get()
  @ResponseMessage('Itinerary retrieved successfully')
  @ApiOperation({ summary: 'Get full day-wise itinerary for a trip' })
  getItinerary(@CurrentUser('id') userId: string, @Param('id') tripId: string) {
    return this.itineraryService.getItinerary(userId, tripId);
  }

  @Post('days')
  @ResponseMessage('Itinerary day added successfully')
  @ApiOperation({ summary: 'Add a day to trip itinerary' })
  addDay(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: CreateItineraryDayDto,
  ) {
    return this.itineraryService.addDay(userId, tripId, dto);
  }

  @Put('days/:dayId')
  @ResponseMessage('Itinerary day updated successfully')
  @ApiOperation({ summary: 'Update an itinerary day' })
  updateDay(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('dayId') dayId: string,
    @Body() dto: UpdateItineraryDayDto,
  ) {
    return this.itineraryService.updateDay(userId, tripId, dayId, dto);
  }

  @Delete('days/:dayId')
  @ResponseMessage('Itinerary day deleted successfully')
  @ApiOperation({ summary: 'Delete an itinerary day and its items' })
  deleteDay(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('dayId') dayId: string,
  ) {
    return this.itineraryService.deleteDay(userId, tripId, dayId);
  }

  @Post('items')
  @ResponseMessage('Itinerary item added successfully')
  @ApiOperation({ summary: 'Add an activity/item to an itinerary day' })
  addItem(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: CreateItineraryItemDto,
  ) {
    return this.itineraryService.addItem(userId, tripId, dto);
  }

  @Put('items/:itemId')
  @ResponseMessage('Itinerary item updated successfully')
  @ApiOperation({ summary: 'Update an itinerary item' })
  updateItem(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateItineraryItemDto,
  ) {
    return this.itineraryService.updateItem(userId, tripId, itemId, dto);
  }

  @Delete('items/:itemId')
  @ResponseMessage('Itinerary item deleted successfully')
  @ApiOperation({ summary: 'Delete an itinerary item' })
  deleteItem(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.itineraryService.deleteItem(userId, tripId, itemId);
  }

  @Patch('reorder')
  @ResponseMessage('Itinerary reordered successfully')
  @ApiOperation({ summary: 'Reorder items within an itinerary day' })
  reorder(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: ReorderItineraryDto,
  ) {
    return this.itineraryService.reorder(userId, tripId, dto);
  }
}
