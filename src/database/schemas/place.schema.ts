import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { EntityStatus, PlaceCategory } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type PlaceDocument = Place & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'places' })
export class Place {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  destinationId: string;

  @Prop({ type: String, required: true, trim: true, index: true })
  name: string;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  slug: string;

  @Prop({
    type: String,
    enum: PlaceCategory,
    required: true,
    index: true,
  })
  category: PlaceCategory;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: String, default: null })
  address: string | null;

  @Prop({ type: Number, required: true })
  latitude: number;

  @Prop({ type: Number, required: true })
  longitude: number;

  @Prop({
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point',
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: [0, 0],
    },
  })
  location: { type: 'Point'; coordinates: [number, number] };

  @Prop({ type: [String], default: [] })
  images: string[];

  @Prop({ type: Number, default: null, min: 0, max: 5 })
  rating: number | null;

  @Prop({ type: Number, default: 60 })
  estimatedVisitMinutes: number;

  @Prop({ type: Object, default: null })
  openingHours: Record<string, any> | null;

  @Prop({ type: String, default: null })
  website: string | null;

  @Prop({ type: String, default: null })
  contactInfo: string | null;

  @Prop({ type: String, default: null })
  provider: string | null;

  @Prop({ type: String, default: null })
  providerPlaceId: string | null;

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

export const PlaceSchema = SchemaFactory.createForClass(Place);
PlaceSchema.index({ location: '2dsphere' });
PlaceSchema.index({ name: 'text', description: 'text' });

// Fields that places no longer have. Older documents may still store them
// (until `npm run migrate:remove-place-ticket-fields` is run), so keep them
// out of every API response.
export const REMOVED_PLACE_FIELDS = ['ticketRequired', 'ticketPrice', 'localCurrency'];
for (const key of ['toJSON', 'toObject'] as const) {
  const base = baseSchemaOptions[key] as any;
  PlaceSchema.set(key, {
    ...base,
    transform: (doc: any, ret: any, opts: any) => {
      const out = base.transform(doc, ret, opts);
      REMOVED_PLACE_FIELDS.forEach((f) => delete out[f]);
      return out;
    },
  });
}

PlaceSchema.pre('save', function (next) {
  if (
    typeof this.longitude === 'number' &&
    typeof this.latitude === 'number'
  ) {
    this.location = {
      type: 'Point',
      coordinates: [this.longitude, this.latitude],
    };
  }
  next();
});
