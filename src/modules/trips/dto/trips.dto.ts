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
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { TripStatus } from '../../../common/enums';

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
