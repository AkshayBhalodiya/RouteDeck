import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
  ArrayMaxSize,
  ArrayNotEmpty,
  ValidateNested,
} from 'class-validator';
import { HH_MM } from '../../places/dto/places.dto';
import { ItineraryItemType } from '../../../common/enums';

export class CreateItineraryDayDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  dayNumber: number;

  @ApiPropertyOptional({ example: '2027-01-10', description: 'Must be within the trip dates' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiProperty({ example: 'Explore North Goa' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ example: 'Beaches and sunset dinner' })
  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateItineraryDayDto extends PartialType(CreateItineraryDayDto) {}

export class EstimatedCostDto {
  @ApiProperty({ example: 0 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

export class CreateItineraryItemDto {
  @ApiProperty({ example: 'day-uuid' })
  @IsString()
  @IsNotEmpty()
  dayId: string;

  @ApiPropertyOptional({
    enum: ItineraryItemType,
    example: ItineraryItemType.PLACE,
    description: 'Defaults to PLACE when placeId is given, otherwise CUSTOM',
  })
  @IsOptional()
  @IsEnum(ItineraryItemType)
  type?: ItineraryItemType;

  @ApiPropertyOptional({
    example: 'place-uuid',
    description:
      'With only placeId, the server fills name, latitude/longitude, locationName (address) and durationMinutes from the place',
  })
  @IsOptional()
  @IsString()
  placeId?: string;

  @ApiPropertyOptional({ example: 'Baga Beach', description: 'Required unless placeId is given' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 'Visit the beach' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '09:00', description: "HH:mm in the place's local time" })
  @IsOptional()
  @Matches(HH_MM, { message: 'startTime must be in HH:mm format' })
  startTime?: string;

  @ApiPropertyOptional({ example: '11:00', description: 'HH:mm, later than startTime' })
  @IsOptional()
  @Matches(HH_MM, { message: 'endTime must be in HH:mm format' })
  endTime?: string;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;

  @ApiPropertyOptional({ example: 'North Goa' })
  @IsOptional()
  @IsString()
  locationName?: string;

  @ApiPropertyOptional({ example: 15.5553 })
  @IsOptional()
  @IsNumber()
  latitude?: number;

  @ApiPropertyOptional({ example: 73.7517 })
  @IsOptional()
  @IsNumber()
  longitude?: number;

  @ApiPropertyOptional({ example: 'Carry sunscreen' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: EstimatedCostDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EstimatedCostDto)
  estimatedCost?: EstimatedCostDto;

  @ApiPropertyOptional({ example: 1, description: 'Position in the day (1 = first). Defaults to last.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalBookingRef?: string;
}

/** dayId + order move the item to another day and/or position. */
export class UpdateItineraryItemDto extends PartialType(
  CreateItineraryItemDto,
) {}

export class ItineraryMoveDto {
  @ApiProperty({ example: 'item-uuid' })
  @IsString()
  @IsNotEmpty()
  itemId: string;

  @ApiProperty({ example: 'day-uuid' })
  @IsString()
  @IsNotEmpty()
  dayId: string;

  @ApiProperty({ example: 1, description: 'Position in the target day (1 = first)' })
  @IsInt()
  @Min(1)
  order: number;
}

/**
 * Either { dayId, itemIds } to set the order of one day, or
 * { moves: [{ itemId, dayId, order }] } to move items between days. Moves are applied in order.
 */
export class ReorderItineraryDto {
  @ApiPropertyOptional({ example: 'day-uuid' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  dayId?: string;

  @ApiPropertyOptional({ type: [String], example: ['item-uuid-2', 'item-uuid-1'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIds?: string[];

  @ApiPropertyOptional({ type: [ItineraryMoveDto] })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ItineraryMoveDto)
  moves?: ItineraryMoveDto[];
}
