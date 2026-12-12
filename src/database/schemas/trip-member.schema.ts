import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { InvitationStatus, TripRole } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type TripMemberDocument = TripMember & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trip_members' })
export class TripMember {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, enum: TripRole, required: true })
  role: TripRole;

  @Prop({
    type: String,
    enum: InvitationStatus,
    default: InvitationStatus.ACCEPTED,
  })
  invitationStatus: InvitationStatus;

  @Prop({ type: Boolean, default: false })
  canInvite: boolean;

  @Prop({ type: String, default: null })
  invitedBy: string | null;

  @Prop({ type: Date, default: () => new Date() })
  joinedAt: Date;

  createdAt?: Date;
}

export const TripMemberSchema = SchemaFactory.createForClass(TripMember);
TripMemberSchema.index({ tripId: 1, userId: 1 }, { unique: true });
