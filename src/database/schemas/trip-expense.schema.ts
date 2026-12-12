import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { ExpenseCategory } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type TripExpenseDocument = TripExpense & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trip_expenses' })
export class TripExpense {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: String, required: true, trim: true })
  title: string;

  @Prop({
    type: String,
    enum: ExpenseCategory,
    required: true,
    index: true,
  })
  category: ExpenseCategory;

  @Prop({ type: Number, required: true, min: 0 })
  amount: number;

  @Prop({ type: String, required: true, uppercase: true, maxlength: 3 })
  currency: string;

  @Prop({ type: String, required: true })
  expenseDate: string;

  @Prop({ type: String, required: true })
  paidBy: string;

  @Prop({ type: String, default: '' })
  notes: string;

  @Prop({ type: String, required: true })
  createdBy: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TripExpenseSchema = SchemaFactory.createForClass(TripExpense);
