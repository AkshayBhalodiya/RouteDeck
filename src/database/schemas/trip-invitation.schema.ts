import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { InvitationStatus, TripRole } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type TripInvitationDocument = TripInvitation & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trip_invitations' })
export class TripInvitation {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: String, required: true, lowercase: true, trim: true, index: true })
  email: string;

  @Prop({ type: String, default: null, index: true })
  invitedUserId: string | null;

  @Prop({ type: String, required: true })
  invitedBy: string;

  @Prop({ type: String, enum: [TripRole.EDITOR, TripRole.VIEWER], default: TripRole.VIEWER })
  role: TripRole;

  @Prop({
    type: String,
    enum: InvitationStatus,
    default: InvitationStatus.PENDING,
    index: true,
  })
  status: InvitationStatus;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TripInvitationSchema =
  SchemaFactory.createForClass(TripInvitation);
