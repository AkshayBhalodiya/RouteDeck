import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import { CreateTripNoteDto, UpdateTripNoteDto } from './dto/trip-notes.dto';
import { TripNotesService } from './trip-notes.service';

@ApiTags('Trip Notes')
@ApiBearerAuth('access-token')
@Controller('trips/:id/notes')
export class TripNotesController {
  constructor(private readonly tripNotesService: TripNotesService) {}

  @Get()
  @ResponseMessage('Notes retrieved successfully')
  @ApiOperation({ summary: 'List shared and own private notes for a trip' })
  list(@CurrentUser('id') userId: string, @Param('id') tripId: string) {
    return this.tripNotesService.list(userId, tripId);
  }

  @Post()
  @ResponseMessage('Note created successfully')
  @ApiOperation({ summary: 'Add a note to a trip' })
  create(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: CreateTripNoteDto,
  ) {
    return this.tripNotesService.create(userId, tripId, dto);
  }

  @Put(':noteId')
  @ResponseMessage('Note updated successfully')
  @ApiOperation({ summary: 'Update a trip note' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('noteId') noteId: string,
    @Body() dto: UpdateTripNoteDto,
  ) {
    return this.tripNotesService.update(userId, tripId, noteId, dto);
  }

  @Delete(':noteId')
  @ResponseMessage('Note deleted successfully')
  @ApiOperation({ summary: 'Delete a trip note' })
  remove(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('noteId') noteId: string,
  ) {
    return this.tripNotesService.remove(userId, tripId, noteId);
  }
}
