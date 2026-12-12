import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ExpenseCategory, TripRole } from '../../common/enums';
import { subtractAmounts, sumAmounts } from '../../common/utils/money.util';
import {
  TripExpense,
  TripExpenseDocument,
} from '../../database/schemas/trip-expense.schema';
import { TripAccessService } from '../trips/trip-access.service';
import {
  CreateExpenseDto,
  SetTripBudgetDto,
  UpdateExpenseDto,
} from './dto/budget.dto';

@Injectable()
export class BudgetService {
  constructor(
    @InjectModel(TripExpense.name)
    private readonly expenseModel: Model<TripExpenseDocument>,
    private readonly tripAccess: TripAccessService,
  ) {}

  async getBudgetSummary(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId);

    const expenses = await this.expenseModel.find({ tripId }).exec();
    const totalSpent = sumAmounts(expenses.map((e) => e.amount));
    const remainingBudget = subtractAmounts(trip.budgetAmount, totalSpent);

    const byCategory = new Map<ExpenseCategory, number[]>();
    for (const exp of expenses) {
      const list = byCategory.get(exp.category) || [];
      list.push(exp.amount);
      byCategory.set(exp.category, list);
    }

    const categoryBreakdown = Array.from(byCategory.entries()).map(
      ([category, amounts]) => ({
        category,
        amount: sumAmounts(amounts),
      }),
    );

    return {
      totalBudget: trip.budgetAmount,
      totalSpent,
      remainingBudget,
      currency: trip.budgetCurrency,
      categoryBreakdown,
    };
  }

  async setBudget(userId: string, tripId: string, dto: SetTripBudgetDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    trip.budgetAmount = dto.amount;
    trip.budgetCurrency = dto.currency.toUpperCase();
    await trip.save();

    return this.getBudgetSummary(userId, tripId);
  }

  async listExpenses(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);
    const expenses = await this.expenseModel
      .find({ tripId })
      .sort({ expenseDate: -1, createdAt: -1 })
      .exec();
    return expenses.map((e) => e.toJSON());
  }

  async addExpense(userId: string, tripId: string, dto: CreateExpenseDto) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const expense = await this.expenseModel.create({
      tripId,
      title: dto.title.trim(),
      category: dto.category,
      amount: dto.amount,
      currency: dto.currency.toUpperCase(),
      expenseDate: dto.expenseDate,
      paidBy: dto.paidBy || userId,
      notes: dto.notes || '',
      createdBy: userId,
    });

    return expense.toJSON();
  }

  async updateExpense(
    userId: string,
    tripId: string,
    expenseId: string,
    dto: UpdateExpenseDto,
  ) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const update: Record<string, any> = { ...dto };
    if (update.title) update.title = update.title.trim();
    if (update.currency) update.currency = update.currency.toUpperCase();

    const updated = await this.expenseModel
      .findOneAndUpdate({ _id: expenseId, tripId }, update, { new: true })
      .exec();
    if (!updated) {
      throw new NotFoundException('Expense not found');
    }
    return updated.toJSON();
  }

  async deleteExpense(userId: string, tripId: string, expenseId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const deleted = await this.expenseModel
      .findOneAndDelete({ _id: expenseId, tripId })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Expense not found');
    }
    return null;
  }
}
