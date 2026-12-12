import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type SearchSessionDocument = SearchSession & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'search_sessions' })
export class SearchSession {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, required: true, enum: ['FLIGHT', 'HOTEL', 'ACTIVITY'] })
  kind: 'FLIGHT' | 'HOTEL' | 'ACTIVITY';

  @Prop({ type: String, required: true })
  provider: string;

  @Prop({ type: Object, required: true })
  query: Record<string, any>;

  @Prop({ type: Array, default: [] })
  results: Record<string, any>[];

  @Prop({ type: Date, required: true, index: true })
  expiresAt: Date;

  createdAt?: Date;
}

export const SearchSessionSchema = SchemaFactory.createForClass(SearchSession);
