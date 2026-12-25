import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SeasonDto } from '../../../common/dto/best-time.dto';
import { DestinationType, EntityStatus } from '../../../common/enums';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListDestinationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'IN' })
  @IsOptional()
  @IsString()
  country?: string;

  @ApiPropertyOptional({ enum: DestinationType })
  @IsOptional()
  @IsEnum(DestinationType)
  type?: DestinationType;

  @ApiPropertyOptional({ example: 'goa' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ description: 'Only destinations inside this one (the cities of a state)' })
  @IsOptional()
  @IsString()
  parentId?: string;
}

export class CreateDestinationDto {
  @ApiProperty({ example: 'Goa' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'goa' })
  @IsString()
  @IsNotEmpty()
  slug: string;

  @ApiProperty({ enum: DestinationType, example: DestinationType.STATE })
  @IsEnum(DestinationType)
  type: DestinationType;

  @ApiProperty({ example: 'IN' })
  @IsString()
  @Length(2, 2)
  @Matches(/^[A-Za-z]{2}$/, { message: 'countryCode must be a 2-letter ISO country code such as IN (not a phone code)' })
  countryCode: string;

  @ApiPropertyOptional({ example: null })
  @IsOptional()
  @IsString()
  parentDestinationId?: string | null;

  @ApiPropertyOptional({ example: 'Popular coastal destination in India' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 15.2993 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;

  @ApiProperty({ example: 74.124 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;

  @ApiProperty({ example: 'Asia/Kolkata' })
  @IsString()
  @IsNotEmpty()
  timezone: string;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  localCurrency: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/goa.jpg' })
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({
    type: SeasonDto,
    nullable: true,
    description: 'When to go: best months, busiest (peak) months, months to avoid and why. null clears it.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeasonDto)
  bestTimeToVisit?: SeasonDto | null;

  @ApiPropertyOptional({ example: 95 })
  @IsOptional()
  @IsNumber()
  popularityScore?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @ApiPropertyOptional({ enum: EntityStatus, default: EntityStatus.ACTIVE })
  @IsOptional()
  @IsEnum(EntityStatus)
  status?: EntityStatus;
}

export class UpdateDestinationDto extends PartialType(CreateDestinationDto) {}

export class LookupDestinationsQueryDto {
  @ApiProperty({ example: 'Jaisalmer', description: 'What the user typed in search' })
  @IsString()
  @Length(2, 100)
  q: string;
}

export class DiscoverDestinationDto {
  @ApiProperty({ example: 'Jaisalmer', description: 'The same text that was sent to destinations/lookup' })
  @IsString()
  @Length(2, 100)
  q: string;

  @ApiProperty({ description: 'placeId of the lookup result the user picked' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 300)
  placeId: string;
}
