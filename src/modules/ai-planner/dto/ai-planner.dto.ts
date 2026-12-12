import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
import { TravelPace } from '../../../common/enums';

export class AiBudgetDto {
  @ApiProperty({ example: 30000 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

export class GenerateAiItineraryDto {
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

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  travelersCount?: number = 1;

  @ApiPropertyOptional({ type: AiBudgetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AiBudgetDto)
  budget?: AiBudgetDto;

  @ApiPropertyOptional({ example: ['BEACH', 'ADVENTURE', 'FOOD'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  travelStyle?: string[] = [];

  @ApiPropertyOptional({ enum: TravelPace, default: TravelPace.BALANCED })
  @IsOptional()
  @IsEnum(TravelPace)
  travelPace?: TravelPace = TravelPace.BALANCED;

  @ApiPropertyOptional({
    example: 'Include popular beaches and local restaurants.',
  })
  @IsOptional()
  @IsString()
  additionalInstructions?: string;
}

export class ModifyAiItineraryDto {
  @ApiProperty({ example: 'Make day 2 less busy and add one adventure activity.' })
  @IsString()
  @IsNotEmpty()
  instruction: string;
}

export class SaveAiItineraryDto {
  @ApiPropertyOptional({ example: 'My AI Goa Trip' })
  @IsOptional()
  @IsString()
  tripName?: string;
}
