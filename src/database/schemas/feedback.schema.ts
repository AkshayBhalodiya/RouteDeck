import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { FeedbackStatus, FeedbackType } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type FeedbackDocument = Feedback & Document<string>;

/** Feedback or a suggestion that an app user sent about RouteDeck itself. */
@Schema({ ...baseSchemaOptions, collection: 'feedback' })
export class Feedback {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, enum: FeedbackType, required: true })
  type: FeedbackType;

  @Prop({ type: String, required: true })
  message: string;

  /** Optional 1-5 stars for how the app feels overall. */
  @Prop({ type: Number, default: null, min: 1, max: 5 })
  rating: number | null;

  /** Where in the app it was sent from, e.g. "profile" or "place:<id>". */
  @Prop({ type: String, default: null })
  screen: string | null;

  @Prop({ type: String, default: null })
  appVersion: string | null;

  /** e.g. "Android 15 · Pixel 8". */
  @Prop({ type: String, default: null })
  device: string | null;

  @Prop({ type: String, enum: FeedbackStatus, default: FeedbackStatus.NEW, index: true })
  status: FeedbackStatus;

  /** Staff-only note. */
  @Prop({ type: String, default: null })
  adminNote: string | null;

  @Prop({ type: Date, default: null })
  handledAt: Date | null;

  @Prop({ type: String, default: null })
  handledBy: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const FeedbackSchema = SchemaFactory.createForClass(Feedback);
FeedbackSchema.index({ userId: 1, createdAt: -1 });
FeedbackSchema.index({ status: 1, createdAt: -1 });
