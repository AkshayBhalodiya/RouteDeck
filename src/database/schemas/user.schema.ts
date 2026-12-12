import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { AccountStatus, AuthProvider, UserRole } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type UserDocument = User & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'users' })
export class User {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 320,
  })
  email: string;

  @Prop({ type: String, default: null })
  passwordHash: string | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  displayName: string;

  @Prop({ type: String, default: null })
  profileImageUrl: string | null;

  @Prop({
    type: String,
    enum: AuthProvider,
    default: AuthProvider.LOCAL,
  })
  authProvider: AuthProvider;

  @Prop({ type: String, default: null })
  authProviderSubject: string | null;

  @Prop({
    type: String,
    enum: UserRole,
    default: UserRole.USER,
  })
  role: UserRole;

  @Prop({
    type: String,
    enum: AccountStatus,
    default: AccountStatus.ACTIVE,
    index: true,
  })
  accountStatus: AccountStatus;

  @Prop({ type: Date, default: null })
  emailVerifiedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastLoginAt: Date | null;

  @Prop({ type: Date, default: null })
  deletedAt: Date | null;

  @Prop({ type: String, default: null })
  deletionReason: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
