import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { SaveItemDto } from './dto/saved-items.dto';
import { SavedItemsService } from './saved-items.service';

@ApiTags('Saved Items')
@ApiBearerAuth('access-token')
@Controller('users/me/saved')
export class SavedItemsController {
  constructor(private readonly savedItemsService: SavedItemsService) {}

  @Get()
  @ResponseMessage('Saved items retrieved successfully')
  @ApiOperation({ summary: 'Get saved destinations and places' })
  list(
    @CurrentUser('id') userId: string,
    @Query() query: PaginationQueryDto,
  ): Promise<any> {
    return this.savedItemsService.list(userId, query.page, query.limit);
  }

  @Post()
  @ResponseMessage('Item saved successfully')
  @ApiOperation({ summary: 'Save a destination or place' })
  save(@CurrentUser('id') userId: string, @Body() dto: SaveItemDto) {
    return this.savedItemsService.save(userId, dto);
  }

  @Delete(':savedItemId')
  @ResponseMessage('Saved item removed successfully')
  @ApiOperation({ summary: 'Remove a saved item' })
  remove(
    @CurrentUser('id') userId: string,
    @Param('savedItemId') savedItemId: string,
  ) {
    return this.savedItemsService.remove(userId, savedItemId);
  }
}
