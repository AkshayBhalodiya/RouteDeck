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

  /**
   * Credit for `imageUrl` when it is a free Wikipedia photo:
   * { text, source: 'wikipedia', sourceUrl, licenseUrl }. Null for the team's own photos.
   */
  @Prop({ type: Object, default: null })
  imageCredit: Record<string, any> | null;

  /** When the free-photo search last looked for a Wikipedia photo. Never sent out. */
  @Prop({ type: Date, default: undefined, select: false })
  photoCheckedAt?: Date;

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

  /** Added by itself when an app user searched for it (not by the team). */
  @Prop({ type: Boolean, default: false, index: true })
  autoAdded: boolean;

  /** The app user whose search added it. */
  @Prop({ type: String, default: null })
  addedByUserId: string | null;

  /** Geoapify place id of the destination, to avoid adding it twice. */
  @Prop({ type: String, default: null, index: true })
  providerPlaceId: string | null;

  /** When an admin checked an auto-added destination. Null = still to review. */
  @Prop({ type: Date, default: null })
  reviewedAt: Date | null;

  @Prop({ type: String, default: null })
  reviewedBy: string | null;

  /**
   * Filling an auto-added destination with places: Geoapify ids still to add and counts.
   * { pending: string[], added, skipped, failed, startedAt, finishedAt }
   */
  @Prop({ type: Object, default: null })
  autoFill: Record<string, any> | null;

  /**
   * A state's cities found by themselves (Geoapify towns ranked by Wikivoyage and Wikipedia):
   * { startedAt, finishedAt, added, linked }. Null = not looked for yet. Never sent out.
   */
  @Prop({ type: Object, default: null })
  citiesFill: Record<string, any> | null;

  /** Order of a city within its state, best known first (1 = first). Null = not ranked. */
  @Prop({ type: Number, default: null })
  stateRank: number | null;

  /** Times app users opened it. */
  @Prop({ type: Number, default: 0 })
  viewCount: number;

  @Prop({ type: Date, default: null })
  lastViewedAt: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DestinationSchema = SchemaFactory.createForClass(Destination);
DestinationSchema.index({ name: 'text', description: 'text' });
