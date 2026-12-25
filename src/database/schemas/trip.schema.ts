import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { TripStatus } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export interface TravelTicket {
  mode: string;
  /** HH:mm, local time at the destination. */
  time: string;
  reference?: string;
}

export interface TripTravel {
  /** HH:mm: when the traveller is ready to start on day 1 (used when no arrival ticket). */
  startTime?: string;
  arrival?: TravelTicket;
  departure?: TravelTicket;
}

/** One city of a trip across a state, in visiting order. */
export interface TripCity {
  destinationId: string;
  name: string;
  days: number;
}

export type TripDocument = Trip & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'trips' })
export class Trip {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  ownerId: string;

  @Prop({ type: String, required: true, index: true })
  destinationId: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: String, required: true })
  startDate: string; // YYYY-MM-DD

  @Prop({ type: String, required: true })
  endDate: string; // YYYY-MM-DD

  @Prop({ type: Number, default: 0, min: 0 })
  budgetAmount: number;

  @Prop({ type: String, default: 'USD', uppercase: true, maxlength: 3 })
  budgetCurrency: string;

  @Prop({ type: Number, default: 1, min: 1 })
  travelersCount: number;

  @Prop({
    type: String,
    enum: TripStatus,
    default: TripStatus.PLANNING,
    index: true,
  })
  status: TripStatus;

  /** Start time on day 1 and booked arrival / departure tickets, for the planner. */
  @Prop({ type: Object, default: undefined })
  travel?: TripTravel;

  /** A state trip's cities and days, in order (Mussoorie 2, Kanatal 1, Rishikesh 2). Re-planning keeps them. */
  @Prop({ type: [Object], default: undefined })
  cities?: TripCity[];

  @Prop({ type: Date, default: null, index: true })
  deletedAt: Date | null;

  /** Secret token for the public read-only itinerary link; null when sharing is off. */
  @Prop({ type: String, default: undefined, index: { unique: true, sparse: true } })
  shareToken?: string;

  @Prop({ type: Date, default: undefined })
  shareTokenCreatedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TripSchema = SchemaFactory.createForClass(Trip);

// The share token is only returned by the dedicated share endpoint.
{
  const base = baseSchemaOptions.toJSON as any;
  TripSchema.set('toJSON', {
    ...base,
    transform: (doc: any, ret: any, opts: any) => {
      const out = base.transform(doc, ret, opts);
      delete out.shareToken;
      delete out.shareTokenCreatedAt;
      return out;
    },
  });
}
