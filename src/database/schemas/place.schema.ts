import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { PlaceCategory, PlacePublishState, PlaceStatus } from '../../common/enums';
import { normalizePlaceOutput } from './place-normalize';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';
import { isStale, placeCompleteness } from '../../modules/places/place-quality';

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

  /** A CATEGORY value from the master data screens (built-in values are the PlaceCategory enum). */
  @Prop({
    type: String,
    required: true,
    index: true,
  })
  category: PlaceCategory | string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: String, default: undefined })
  shortDescription?: string;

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

  /** Legacy list of image URLs. Kept in sync with `media` for older app versions. */
  @Prop({ type: [String], default: [] })
  images: string[];

  /** [{ url, caption, credit, isCover, order }] */
  @Prop({ type: [Object], default: undefined })
  media?: Record<string, any>[];

  /** When the free-photo search last looked for a Wikipedia photo or credit. Never sent out. */
  @Prop({ type: Date, default: undefined, select: false })
  photoCheckedAt?: Date;

  @Prop({ type: Number, default: null, min: 0, max: 5 })
  rating: number | null;

  /** { timezone, weekly: [{ day, closed, periods: [{ open, close }] }], specialDays, note } */
  @Prop({ type: Object, default: null })
  openingHours: Record<string, any> | null;

  /** { isFree, prices: [{ label, amount, currency }], note } */
  @Prop({ type: Object, default: undefined })
  entryFee?: Record<string, any>;

  /** { minMinutes, maxMinutes } */
  @Prop({ type: Object, default: undefined })
  visitDuration?: Record<string, any>;

  /** { timeOfDay: TimeOfDay[], months: number[], note } */
  @Prop({ type: Object, default: undefined })
  bestTimeToVisit?: Record<string, any>;

  @Prop({ type: [String], default: undefined, index: true })
  tags?: string[];

  @Prop({ type: [String], default: undefined })
  facilities?: string[];

  @Prop({ type: [String], default: undefined })
  tips?: string[];

  @Prop({ type: [String], default: undefined })
  rules?: string[];

  @Prop({ type: String, default: null })
  website: string | null;

  /** { phone, email, website }. Older documents may hold a plain string. */
  @Prop({ type: Object, default: null })
  contactInfo: Record<string, any> | string | null;

  @Prop({ type: String, default: undefined })
  bookingUrl?: string;

  @Prop({ type: Number, default: undefined, min: 0, index: true })
  reviewCount?: number;

  @Prop({ type: Date, default: undefined, index: true })
  lastVerifiedAt?: Date;

  /** Admin user who last pressed "Mark as verified" (admin only). */
  @Prop({ type: String, default: undefined })
  lastVerifiedBy?: string;

  @Prop({ type: String, default: null })
  provider: string | null;

  @Prop({ type: String, default: null })
  providerPlaceId: string | null;

  @Prop({
    type: String,
    enum: PlaceStatus,
    default: PlaceStatus.ACTIVE,
    index: true,
  })
  status: PlaceStatus;

  @Prop({ type: String, default: undefined })
  statusNote?: string;

  // ----- Editorial workflow (admin only, never in public responses) -----

  /** No default on purpose: places stored before this field existed count as PUBLISHED. */
  @Prop({ type: String, enum: PlacePublishState, default: undefined, index: true })
  publishState?: PlacePublishState;

  @Prop({ type: Date, default: undefined })
  submittedAt?: Date;

  @Prop({ type: String, default: undefined })
  submittedBy?: string;

  @Prop({ type: Date, default: undefined })
  publishedAt?: Date;

  @Prop({ type: String, default: undefined })
  publishedBy?: string;

  /** Note from the admin who sent the place back to draft. */
  @Prop({ type: String, default: undefined })
  reviewNote?: string;

  @Prop({ type: String, default: undefined })
  createdBy?: string;

  @Prop({ type: String, default: undefined })
  updatedBy?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PlaceSchema = SchemaFactory.createForClass(Place);
PlaceSchema.index({ location: '2dsphere' });
PlaceSchema.index({ name: 'text', description: 'text' });
PlaceSchema.index({ 'entryFee.isFree': 1 });

// Fields that places no longer have. Older documents may still store them
// (until `npm run migrate:remove-place-fields` is run), so keep them out of
// every API response.
export const REMOVED_PLACE_FIELDS = [
  'ticketRequired',
  'ticketPrice',
  'localCurrency',
  'estimatedVisitMinutes',
];

/** Workflow fields: left out of toJSON (public API) and added back by `toAdminPlace`. */
export const ADMIN_ONLY_PLACE_FIELDS = [
  'publishState',
  'submittedAt',
  'submittedBy',
  'publishedAt',
  'publishedBy',
  'reviewNote',
  'createdBy',
  'updatedBy',
  'lastVerifiedBy',
] as const;
for (const key of ['toJSON', 'toObject'] as const) {
  const base = baseSchemaOptions[key] as any;
  PlaceSchema.set(key, {
    ...base,
    transform: (doc: any, ret: any, opts: any) => {
      const out = base.transform(doc, ret, opts);
      REMOVED_PLACE_FIELDS.forEach((f) => delete out[f]);
      if (key === 'toJSON') ADMIN_ONLY_PLACE_FIELDS.forEach((f) => delete out[f]);
      // API shape (legacy conversion, media/images sync) only for JSON output.
      return key === 'toJSON' ? normalizePlaceOutput(out) : out;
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

/** Place JSON for the admin console: the public shape plus the workflow fields. */
export function toAdminPlace(doc: PlaceDocument): Record<string, any> {
  const json: Record<string, any> = doc.toJSON();
  for (const f of ADMIN_ONLY_PLACE_FIELDS) {
    const v = doc.get(f);
    if (v !== undefined && v !== null) json[f] = v;
  }
  json.publishState = json.publishState || PlacePublishState.PUBLISHED;
  json.completeness = placeCompleteness(doc.toObject());
  json.verificationStale = isStale(doc);
  return json;
}
