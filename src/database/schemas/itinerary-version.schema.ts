import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type ItineraryVersionDocument = ItineraryVersion & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'itinerary_versions' })
export class ItineraryVersion {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  aiJobId: string;

  @Prop({ type: String, default: null, index: true })
  tripId: string | null;

  @Prop({ type: Number, required: true })
  versionNumber: number;

  @Prop({ type: String, default: '' })
  instruction: string;

  @Prop({ type: Object, required: true })
  snapshot: Record<string, any>;

  @Prop({ type: String, required: true })
  createdBy: string;

  createdAt?: Date;
}

export const ItineraryVersionSchema =
  SchemaFactory.createForClass(ItineraryVersion);
