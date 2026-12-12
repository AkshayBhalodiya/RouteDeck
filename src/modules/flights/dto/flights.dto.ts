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

export class SearchFlightsDto {
  @ApiProperty({ example: 'AMD' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 3)
  origin: string;

  @ApiProperty({ example: 'GOI' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 3)
  destination: string;

  @ApiProperty({ example: '2027-01-10' })
  @IsDateString()
  departureDate: string;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  adults?: number = 1;

  @ApiPropertyOptional({ example: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  children?: number = 0;

  @ApiPropertyOptional({ example: 'ECONOMY' })
  @IsOptional()
  @IsString()
  cabinClass?: string = 'ECONOMY';

  @ApiPropertyOptional({ example: 'INR' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string = 'USD';
}
