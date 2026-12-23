import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Season advice by month (1 = January). Used for destinations and places.
 * - months: best months to go
 * - peakMonths: busiest months (most crowds, highest prices)
 * - avoidMonths: months not to go, with avoidReason (e.g. "Monsoon, boats stop")
 */
export class SeasonDto {
  @ApiPropertyOptional({ example: [10, 11, 12, 1, 2, 3], description: 'Best months to go (1-12)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(12, { each: true })
  months?: number[];

  @ApiPropertyOptional({ example: [12, 1], description: 'Busiest months: most crowds, highest prices (1-12)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(12, { each: true })
  peakMonths?: number[];

  @ApiPropertyOptional({ example: [5, 6], description: 'Months not to go (1-12). Cannot also be a best month.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(12, { each: true })
  avoidMonths?: number[];

  @ApiPropertyOptional({ example: 'Very hot, often above 42°C' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  avoidReason?: string;

  @ApiPropertyOptional({ example: 'Cool and dry in winter' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** A time range in local time, 'HH:mm'. */
export class TimeRangeDto {
  @ApiProperty({ example: '10:00' })
  @Matches(HH_MM, { message: 'from must be in HH:mm format' })
  from: string;

  @ApiProperty({ example: '13:00' })
  @Matches(HH_MM, { message: 'to must be in HH:mm format' })
  to: string;
}

/** Sorted, de-duplicated months; undefined stays undefined. */
export function cleanMonths(list: number[] | undefined): number[] | undefined {
  return list ? [...new Set(list)].sort((a, b) => a - b) : list;
}

/** Problems a SeasonDto can have beyond field validation. */
export function seasonErrors(s: SeasonDto | undefined | null, prefix: string): { field: string; message: string }[] {
  if (!s) return [];
  const best = new Set(s.months || []);
  const clash = (s.avoidMonths || []).filter((m) => best.has(m));
  return clash.length
    ? [{ field: `${prefix}.avoidMonths`, message: `month ${clash.join(', ')} is both a best month and a month to avoid` }]
    : [];
}
