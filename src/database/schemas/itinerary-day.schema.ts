import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type ItineraryDayDocument = ItineraryDay & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'itinerary_days' })
export class ItineraryDay {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: Number, required: true, min: 1 })
  dayNumber: number;

  @Prop({ type: String, default: null })
  date: string | null;

  @Prop({ type: String, required: true, trim: true })
  title: string;

  @Prop({ type: String, default: '' })
  description: string;

  /** A state trip: the city this day is spent in. */
  @Prop({ type: String, default: null })
  destinationId?: string | null;

  @Prop({ type: String, default: null })
  cityName?: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ItineraryDaySchema = SchemaFactory.createForClass(ItineraryDay);
ItineraryDaySchema.index({ tripId: 1, dayNumber: 1 }, { unique: true });
