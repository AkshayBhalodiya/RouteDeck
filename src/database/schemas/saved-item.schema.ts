import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SavedItemType } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type SavedItemDocument = SavedItem & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'saved_items' })
export class SavedItem {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, enum: SavedItemType, required: true })
  itemType: SavedItemType;

  @Prop({ type: String, required: true })
  itemId: string;

  createdAt?: Date;
}

export const SavedItemSchema = SchemaFactory.createForClass(SavedItem);
SavedItemSchema.index({ userId: 1, itemType: 1, itemId: 1 }, { unique: true });
