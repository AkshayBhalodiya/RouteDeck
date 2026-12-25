import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { FeedbackStatus, FeedbackType } from '../../../common/enums';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const FEEDBACK_MESSAGE_MAX = 2000;

export class CreateFeedbackDto {
  @ApiProperty({ enum: FeedbackType, example: FeedbackType.SUGGESTION })
  @IsEnum(FeedbackType, { message: `type must be one of: ${Object.values(FeedbackType).join(', ')}` })
  type: FeedbackType;

  @ApiProperty({ minLength: 3, maxLength: FEEDBACK_MESSAGE_MAX, example: 'Please add a dark mode' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'message must be at least 3 characters' })
  @MaxLength(FEEDBACK_MESSAGE_MAX)
  message: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'How the app feels overall' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ maxLength: 100, description: 'Where in the app it was sent from', example: 'profile' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  screen?: string;

  @ApiPropertyOptional({ maxLength: 50, example: '1.0.0 (1)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  appVersion?: string;

  @ApiPropertyOptional({ maxLength: 100, example: 'Android 15 · Pixel 8' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  device?: string;
}

export class ListFeedbackQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: FeedbackStatus })
  @IsOptional()
  @IsEnum(FeedbackStatus)
  status?: FeedbackStatus;

  @ApiPropertyOptional({ enum: FeedbackType })
  @IsOptional()
  @IsEnum(FeedbackType)
  type?: FeedbackType;
}

export class FeedbackSummaryQueryDto {
  @ApiPropertyOptional({ enum: FeedbackStatus, default: FeedbackStatus.NEW, description: 'Count feedback by type in this status' })
  @IsOptional()
  @IsEnum(FeedbackStatus)
  status?: FeedbackStatus;
}

export class UpdateFeedbackDto {
  @ApiProperty({ enum: FeedbackStatus })
  @IsIn(Object.values(FeedbackStatus))
  status: FeedbackStatus;

  @ApiPropertyOptional({ maxLength: 1000, description: 'Staff-only note' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  adminNote?: string;
}
