import {
  ItineraryItemType,
  PlaceCategory,
  PlaceFacility,
  PlaceReportType,
  PlaceStatus,
  PlaceTag,
  TimeOfDay,
  WeekDay,
} from '../enums';

/** Human-readable labels for every enum the app and admin panel show. */
export const PLACE_CATEGORY_LABELS: Record<PlaceCategory, string> = {
  [PlaceCategory.TOURIST_ATTRACTION]: 'Tourist attraction',
  [PlaceCategory.HISTORICAL_PLACE]: 'Historical place',
  [PlaceCategory.MUSEUM]: 'Museum',
  [PlaceCategory.RESTAURANT]: 'Restaurant',
  [PlaceCategory.CAFE]: 'Café',
  [PlaceCategory.SHOPPING]: 'Shopping',
  [PlaceCategory.ADVENTURE_ACTIVITY]: 'Adventure activity',
  [PlaceCategory.BEACH]: 'Beach',
  [PlaceCategory.NATURE_PARK]: 'Nature & parks',
  [PlaceCategory.RELIGIOUS_PLACE]: 'Religious place',
  [PlaceCategory.ENTERTAINMENT]: 'Entertainment',
  [PlaceCategory.OTHER]: 'Other',
};

export const PLACE_TAG_LABELS: Record<PlaceTag, string> = {
  [PlaceTag.HISTORY]: 'History',
  [PlaceTag.ARCHITECTURE]: 'Architecture',
  [PlaceTag.CULTURE]: 'Culture',
  [PlaceTag.ART]: 'Art',
  [PlaceTag.RELIGIOUS]: 'Religious',
  [PlaceTag.NATURE]: 'Nature',
  [PlaceTag.WILDLIFE]: 'Wildlife',
  [PlaceTag.BEACH]: 'Beach',
  [PlaceTag.MOUNTAINS]: 'Mountains',
  [PlaceTag.ADVENTURE]: 'Adventure',
  [PlaceTag.WATER_SPORTS]: 'Water sports',
  [PlaceTag.HIKING]: 'Hiking',
  [PlaceTag.PHOTOGRAPHY]: 'Photography',
  [PlaceTag.VIEWPOINT]: 'Viewpoint',
  [PlaceTag.SUNSET]: 'Sunset spot',
  [PlaceTag.FAMILY]: 'Family friendly',
  [PlaceTag.KIDS]: 'Good for kids',
  [PlaceTag.ROMANTIC]: 'Romantic',
  [PlaceTag.FOOD]: 'Food',
  [PlaceTag.NIGHTLIFE]: 'Nightlife',
  [PlaceTag.SHOPPING]: 'Shopping',
  [PlaceTag.WELLNESS]: 'Wellness',
  [PlaceTag.LANDMARK]: 'Landmark',
  [PlaceTag.HIDDEN_GEM]: 'Hidden gem',
  [PlaceTag.BUDGET]: 'Budget friendly',
  [PlaceTag.LUXURY]: 'Luxury',
};

export const PLACE_FACILITY_LABELS: Record<PlaceFacility, string> = {
  [PlaceFacility.PARKING]: 'Parking',
  [PlaceFacility.RESTROOM]: 'Restrooms',
  [PlaceFacility.WHEELCHAIR_ACCESS]: 'Wheelchair access',
  [PlaceFacility.ELEVATOR]: 'Elevator',
  [PlaceFacility.DRINKING_WATER]: 'Drinking water',
  [PlaceFacility.FOOD_INSIDE]: 'Food inside',
  [PlaceFacility.SEATING]: 'Seating',
  [PlaceFacility.GUIDE_AVAILABLE]: 'Guides available',
  [PlaceFacility.AUDIO_GUIDE]: 'Audio guide',
  [PlaceFacility.CLOAKROOM]: 'Cloakroom',
  [PlaceFacility.LOCKERS]: 'Lockers',
  [PlaceFacility.BABY_CARE]: 'Baby care',
  [PlaceFacility.FIRST_AID]: 'First aid',
  [PlaceFacility.ATM]: 'ATM',
  [PlaceFacility.WIFI]: 'Wi-Fi',
  [PlaceFacility.GIFT_SHOP]: 'Gift shop',
  [PlaceFacility.PET_FRIENDLY]: 'Pet friendly',
};

export const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  [TimeOfDay.EARLY_MORNING]: 'Early morning',
  [TimeOfDay.MORNING]: 'Morning',
  [TimeOfDay.AFTERNOON]: 'Afternoon',
  [TimeOfDay.EVENING]: 'Evening',
  [TimeOfDay.NIGHT]: 'Night',
};

export const WEEK_DAY_LABELS: Record<WeekDay, string> = {
  [WeekDay.MON]: 'Monday',
  [WeekDay.TUE]: 'Tuesday',
  [WeekDay.WED]: 'Wednesday',
  [WeekDay.THU]: 'Thursday',
  [WeekDay.FRI]: 'Friday',
  [WeekDay.SAT]: 'Saturday',
  [WeekDay.SUN]: 'Sunday',
};

/** Public statuses only; INACTIVE is admin-only and never returned publicly. */
export const PLACE_STATUS_LABELS: Record<Exclude<PlaceStatus, PlaceStatus.INACTIVE>, string> = {
  [PlaceStatus.ACTIVE]: 'Open',
  [PlaceStatus.TEMPORARILY_CLOSED]: 'Temporarily closed',
  [PlaceStatus.PERMANENTLY_CLOSED]: 'Permanently closed',
};

export const PLACE_REPORT_TYPE_LABELS: Record<PlaceReportType, string> = {
  [PlaceReportType.WRONG_HOURS]: 'Wrong opening hours',
  [PlaceReportType.WRONG_PRICE]: 'Wrong price',
  [PlaceReportType.CLOSED]: 'Place is closed',
  [PlaceReportType.WRONG_LOCATION]: 'Wrong location',
  [PlaceReportType.OTHER]: 'Something else',
};

export const ITINERARY_ITEM_TYPE_LABELS: Record<ItineraryItemType, string> = {
  [ItineraryItemType.PLACE]: 'Place',
  [ItineraryItemType.RESTAURANT]: 'Restaurant',
  [ItineraryItemType.ACTIVITY]: 'Activity',
  [ItineraryItemType.TRANSPORT]: 'Transport',
  [ItineraryItemType.HOTEL]: 'Hotel',
  [ItineraryItemType.CUSTOM]: 'Custom',
};

/** JS Date#getUTCDay() index (0 = Sunday) to WeekDay. */
export const WEEK_DAY_BY_INDEX: WeekDay[] = [
  WeekDay.SUN,
  WeekDay.MON,
  WeekDay.TUE,
  WeekDay.WED,
  WeekDay.THU,
  WeekDay.FRI,
  WeekDay.SAT,
];

const toOptions = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

export interface PlaceMasterOption {
  value: string;
  label: string;
  icon?: string;
}

/**
 * Lists for GET /meta/place-enums. Categories, tags and facilities come from the
 * master data screens (active values only); the rest are fixed.
 */
export function buildPlaceEnums(master: {
  categories: PlaceMasterOption[];
  tags: PlaceMasterOption[];
  facilities: PlaceMasterOption[];
}) {
  return {
    version: 2,
    categories: master.categories,
    tags: master.tags,
    facilities: master.facilities,
    timeOfDay: toOptions(TIME_OF_DAY_LABELS),
    days: toOptions(WEEK_DAY_LABELS),
    statuses: toOptions(PLACE_STATUS_LABELS),
    reportTypes: toOptions(PLACE_REPORT_TYPE_LABELS),
    itineraryItemTypes: toOptions(ITINERARY_ITEM_TYPE_LABELS),
    months: Array.from({ length: 12 }, (_, i) => ({
      value: i + 1,
      label: new Date(Date.UTC(2000, i, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' }),
    })),
  };
}
