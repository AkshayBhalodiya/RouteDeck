import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { NoteVisibility } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type TripNoteDocument = TripNote & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trip_notes' })
export class TripNote {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  tripId: string;

  @Prop({ type: String, required: true, index: true })
  authorId: string;

  @Prop({ type: String, required: true, trim: true })
  title: string;

  @Prop({ type: String, required: true })
  content: string;

  @Prop({
    type: String,
    enum: NoteVisibility,
    default: NoteVisibility.SHARED,
    index: true,
  })
  visibility: NoteVisibility;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TripNoteSchema = SchemaFactory.createForClass(TripNote);
