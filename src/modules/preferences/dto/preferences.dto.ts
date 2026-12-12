import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { BudgetPreference, TravelPace } from '../../../common/enums';

export class UpdatePreferencesDto {
  @ApiPropertyOptional({ example: 'IN', description: 'ISO 3166-1 alpha-2 country code' })
  @IsOptional()
  @IsString()
  @Length(2, 2)
  @Matches(/^[A-Za-z]{2}$/)
  homeCountry?: string | null;

  @ApiPropertyOptional({ example: 'INR', description: 'ISO 4217 currency code' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  @Matches(/^[A-Za-z]{3}$/)
  preferredCurrency?: string;

  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @IsString()
  preferredLanguage?: string;

  @ApiPropertyOptional({ example: ['ADVENTURE', 'CULTURE'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  travelStyle?: string[];

  @ApiPropertyOptional({ enum: BudgetPreference, example: BudgetPreference.MODERATE })
  @IsOptional()
  @IsEnum(BudgetPreference)
  budgetPreference?: BudgetPreference;

  @ApiPropertyOptional({ example: ['BEACHES', 'TREKKING'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  preferredActivities?: string[];

  @ApiPropertyOptional({ example: ['BOUTIQUE_HOTEL'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accommodationPreferences?: string[];

  @ApiPropertyOptional({ example: ['VEGETARIAN'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dietaryPreferences?: string[];

  @ApiPropertyOptional({ example: ['WHEELCHAIR_ACCESSIBLE'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accessibilityPreferences?: string[];

  @ApiPropertyOptional({ enum: TravelPace, example: TravelPace.BALANCED })
  @IsOptional()
  @IsEnum(TravelPace)
  travelPace?: TravelPace;
}
