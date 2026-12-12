import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import { BudgetService } from './budget.service';
import {
  CreateExpenseDto,
  SetTripBudgetDto,
  UpdateExpenseDto,
} from './dto/budget.dto';

@ApiTags('Trip Budget & Expenses')
@ApiBearerAuth('access-token')
@Controller('trips/:id')
export class BudgetController {
  constructor(private readonly budgetService: BudgetService) {}

  @Get('budget')
  @ResponseMessage('Budget retrieved successfully')
  @ApiOperation({ summary: 'Get trip budget summary and category breakdown' })
  getBudget(@CurrentUser('id') userId: string, @Param('id') tripId: string) {
    return this.budgetService.getBudgetSummary(userId, tripId);
  }

  @Put('budget')
  @ResponseMessage('Budget updated successfully')
  @ApiOperation({ summary: 'Set or update total trip budget' })
  setBudget(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: SetTripBudgetDto,
  ) {
    return this.budgetService.setBudget(userId, tripId, dto);
  }

  @Get('expenses')
  @ResponseMessage('Expenses retrieved successfully')
  @ApiOperation({ summary: 'List all expenses for a trip' })
  listExpenses(@CurrentUser('id') userId: string, @Param('id') tripId: string) {
    return this.budgetService.listExpenses(userId, tripId);
  }

  @Post('expenses')
  @ResponseMessage('Expense added successfully')
  @ApiOperation({ summary: 'Add an expense to a trip' })
  addExpense(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: CreateExpenseDto,
  ) {
    return this.budgetService.addExpense(userId, tripId, dto);
  }

  @Put('expenses/:expenseId')
  @ResponseMessage('Expense updated successfully')
  @ApiOperation({ summary: 'Update a trip expense' })
  updateExpense(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('expenseId') expenseId: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.budgetService.updateExpense(userId, tripId, expenseId, dto);
  }

  @Delete('expenses/:expenseId')
  @ResponseMessage('Expense deleted successfully')
  @ApiOperation({ summary: 'Delete a trip expense' })
  deleteExpense(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('expenseId') expenseId: string,
  ) {
    return this.budgetService.deleteExpense(userId, tripId, expenseId);
  }
}
