import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { MasterDataKind } from '../../../database/schemas/master-data.schema';

/** Codes are UPPER_SNAKE_CASE, as stored on places. */
export const MASTER_VALUE_PATTERN = /^[A-Z][A-Z0-9_]{1,49}$/;

export class CreateMasterDataDto {
  @ApiProperty({ enum: MasterDataKind })
  @IsEnum(MasterDataKind)
  kind: MasterDataKind;

  @ApiPropertyOptional({
    example: 'STREET_FOOD',
    description: 'UPPER_SNAKE_CASE code. Generated from the label when empty. Cannot be changed later',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(MASTER_VALUE_PATTERN, {
    message: 'value must be 2-50 characters: capital letters, digits and _ (e.g. STREET_FOOD)',
  })
  value?: string;

  @ApiProperty({ example: 'Street food' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  label: string;

  @ApiPropertyOptional({ example: '🍢', description: 'Emoji or icon name' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateMasterDataDto {
  @ApiPropertyOptional({ example: 'Street food' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  label?: string;

  @ApiPropertyOptional({ example: '🍢', description: 'Emoji or icon name; empty string clears it' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class ListMasterDataQueryDto {
  @ApiPropertyOptional({ enum: MasterDataKind })
  @IsOptional()
  @IsEnum(MasterDataKind)
  kind?: MasterDataKind;

  @ApiPropertyOptional({ description: 'Include how many places use each value' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  withUsage?: boolean;
}
