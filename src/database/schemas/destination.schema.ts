import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { DestinationType, EntityStatus } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type DestinationDocument = Destination & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'destinations' })
export class Destination {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, trim: true, index: true })
  name: string;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  slug: string;

  @Prop({
    type: String,
    enum: DestinationType,
    required: true,
    index: true,
  })
  type: DestinationType;

  @Prop({ type: String, required: true, uppercase: true, maxlength: 2, index: true })
  countryCode: string;

  @Prop({ type: String, default: null, index: true })
  parentDestinationId: string | null;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: Number, required: true })
  latitude: number;

  @Prop({ type: Number, required: true })
  longitude: number;

  @Prop({ type: String, required: true, default: 'UTC' })
  timezone: string;

  @Prop({ type: String, required: true, uppercase: true, maxlength: 3, default: 'USD' })
  localCurrency: string;

  @Prop({ type: String, default: null })
  imageUrl: string | null;

  @Prop({ type: [String], default: [] })
  images: string[];

  /** { months, peakMonths, avoidMonths, avoidReason, note } (months 1-12) */
  @Prop({ type: Object, default: null })
  bestTimeToVisit: Record<string, any> | null;

  @Prop({ type: Number, default: 0, index: true })
  popularityScore: number;

  @Prop({ type: Boolean, default: false, index: true })
  featured: boolean;

  @Prop({
    type: String,
    enum: EntityStatus,
    default: EntityStatus.ACTIVE,
    index: true,
  })
  status: EntityStatus;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DestinationSchema = SchemaFactory.createForClass(Destination);
DestinationSchema.index({ name: 'text', description: 'text' });
