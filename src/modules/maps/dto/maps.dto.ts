import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { TravelMode } from '../../../common/enums';

export class LatLngDto {
  @ApiProperty({ example: 15.5553 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;

  @ApiProperty({ example: 73.7517 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;
}

export class DirectionsDto {
  @ApiProperty({ type: LatLngDto })
  @ValidateNested()
  @Type(() => LatLngDto)
  origin: LatLngDto;

  @ApiProperty({ type: LatLngDto })
  @ValidateNested()
  @Type(() => LatLngDto)
  destination: LatLngDto;

  @ApiPropertyOptional({ enum: TravelMode, default: TravelMode.DRIVING })
  @IsOptional()
  @IsEnum(TravelMode)
  travelMode?: TravelMode = TravelMode.DRIVING;
}

export class OptimizeRouteDto {
  @ApiProperty({ type: [LatLngDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LatLngDto)
  waypoints: LatLngDto[];

  @ApiPropertyOptional({ enum: TravelMode, default: TravelMode.DRIVING })
  @IsOptional()
  @IsEnum(TravelMode)
  travelMode?: TravelMode = TravelMode.DRIVING;
}

export class GeocodeQueryDto {
  @ApiProperty({ example: 'Goa, India' })
  @IsString()
  @IsNotEmpty()
  address: string;
}
