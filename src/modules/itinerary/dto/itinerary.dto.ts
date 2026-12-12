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
  Min,
  ValidateNested,
} from 'class-validator';
import { ItineraryItemType } from '../../../common/enums';

export class CreateItineraryDayDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  dayNumber: number;

  @ApiPropertyOptional({ example: '2027-01-10' })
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

  @ApiProperty({ enum: ItineraryItemType, example: ItineraryItemType.PLACE })
  @IsEnum(ItineraryItemType)
  type: ItineraryItemType;

  @ApiPropertyOptional({ example: 'place-uuid' })
  @IsOptional()
  @IsString()
  placeId?: string;

  @ApiProperty({ example: 'Baga Beach' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'Visit the beach' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @IsString()
  startTime?: string;

  @ApiPropertyOptional({ example: '11:00' })
  @IsOptional()
  @IsString()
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

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalBookingRef?: string;
}

export class UpdateItineraryItemDto extends PartialType(
  CreateItineraryItemDto,
) {}

export class ReorderItineraryDto {
  @ApiProperty({ example: 'day-uuid' })
  @IsString()
  @IsNotEmpty()
  dayId: string;

  @ApiProperty({ type: [String], example: ['item-uuid-2', 'item-uuid-1'] })
  @IsArray()
  @IsString({ each: true })
  itemIds: string[];
}
