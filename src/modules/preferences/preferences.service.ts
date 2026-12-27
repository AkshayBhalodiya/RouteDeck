import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  UserPreference,
  UserPreferenceDocument,
} from '../../database/schemas/user-preference.schema';
import { UpdatePreferencesDto } from './dto/preferences.dto';

const COUNTRY_CURRENCY_MAP: Record<string, string> = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  JP: 'JPY',
  AE: 'AED',
  TH: 'THB',
  FR: 'EUR',
  DE: 'EUR',
  IT: 'EUR',
  ES: 'EUR',
  AU: 'AUD',
  CA: 'CAD',
  SG: 'SGD',
};

@Injectable()
export class PreferencesService {
  constructor(
    @InjectModel(UserPreference.name)
    private readonly prefModel: Model<UserPreferenceDocument>,
  ) {}

  async getPreferences(userId: string) {
    let pref = await this.prefModel.findOne({ userId }).exec();
    if (!pref) {
      pref = await this.prefModel.create({ userId });
    }
    return pref.toJSON();
  }

  async updatePreferences(userId: string, dto: UpdatePreferencesDto) {
    const update: Record<string, any> = {};

    if (dto.homeCountry !== undefined) {
      update.homeCountry = dto.homeCountry
        ? dto.homeCountry.toUpperCase()
        : null;
    }
    if (dto.preferredCurrency !== undefined) {
      update.preferredCurrency = dto.preferredCurrency.toUpperCase();
    } else if (dto.homeCountry) {
      const existing = await this.prefModel.findOne({ userId }).exec();
      // Only replace the sign-up default (INR now, USD for older accounts), never a currency the user picked.
      if (!existing?.preferredCurrency || ['INR', 'USD'].includes(existing.preferredCurrency)) {
        const mapped = COUNTRY_CURRENCY_MAP[dto.homeCountry.toUpperCase()];
        if (mapped) {
          update.preferredCurrency = mapped;
        }
      }
    }
    if (dto.preferredLanguage !== undefined) {
      update.preferredLanguage = dto.preferredLanguage.toLowerCase();
    }
    if (dto.travelStyle !== undefined) update.travelStyle = dto.travelStyle;
    if (dto.budgetPreference !== undefined)
      update.budgetPreference = dto.budgetPreference;
    if (dto.preferredActivities !== undefined)
      update.preferredActivities = dto.preferredActivities;
    if (dto.accommodationPreferences !== undefined)
      update.accommodationPreferences = dto.accommodationPreferences;
    if (dto.dietaryPreferences !== undefined)
      update.dietaryPreferences = dto.dietaryPreferences;
    if (dto.accessibilityPreferences !== undefined)
      update.accessibilityPreferences = dto.accessibilityPreferences;
    if (dto.travelPace !== undefined) update.travelPace = dto.travelPace;

    const updated = await this.prefModel
      .findOneAndUpdate(
        { userId },
        { $set: update },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      )
      .exec();

    return updated.toJSON();
  }

  resolveDisplayCurrency(pref: UserPreference | null): string {
    if (pref?.preferredCurrency) {
      return pref.preferredCurrency;
    }
    if (pref?.homeCountry && COUNTRY_CURRENCY_MAP[pref.homeCountry]) {
      return COUNTRY_CURRENCY_MAP[pref.homeCountry];
    }
    return 'INR';
  }
}
