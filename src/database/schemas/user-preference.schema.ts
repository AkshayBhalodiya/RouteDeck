import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { BudgetPreference, TravelPace } from '../../common/enums';
import { generateUuid } from '../../common/utils/crypto.util';
import { baseSchemaOptions } from './schema-options';

export type UserPreferenceDocument = UserPreference & Document<string>;

@Schema({ ...baseSchemaOptions, collection: 'user_preferences' })
export class UserPreference {
  @Prop({ type: String, default: generateUuid })
  _id: string;

  @Prop({ type: String, required: true, unique: true, index: true })
  userId: string;

  @Prop({ type: String, default: null, uppercase: true, maxlength: 2 })
  homeCountry: string | null;

  @Prop({ type: String, default: 'USD', uppercase: true, maxlength: 3 })
  preferredCurrency: string;

  @Prop({ type: String, default: 'en', lowercase: true, maxlength: 10 })
  preferredLanguage: string;

  @Prop({ type: [String], default: [] })
  travelStyle: string[];

  @Prop({
    type: String,
    enum: BudgetPreference,
    default: BudgetPreference.MODERATE,
  })
  budgetPreference: BudgetPreference;

  @Prop({ type: [String], default: [] })
  preferredActivities: string[];

  @Prop({ type: [String], default: [] })
  accommodationPreferences: string[];

  @Prop({ type: [String], default: [] })
  dietaryPreferences: string[];

  @Prop({ type: [String], default: [] })
  accessibilityPreferences: string[];

  @Prop({
    type: String,
    enum: TravelPace,
    default: TravelPace.BALANCED,
  })
  travelPace: TravelPace;

  createdAt?: Date;
  updatedAt?: Date;
}

export const UserPreferenceSchema =
  SchemaFactory.createForClass(UserPreference);
