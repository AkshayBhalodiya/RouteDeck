import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { PlaceReportStatus, PlaceReportType } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type PlaceReportDocument = PlaceReport & Document<string>;

/** A user's "this information is wrong" report about a place. */
@Schema({ ...baseSchemaOptions, collection: 'place_reports' })
export class PlaceReport {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  placeId: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, enum: PlaceReportType, required: true })
  type: PlaceReportType;

  @Prop({ type: String, default: '' })
  message: string;

  @Prop({ type: String, enum: PlaceReportStatus, default: PlaceReportStatus.OPEN, index: true })
  status: PlaceReportStatus;

  @Prop({ type: String, default: null })
  adminNote: string | null;

  @Prop({ type: Date, default: null })
  resolvedAt: Date | null;

  /** Staff user who resolved or dismissed the report. */
  @Prop({ type: String, default: null })
  resolvedBy: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PlaceReportSchema = SchemaFactory.createForClass(PlaceReport);
PlaceReportSchema.index({ userId: 1, createdAt: -1 });
PlaceReportSchema.index({ status: 1, createdAt: -1 });
