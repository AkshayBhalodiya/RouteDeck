import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type MediaFileDocument = MediaFile & Document<string>;

/**
 * An image uploaded in the admin console, or a user's profile photo. Stored in MongoDB so uploads work on
 * hosts without a writable disk (Vercel). Served by GET /api/v1/media/:id.
 */
@Schema({ ...baseSchemaOptions, collection: 'media_files' })
export class MediaFile {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true })
  contentType: string;

  @Prop({ type: Number, required: true })
  size: number;

  @Prop({ type: Number, required: true })
  width: number;

  @Prop({ type: Number, required: true })
  height: number;

  @Prop({ type: Buffer, required: true, select: false })
  data: Buffer;

  @Prop({ type: String, default: null })
  originalName: string | null;

  /** 'PROFILE' for a user's profile photo (replaced on each upload); null for place photos. */
  @Prop({ type: String, default: null })
  purpose: string | null;

  @Prop({ type: String, required: true, index: true })
  uploadedBy: string;

  createdAt?: Date;
}

export const MediaFileSchema = SchemaFactory.createForClass(MediaFile);
