import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { NotificationType } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type NotificationDocument = Notification & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'notifications' })
export class Notification {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, enum: NotificationType, required: true })
  type: NotificationType;

  @Prop({ type: String, required: true })
  title: string;

  @Prop({ type: String, required: true })
  message: string;

  @Prop({ type: Object, default: null })
  metadata: Record<string, any> | null;

  @Prop({ type: Boolean, default: false, index: true })
  isRead: boolean;

  @Prop({ type: Date, default: null })
  readAt: Date | null;

  createdAt?: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
