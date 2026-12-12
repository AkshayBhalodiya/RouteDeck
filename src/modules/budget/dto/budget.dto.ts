import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';
import { ExpenseCategory } from '../../../common/enums';

export class SetTripBudgetDto {
  @ApiProperty({ example: 30000 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

export class CreateExpenseDto {
  @ApiProperty({ example: 'Hotel booking' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ enum: ExpenseCategory, example: ExpenseCategory.HOTEL })
  @IsEnum(ExpenseCategory)
  category: ExpenseCategory;

  @ApiProperty({ example: 8500 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({ example: 'INR' })
  @IsString()
  @Length(3, 3)
  currency: string;

  @ApiProperty({ example: '2027-01-10' })
  @IsDateString()
  expenseDate: string;

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  paidBy?: string;

  @ApiPropertyOptional({ example: 'Three nights' })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateExpenseDto extends PartialType(CreateExpenseDto) {}
