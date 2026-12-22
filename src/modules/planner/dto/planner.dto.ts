import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TravelPace } from '../../../common/enums';
import { TripBudgetDto, TripTravelDto } from '../../trips/dto/trips.dto';

/** Traveller preferences. Anything left out comes from the user's saved preferences. */
export class PlanPreferencesDto {
  @ApiPropertyOptional({
    example: ['HISTORY', 'PHOTOGRAPHY'],
    type: [String],
    description:
      'Interests: HISTORY, NATURE, ADVENTURE, SHOPPING, FOOD, NIGHTLIFE, PHOTOGRAPHY, RELAXATION, CULTURE, SPIRITUAL, BEACH, or any place category / tag value. Default: saved travel style and activities.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  interests?: string[];

  @ApiPropertyOptional({ enum: TravelPace, description: 'Default: saved travel pace, else BALANCED.' })
  @IsOptional()
  @IsEnum(TravelPace)
  pace?: TravelPace;

  @ApiPropertyOptional({ example: 2, description: 'Adults (entry prices are counted per person). Default: travelersCount, else 1.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  adults?: number;

  @ApiPropertyOptional({ example: 0, description: 'Children: kid-friendly places rank higher, child prices are used when listed.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  children?: number;

  @ApiPropertyOptional({
    type: TripTravelDto,
    description:
      'Start time on day 1 and booked tickets. Day 1 starts after the arrival (plus time to get to the stay), the last day ends in time for the departure, and both tickets are added as stops. Saved on the trip. Auto-plan uses the trip\'s saved travel when this is left out.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => TripTravelDto)
  travel?: TripTravelDto;
}

export class PlanTripDto extends PlanPreferencesDto {
  @ApiProperty({ example: 'destination-uuid' })
  @IsString()
  @IsNotEmpty()
  destinationId: string;

  @ApiProperty({ example: '2027-01-10' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2027-01-12' })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional({ example: 'Udaipur getaway', description: 'Default: "<destination> trip".' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 2, description: 'Used for adults when adults is not given.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  travelersCount?: number;

  @ApiPropertyOptional({ type: TripBudgetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TripBudgetDto)
  budget?: TripBudgetDto;
}

export class AutoPlanDto extends PlanPreferencesDto {
  @ApiPropertyOptional({
    default: false,
    description: 'Required when the itinerary already has stops: its days and stops are deleted and planned again.',
  })
  @IsOptional()
  @IsBoolean()
  replace?: boolean;
}
