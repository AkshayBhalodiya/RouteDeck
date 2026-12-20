import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export enum MasterDataKind {
  CATEGORY = 'CATEGORY',
  TAG = 'TAG',
  FACILITY = 'FACILITY',
}

export type MasterDataItemDocument = MasterDataItem & Document<string>;

/**
 * One entry of a place master list (category, tag or facility). These lists feed
 * GET /meta/place-enums and decide which values a place may use.
 */
@Schema({ ...baseSchemaOptions, collection: 'place_master_data' })
export class MasterDataItem {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, enum: MasterDataKind, required: true })
  kind: MasterDataKind;

  /** Stable code stored on places, e.g. SUNSET. Cannot be changed after creation. */
  @Prop({ type: String, required: true, uppercase: true, trim: true })
  value: string;

  @Prop({ type: String, required: true, trim: true })
  label: string;

  /** Emoji or icon name the app maps to its own icon set, e.g. "🌅" or "sunset". */
  @Prop({ type: String, default: null, trim: true })
  icon: string | null;

  /** Inactive values are hidden from the app and can't be added to places. */
  @Prop({ type: Boolean, default: true })
  active: boolean;

  @Prop({ type: Number, default: 0 })
  sortOrder: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const MasterDataItemSchema = SchemaFactory.createForClass(MasterDataItem);
MasterDataItemSchema.index({ kind: 1, value: 1 }, { unique: true });
MasterDataItemSchema.index({ kind: 1, sortOrder: 1 });
