import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { SavedItemType } from '../../../common/enums';

export class SaveItemDto {
  @ApiProperty({ enum: SavedItemType, example: SavedItemType.DESTINATION })
  @IsEnum(SavedItemType)
  itemType: SavedItemType;

  @ApiProperty({ example: 'uuid' })
  @IsString()
  @IsNotEmpty()
  itemId: string;
}
