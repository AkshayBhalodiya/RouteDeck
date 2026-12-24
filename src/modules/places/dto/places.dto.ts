import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { SeasonDto, TimeRangeDto } from '../../../common/dto/best-time.dto';
import {
  PlaceCategory,
  PlaceFacility,
  PlaceStatus,
  PlaceTag,
  TimeOfDay,
  WeekDay,
} from '../../../common/enums';

/** Master data codes (categories, tags, facilities): UPPER_SNAKE_CASE. */
export const MASTER_CODE = /^[A-Z][A-Z0-9_]{1,49}$/;

/** + country code and 8-15 digits in total; spaces, dashes, dots and brackets allowed between them. */
export const PHONE_PATTERN = /^\+(?=(?:[\s().-]*\d){8,15}[\s().-]*$)[\d\s().-]+$/;

/** Links the app opens: https only, with a real host. */
export const HTTPS_URL = { protocols: ['https'], require_protocol: true, require_valid_protocol: true };

export const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts `a,b` as well as repeated query params (`?tags=a&tags=b`). */
const toList = ({ value }: { value: any }) =>
  value === undefined || value === null || value === ''
    ? undefined
    : (Array.isArray(value) ? value : String(value).split(','))
        .map((v) => String(v).trim().toUpperCase())
        .filter(Boolean);

const toBool = ({ value }: { value: any }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

export const PLACE_SORTS = ['rating', 'popularity', 'distance'] as const;
export type PlaceSort = (typeof PLACE_SORTS)[number];

export class ListPlacesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  destinationId?: string;

  @ApiPropertyOptional({ example: PlaceCategory.BEACH, description: 'A category value from GET /meta/place-enums' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(MASTER_CODE, { message: 'category must be a category value from /meta/place-enums' })
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({
    description: 'Comma-separated tags; places with ANY of them match',
    example: 'HISTORY,PHOTOGRAPHY',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @Matches(MASTER_CODE, { each: true, message: 'each tag must be a tag value from /meta/place-enums' })
  tags?: string[];

  @ApiPropertyOptional({ description: 'true = free entry only, false = paid entry only' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  isFree?: boolean;

  @ApiPropertyOptional({ enum: WeekDay, description: 'Only places with opening hours on this weekday' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsEnum(WeekDay)
  openOn?: WeekDay;

  @ApiPropertyOptional({ description: 'Only places that can be visited within N minutes (visitDuration.minMinutes <= N)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxDurationMinutes?: number;

  @ApiPropertyOptional({ enum: PLACE_SORTS, default: 'rating' })
  @IsOptional()
  @IsIn(PLACE_SORTS)
  sort?: PlaceSort;

  @ApiPropertyOptional({ description: 'Required for sort=distance; adds distanceKm to results' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ description: 'Required for sort=distance; adds distanceKm to results' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;
}

export class NearbyPlacesQueryDto {
  @ApiProperty({ example: 15.2993 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;

  @ApiProperty({ example: 74.124 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;

  @ApiPropertyOptional({ example: 10, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(500)
  radiusKm?: number = 10;

  @ApiPropertyOptional({ example: PlaceCategory.BEACH })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(MASTER_CODE, { message: 'category must be a category value from /meta/place-enums' })
  category?: string;
}

// ==================== Nested place objects ====================

export class PlaceMediaDto {
  @ApiProperty({ example: 'https://cdn.example.com/agra-fort-gate.jpg' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  url: string;

  @ApiPropertyOptional({ example: 'Main gate' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  caption?: string;

  @ApiProperty({ example: '© Jane Doe, CC BY 4.0', description: 'Required: photographer and/or licence' })
  @IsString()
  @IsNotEmpty({ message: 'credit is required: add the photographer or licence for every photo' })
  @MaxLength(300)
  credit: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isCover?: boolean;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional({
    enum: ['wikipedia'],
    description: 'Set on free photos added by themselves from Wikipedia / Wikimedia Commons. Your own photos (no source) replace them.',
  })
  @IsOptional()
  @IsIn(['wikipedia'], { message: 'source must be "wikipedia" or left out' })
  source?: 'wikipedia';

  @ApiPropertyOptional({ example: 'https://commons.wikimedia.org/wiki/File:City_Palace.jpg', description: 'Where the photo comes from (credit link)' })
  @IsOptional()
  @IsUrl(HTTPS_URL, { message: 'media sourceUrl must be a full https:// link' })
  @MaxLength(2000)
  sourceUrl?: string;

  @ApiPropertyOptional({ example: 'https://creativecommons.org/licenses/by-sa/4.0', description: 'Link to the photo licence' })
  @IsOptional()
  @IsUrl(HTTPS_URL, { message: 'media licenseUrl must be a full https:// link' })
  @MaxLength(2000)
  licenseUrl?: string;
}

export class OpeningPeriodDto {
  @ApiProperty({ example: '06:00' })
  @Matches(HH_MM, { message: 'open must be in HH:mm format' })
  open: string;

  @ApiProperty({ example: '18:00', description: 'May be earlier than open for periods past midnight' })
  @Matches(HH_MM, { message: 'close must be in HH:mm format' })
  close: string;
}

export class WeeklyHoursDto {
  @ApiProperty({ enum: WeekDay })
  @IsEnum(WeekDay)
  day: WeekDay;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  closed?: boolean;

  @ApiPropertyOptional({ type: [OpeningPeriodDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => OpeningPeriodDto)
  periods?: OpeningPeriodDto[];
}

export class SpecialDayDto {
  @ApiProperty({ example: '2027-01-26' })
  @Matches(DATE_YMD, { message: 'date must be in YYYY-MM-DD format' })
  date: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  closed?: boolean;

  @ApiPropertyOptional({ type: [OpeningPeriodDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => OpeningPeriodDto)
  periods?: OpeningPeriodDto[];

  @ApiPropertyOptional({ example: 'Republic Day' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class OpeningHoursDto {
  @ApiPropertyOptional({ example: 'Asia/Kolkata', description: "Defaults to the destination's timezone" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ type: [WeeklyHoursDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WeeklyHoursDto)
  weekly?: WeeklyHoursDto[];

  @ApiPropertyOptional({ type: [SpecialDayDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(366)
  @ValidateNested({ each: true })
  @Type(() => SpecialDayDto)
  specialDays?: SpecialDayDto[];

  @ApiPropertyOptional({ example: 'Last entry 30 min before closing' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class EntryPriceDto {
  @ApiProperty({ example: 'Indian adult' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label: string;

  @ApiProperty({ example: 50 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

export class EntryFeeDto {
  @ApiPropertyOptional({ example: false, description: 'Defaults to true when every price is 0' })
  @IsOptional()
  @IsBoolean()
  isFree?: boolean;

  @ApiPropertyOptional({ type: [EntryPriceDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => EntryPriceDto)
  prices?: EntryPriceDto[];

  @ApiPropertyOptional({ example: 'Camera fee ₹25' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class VisitDurationDto {
  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  minMinutes?: number;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxMinutes?: number;
}

export class BestTimeToVisitDto extends SeasonDto {
  @ApiPropertyOptional({ enum: TimeOfDay, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(TimeOfDay, { each: true })
  timeOfDay?: TimeOfDay[];

  @ApiPropertyOptional({ type: [TimeRangeDto], description: 'Busiest hours (local time): most crowds' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TimeRangeDto)
  busyHours?: TimeRangeDto[];

  @ApiPropertyOptional({ type: [TimeRangeDto], description: 'Quietest hours (local time): fewest crowds' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TimeRangeDto)
  quietHours?: TimeRangeDto[];

  @ApiPropertyOptional({ enum: WeekDay, isArray: true, description: 'Most crowded days' })
  @IsOptional()
  @IsArray()
  @IsEnum(WeekDay, { each: true })
  busyDays?: WeekDay[];

  @ApiPropertyOptional({ example: 'Tour groups arrive around 11:00' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  crowdNote?: string;
}

export class ContactInfoDto {
  @ApiPropertyOptional({ example: '+91 562 222 6431', description: 'International format: + country code, then 7-14 more digits' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(PHONE_PATTERN, {
    message: 'phone must be in international format, e.g. +91 562 222 6431 (+ country code, 8-15 digits)',
  })
  phone?: string;

  @ApiPropertyOptional({ example: 'info@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'https://example.com', description: 'https only' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @IsUrl(HTTPS_URL, { message: 'contactInfo.website must be a full https:// link' })
  website?: string;
}

// ==================== Create / update ====================

export class CreatePlaceDto {
  @ApiProperty({ example: 'destination-uuid' })
  @IsString()
  @IsNotEmpty()
  destinationId: string;

  @ApiProperty({ example: 'Baga Beach' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'baga-beach' })
  @IsString()
  @IsNotEmpty()
  slug: string;

  @ApiProperty({ example: PlaceCategory.BEACH, description: 'An active category value from GET /meta/place-enums' })
  @Matches(MASTER_CODE, { message: 'category must be a category value from /meta/place-enums' })
  category: string;

  @ApiPropertyOptional({ example: 'Popular beach in North Goa' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '17th-century Mughal fort on the Yamuna' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  shortDescription?: string;

  @ApiPropertyOptional({ example: 'Baga, North Goa, India' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiProperty({ example: 15.5553 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;

  @ApiProperty({ example: 73.7517 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;

  @ApiPropertyOptional({ type: [String], description: 'Legacy image URLs; prefer media' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({ type: [PlaceMediaDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PlaceMediaDto)
  media?: PlaceMediaDto[];

  @ApiPropertyOptional({ example: 4.4 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ example: 1240 })
  @IsOptional()
  @IsInt()
  @Min(0)
  reviewCount?: number;

  @ApiPropertyOptional({ type: OpeningHoursDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OpeningHoursDto)
  openingHours?: OpeningHoursDto;

  @ApiPropertyOptional({ type: EntryFeeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntryFeeDto)
  entryFee?: EntryFeeDto;

  @ApiPropertyOptional({ type: VisitDurationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => VisitDurationDto)
  visitDuration?: VisitDurationDto;

  @ApiPropertyOptional({ type: BestTimeToVisitDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BestTimeToVisitDto)
  bestTimeToVisit?: BestTimeToVisitDto;

  @ApiPropertyOptional({ type: [String], example: [PlaceTag.HISTORY], description: 'Active tag values from GET /meta/place-enums' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Matches(MASTER_CODE, { each: true, message: 'each tag must be a tag value from /meta/place-enums' })
  tags?: string[];

  @ApiPropertyOptional({ type: [String], example: [PlaceFacility.PARKING], description: 'Active facility values from GET /meta/place-enums' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Matches(MASTER_CODE, { each: true, message: 'each facility must be a facility value from /meta/place-enums' })
  facilities?: string[];

  @ApiPropertyOptional({ type: [String], example: ['Buy tickets online to skip the queue'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  tips?: string[];

  @ApiPropertyOptional({ type: [String], example: ['No drones'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  rules?: string[];

  @ApiPropertyOptional({ description: 'Legacy; prefer contactInfo.website. https only' })
  @IsOptional()
  @IsString()
  @IsUrl(HTTPS_URL, { message: 'website must be a full https:// link' })
  website?: string;

  @ApiPropertyOptional({ type: ContactInfoDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContactInfoDto)
  contactInfo?: ContactInfoDto;

  @ApiPropertyOptional({ example: 'https://tickets.example.com/agra-fort', description: 'https only' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @IsUrl(HTTPS_URL, { message: 'bookingUrl must be a full https:// link' })
  bookingUrl?: string;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00Z' })
  @IsOptional()
  @IsDateString()
  lastVerifiedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerPlaceId?: string;

  @ApiPropertyOptional({
    enum: PlaceStatus,
    default: PlaceStatus.ACTIVE,
    description: 'INACTIVE hides the place from all public endpoints',
  })
  @IsOptional()
  @IsEnum(PlaceStatus)
  status?: PlaceStatus;

  @ApiPropertyOptional({ example: 'Closed for restoration till 15 Jan' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  statusNote?: string;
}

export class UpdatePlaceDto extends PartialType(CreatePlaceDto) {}
