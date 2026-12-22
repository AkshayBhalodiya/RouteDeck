import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { TravelMode, TripStatus } from '../../../common/enums';

export class TripBudgetDto {
  @ApiProperty({ example: 30000 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A booked ticket: when it arrives at (or leaves) the destination, in local time. */
export class TravelTicketDto {
  @ApiProperty({ enum: TravelMode, example: TravelMode.TRAIN })
  @IsEnum(TravelMode)
  mode: TravelMode;

  @ApiProperty({ example: '07:40', description: 'Local time at the destination, HH:mm (24-hour).' })
  @Matches(HHMM, { message: 'time must be HH:mm (24-hour)' })
  time: string;

  @ApiPropertyOptional({ example: 'PNR 4512367890', description: 'Ticket, PNR or flight number, shown on the plan.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;
}

/**
 * When the trip starts and ends on the ground. The planner starts day 1 after the arrival
 * (or at startTime when nothing is booked) and ends the last day in time for the departure.
 */
export class TripTravelDto {
  @ApiPropertyOptional({
    example: '10:00',
    description: 'When the traveller is ready to start on day 1, HH:mm. Used when no arrival ticket is given.',
  })
  @IsOptional()
  @Matches(HHMM, { message: 'startTime must be HH:mm (24-hour)' })
  startTime?: string;

  @ApiPropertyOptional({ type: TravelTicketDto, description: 'Booked ticket that arrives on the first day.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => TravelTicketDto)
  arrival?: TravelTicketDto;

  @ApiPropertyOptional({ type: TravelTicketDto, description: 'Booked ticket that leaves on the last day.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => TravelTicketDto)
  departure?: TravelTicketDto;
}

export class CreateTripDto {
  @ApiProperty({ example: 'Goa Vacation' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'destination-uuid' })
  @IsString()
  @IsNotEmpty()
  destinationId: string;

  @ApiProperty({ example: '2027-01-10' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2027-01-15' })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional({ type: TripBudgetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TripBudgetDto)
  budget?: TripBudgetDto;

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  travelersCount?: number;

  @ApiPropertyOptional({ example: 'Family vacation' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ type: TripTravelDto, description: 'Start time and booked tickets; the planner plans around them.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => TripTravelDto)
  travel?: TripTravelDto;
}

export class UpdateTripDto {
  @ApiPropertyOptional({ example: 'Goa Family Vacation' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: '2027-01-10' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2027-01-16' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ example: 'Updated trip description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  travelersCount?: number;

  @ApiPropertyOptional({
    type: TripTravelDto,
    nullable: true,
    description: 'Replaces the start time and booked tickets; null clears them. Run auto-plan again to re-plan around them.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => TripTravelDto)
  travel?: TripTravelDto | null;
}

export class UpdateTripStatusDto {
  @ApiProperty({ enum: TripStatus, example: TripStatus.UPCOMING })
  @IsEnum(TripStatus)
  status: TripStatus;
}

export class ListTripsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: TripStatus })
  @IsOptional()
  @IsEnum(TripStatus)
  status?: TripStatus;
}
