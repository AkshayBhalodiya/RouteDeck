import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type AuditLogDocument = AuditLog & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'audit_logs' })
export class AuditLog {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  actorId: string;

  /** Email and role of the actor when the action happened (kept even if the user changes later). */
  @Prop({ type: String, default: undefined })
  actorEmail?: string;

  @Prop({ type: String, default: undefined })
  actorRole?: string;

  @Prop({ type: String, required: true, index: true })
  action: string;

  @Prop({ type: String, required: true })
  targetType: string;

  @Prop({ type: String, required: true })
  targetId: string;

  /** Human-readable name of the target, e.g. the place name. */
  @Prop({ type: String, default: undefined })
  targetLabel?: string;

  @Prop({ type: Object, default: null })
  details: Record<string, any> | null;

  /** Field-level changes: [{ field, from, to }]. */
  @Prop({ type: [Object], default: undefined })
  changes?: { field: string; from: any; to: any }[];

  createdAt?: Date;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
AuditLogSchema.index({ createdAt: -1 });
