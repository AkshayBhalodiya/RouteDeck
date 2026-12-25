export enum UserRole {
  USER = 'USER',
  /** Admin console access limited to editing places and handling reports. */
  EDITOR = 'EDITOR',
  ADMIN = 'ADMIN',
}

/** Roles that can sign in to the admin console. */
export const STAFF_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.EDITOR];

export enum AccountStatus {
  ACTIVE = 'ACTIVE',
  DISABLED = 'DISABLED',
  DELETED = 'DELETED',
}

export enum AuthProvider {
  LOCAL = 'LOCAL',
  GOOGLE = 'GOOGLE',
  APPLE = 'APPLE',
}

export enum DestinationType {
  COUNTRY = 'COUNTRY',
  STATE = 'STATE',
  CITY = 'CITY',
  ISLAND = 'ISLAND',
  TOURIST_REGION = 'TOURIST_REGION',
}

export enum EntityStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

export enum PlaceCategory {
  TOURIST_ATTRACTION = 'TOURIST_ATTRACTION',
  HISTORICAL_PLACE = 'HISTORICAL_PLACE',
  MUSEUM = 'MUSEUM',
  RESTAURANT = 'RESTAURANT',
  CAFE = 'CAFE',
  SHOPPING = 'SHOPPING',
  ADVENTURE_ACTIVITY = 'ADVENTURE_ACTIVITY',
  BEACH = 'BEACH',
  NATURE_PARK = 'NATURE_PARK',
  RELIGIOUS_PLACE = 'RELIGIOUS_PLACE',
  ENTERTAINMENT = 'ENTERTAINMENT',
  OTHER = 'OTHER',
}

export enum TripStatus {
  DRAFT = 'DRAFT',
  PLANNING = 'PLANNING',
  UPCOMING = 'UPCOMING',
  ONGOING = 'ONGOING',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  ARCHIVED = 'ARCHIVED',
  /** Was still PLANNING when its start date passed. */
  EXPIRED = 'EXPIRED',
}

export enum TripRole {
  OWNER = 'OWNER',
  EDITOR = 'EDITOR',
  VIEWER = 'VIEWER',
}

export enum InvitationStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
}

export enum ItineraryItemType {
  PLACE = 'PLACE',
  RESTAURANT = 'RESTAURANT',
  ACTIVITY = 'ACTIVITY',
  TRANSPORT = 'TRANSPORT',
  HOTEL = 'HOTEL',
  CUSTOM = 'CUSTOM',
}

export enum NoteVisibility {
  SHARED = 'SHARED',
  PRIVATE = 'PRIVATE',
}

export enum ExpenseCategory {
  TRANSPORT = 'TRANSPORT',
  HOTEL = 'HOTEL',
  FOOD = 'FOOD',
  ACTIVITIES = 'ACTIVITIES',
  SHOPPING = 'SHOPPING',
  FLIGHTS = 'FLIGHTS',
  OTHER = 'OTHER',
}

export enum SavedItemType {
  DESTINATION = 'DESTINATION',
  PLACE = 'PLACE',
}

export enum TravelPace {
  RELAXED = 'RELAXED',
  BALANCED = 'BALANCED',
  PACKED = 'PACKED',
}

/** How the traveller reaches or leaves the destination (for booked tickets). */
export enum TravelMode {
  FLIGHT = 'FLIGHT',
  TRAIN = 'TRAIN',
  BUS = 'BUS',
  CAR = 'CAR',
  OTHER = 'OTHER',
}

export enum BudgetPreference {
  BUDGET = 'BUDGET',
  MODERATE = 'MODERATE',
  LUXURY = 'LUXURY',
}

export enum AiJobStatus {
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export enum TravelMode {
  DRIVING = 'DRIVING',
  WALKING = 'WALKING',
  BICYCLING = 'BICYCLING',
  TRANSIT = 'TRANSIT',
}

export enum NotificationType {
  WELCOME = 'WELCOME',
  EMAIL_VERIFICATION = 'EMAIL_VERIFICATION',
  PASSWORD_RESET = 'PASSWORD_RESET',
  TRIP_INVITATION = 'TRIP_INVITATION',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  OWNERSHIP_TRANSFERRED = 'OWNERSHIP_TRANSFERRED',
  ITINERARY_COMPLETED = 'ITINERARY_COMPLETED',
  TRIP_REMINDER = 'TRIP_REMINDER',
}

/**
 * Place status. ACTIVE / TEMPORARILY_CLOSED / PERMANENTLY_CLOSED are public.
 * INACTIVE is admin-only: the place is hidden from every public endpoint.
 */
export enum PlaceStatus {
  ACTIVE = 'ACTIVE',
  TEMPORARILY_CLOSED = 'TEMPORARILY_CLOSED',
  PERMANENTLY_CLOSED = 'PERMANENTLY_CLOSED',
  INACTIVE = 'INACTIVE',
}

export const PUBLIC_PLACE_STATUSES: PlaceStatus[] = [
  PlaceStatus.ACTIVE,
  PlaceStatus.TEMPORARILY_CLOSED,
  PlaceStatus.PERMANENTLY_CLOSED,
];

/**
 * Editorial state of a place. Only PUBLISHED places are visible in the app.
 * Places stored before this field existed have no value and count as PUBLISHED.
 */
export enum PlacePublishState {
  DRAFT = 'DRAFT',
  IN_REVIEW = 'IN_REVIEW',
  PUBLISHED = 'PUBLISHED',
}

/** Mongo filter for places the app may see: a public status and published. */
export const PUBLIC_PLACE_FILTER = {
  status: { $in: PUBLIC_PLACE_STATUSES },
  publishState: { $nin: [PlacePublishState.DRAFT, PlacePublishState.IN_REVIEW] },
};

export function isPlacePublic<T extends { status?: string; publishState?: string | null }>(
  place: T | null | undefined,
): place is T {
  return (
    !!place &&
    PUBLIC_PLACE_STATUSES.includes(place.status as PlaceStatus) &&
    (!place.publishState || place.publishState === PlacePublishState.PUBLISHED)
  );
}

export enum PlaceTag {
  HISTORY = 'HISTORY',
  ARCHITECTURE = 'ARCHITECTURE',
  CULTURE = 'CULTURE',
  ART = 'ART',
  RELIGIOUS = 'RELIGIOUS',
  NATURE = 'NATURE',
  WILDLIFE = 'WILDLIFE',
  BEACH = 'BEACH',
  MOUNTAINS = 'MOUNTAINS',
  ADVENTURE = 'ADVENTURE',
  WATER_SPORTS = 'WATER_SPORTS',
  HIKING = 'HIKING',
  PHOTOGRAPHY = 'PHOTOGRAPHY',
  VIEWPOINT = 'VIEWPOINT',
  SUNSET = 'SUNSET',
  FAMILY = 'FAMILY',
  KIDS = 'KIDS',
  ROMANTIC = 'ROMANTIC',
  FOOD = 'FOOD',
  NIGHTLIFE = 'NIGHTLIFE',
  SHOPPING = 'SHOPPING',
  WELLNESS = 'WELLNESS',
  LANDMARK = 'LANDMARK',
  HIDDEN_GEM = 'HIDDEN_GEM',
  BUDGET = 'BUDGET',
  LUXURY = 'LUXURY',
}

export enum PlaceFacility {
  PARKING = 'PARKING',
  RESTROOM = 'RESTROOM',
  WHEELCHAIR_ACCESS = 'WHEELCHAIR_ACCESS',
  ELEVATOR = 'ELEVATOR',
  DRINKING_WATER = 'DRINKING_WATER',
  FOOD_INSIDE = 'FOOD_INSIDE',
  SEATING = 'SEATING',
  GUIDE_AVAILABLE = 'GUIDE_AVAILABLE',
  AUDIO_GUIDE = 'AUDIO_GUIDE',
  CLOAKROOM = 'CLOAKROOM',
  LOCKERS = 'LOCKERS',
  BABY_CARE = 'BABY_CARE',
  FIRST_AID = 'FIRST_AID',
  ATM = 'ATM',
  WIFI = 'WIFI',
  GIFT_SHOP = 'GIFT_SHOP',
  PET_FRIENDLY = 'PET_FRIENDLY',
}

export enum TimeOfDay {
  EARLY_MORNING = 'EARLY_MORNING',
  MORNING = 'MORNING',
  AFTERNOON = 'AFTERNOON',
  EVENING = 'EVENING',
  NIGHT = 'NIGHT',
}

export enum WeekDay {
  MON = 'MON',
  TUE = 'TUE',
  WED = 'WED',
  THU = 'THU',
  FRI = 'FRI',
  SAT = 'SAT',
  SUN = 'SUN',
}

export enum PlaceReportType {
  WRONG_HOURS = 'WRONG_HOURS',
  WRONG_PRICE = 'WRONG_PRICE',
  CLOSED = 'CLOSED',
  WRONG_LOCATION = 'WRONG_LOCATION',
  OTHER = 'OTHER',
}

export enum PlaceReportStatus {
  OPEN = 'OPEN',
  RESOLVED = 'RESOLVED',
  DISMISSED = 'DISMISSED',
}

/** What an app user's feedback is about. */
export enum FeedbackType {
  SUGGESTION = 'SUGGESTION',
  PROBLEM = 'PROBLEM',
  PRAISE = 'PRAISE',
  OTHER = 'OTHER',
}

export enum FeedbackStatus {
  NEW = 'NEW',
  PLANNED = 'PLANNED',
  DONE = 'DONE',
  DISMISSED = 'DISMISSED',
}

export enum ItineraryWarningCode {
  PLACE_CLOSED = 'PLACE_CLOSED',
  TIME_OVERLAP = 'TIME_OVERLAP',
  OUTSIDE_HOURS = 'OUTSIDE_HOURS',
}
