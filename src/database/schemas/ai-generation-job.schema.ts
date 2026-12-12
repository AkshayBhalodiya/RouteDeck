import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { AiJobStatus } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type AiGenerationJobDocument = AiGenerationJob & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'ai_generation_jobs' })
export class AiGenerationJob {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, required: true })
  destinationId: string;

  @Prop({ type: Object, required: true })
  requestPayload: Record<string, any>;

  @Prop({
    type: String,
    enum: AiJobStatus,
    default: AiJobStatus.PROCESSING,
    index: true,
  })
  status: AiJobStatus;

  @Prop({ type: Object, default: null })
  result: Record<string, any> | null;

  @Prop({ type: String, default: null })
  errorMessage: string | null;

  @Prop({ type: String, default: null })
  provider: string | null;

  @Prop({ type: String, default: null })
  aiModel: string | null;

  @Prop({ type: Object, default: null })
  usage: Record<string, any> | null;

  @Prop({ type: Number, default: 1 })
  revisionNumber: number;

  @Prop({ type: String, default: null })
  savedTripId: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const AiGenerationJobSchema =
  SchemaFactory.createForClass(AiGenerationJob);
