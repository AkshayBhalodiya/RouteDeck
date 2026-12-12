import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';

export class SearchHotelsDto {
  @ApiProperty({ example: 'destination-uuid' })
  @IsString()
  @IsNotEmpty()
  destinationId: string;

  @ApiProperty({ example: '2027-01-10' })
  @IsDateString()
  checkIn: string;

  @ApiProperty({ example: '2027-01-15' })
  @IsDateString()
  checkOut: string;

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  adults?: number = 1;

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  rooms?: number = 1;

  @ApiPropertyOptional({ example: 'INR' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string = 'USD';
}
