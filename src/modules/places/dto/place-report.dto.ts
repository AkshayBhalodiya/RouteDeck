import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PlaceReportStatus, PlaceReportType } from '../../../common/enums';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreatePlaceReportDto {
  @ApiProperty({ enum: PlaceReportType, example: PlaceReportType.WRONG_HOURS })
  @IsEnum(PlaceReportType, { message: `type must be one of: ${Object.values(PlaceReportType).join(', ')}` })
  type: PlaceReportType;

  @ApiPropertyOptional({ description: 'What is wrong. Required when type is OTHER.', maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  message?: string;
}

export class ListPlaceReportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PlaceReportStatus })
  @IsOptional()
  @IsEnum(PlaceReportStatus)
  status?: PlaceReportStatus;

  @ApiPropertyOptional({ enum: PlaceReportType })
  @IsOptional()
  @IsEnum(PlaceReportType)
  type?: PlaceReportType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  placeId?: string;
}

export class PlaceReportsSummaryQueryDto {
  @ApiPropertyOptional({ enum: PlaceReportStatus, default: PlaceReportStatus.OPEN, description: 'Count reports by type in this status' })
  @IsOptional()
  @IsEnum(PlaceReportStatus)
  status?: PlaceReportStatus;
}

export class UpdatePlaceReportDto {
  @ApiProperty({ enum: [PlaceReportStatus.OPEN, PlaceReportStatus.RESOLVED, PlaceReportStatus.DISMISSED] })
  @IsIn(Object.values(PlaceReportStatus))
  status: PlaceReportStatus;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  adminNote?: string;
}
