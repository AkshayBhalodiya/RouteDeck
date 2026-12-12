import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type RefreshTokenDocument = RefreshToken & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'refresh_tokens' })
export class RefreshToken {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, required: true, unique: true })
  tokenHash: string;

  @Prop({ type: Date, required: true, index: true })
  expiresAt: Date;

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastUsedAt: Date | null;

  @Prop({ type: String, default: null })
  deviceName: string | null;

  @Prop({ type: String, default: null })
  userAgent: string | null;

  createdAt?: Date;
}

export const RefreshTokenSchema = SchemaFactory.createForClass(RefreshToken);
