import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { ItineraryItemType } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type ItineraryItemDocument = ItineraryItem & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'itinerary_items' })
export class ItineraryItem {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: String, required: true, index: true })
  itineraryDayId: string;

  @Prop({ type: String, default: null })
  placeId: string | null;

  @Prop({
    type: String,
    enum: ItineraryItemType,
    default: ItineraryItemType.CUSTOM,
  })
  type: ItineraryItemType;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: String, default: null })
  startTime: string | null;

  @Prop({ type: String, default: null })
  endTime: string | null;

  @Prop({ type: Number, default: null })
  durationMinutes: number | null;

  @Prop({ type: String, default: null })
  locationName: string | null;

  @Prop({ type: Number, default: null })
  latitude: number | null;

  @Prop({ type: Number, default: null })
  longitude: number | null;

  @Prop({ type: String, default: '' })
  notes: string;

  @Prop({ type: Number, default: 0, min: 0 })
  estimatedCost: number;

  @Prop({ type: String, default: 'USD', uppercase: true, maxlength: 3 })
  currency: string;

  @Prop({ type: Number, default: 1 })
  displayOrder: number;

  @Prop({ type: String, default: null })
  externalBookingRef: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ItineraryItemSchema = SchemaFactory.createForClass(ItineraryItem);
