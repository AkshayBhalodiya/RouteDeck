import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { TripStatus } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type TripDocument = Trip & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trips' })
export class Trip {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  ownerId: string;

  @Prop({ type: String, required: true, index: true })
  destinationId: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: String, required: true })
  startDate: string; // YYYY-MM-DD

  @Prop({ type: String, required: true })
  endDate: string; // YYYY-MM-DD

  @Prop({ type: Number, default: 0, min: 0 })
  budgetAmount: number;

  @Prop({ type: String, default: 'USD', uppercase: true, maxlength: 3 })
  budgetCurrency: string;

  @Prop({ type: Number, default: 1, min: 1 })
  travelersCount: number;

  @Prop({
    type: String,
    enum: TripStatus,
    default: TripStatus.PLANNING,
    index: true,
  })
  status: TripStatus;

  @Prop({ type: Date, default: null, index: true })
  deletedAt: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TripSchema = SchemaFactory.createForClass(Trip);
