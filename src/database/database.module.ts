import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from './schemas/user.schema';
import {
  UserPreference,
  UserPreferenceSchema,
} from './schemas/user-preference.schema';
import {
  RefreshToken,
  RefreshTokenSchema,
} from './schemas/refresh-token.schema';
import {
  PasswordResetToken,
  PasswordResetTokenSchema,
} from './schemas/password-reset-token.schema';
import {
  Destination,
  DestinationSchema,
} from './schemas/destination.schema';
import { Place, PlaceSchema } from './schemas/place.schema';
import { Trip, TripSchema } from './schemas/trip.schema';
import { TripMember, TripMemberSchema } from './schemas/trip-member.schema';
import {
  TripInvitation,
  TripInvitationSchema,
} from './schemas/trip-invitation.schema';
import {
  ItineraryDay,
  ItineraryDaySchema,
} from './schemas/itinerary-day.schema';
import {
  ItineraryItem,
  ItineraryItemSchema,
} from './schemas/itinerary-item.schema';
import { TripNote, TripNoteSchema } from './schemas/trip-note.schema';
import { TripExpense, TripExpenseSchema } from './schemas/trip-expense.schema';
import { SavedItem, SavedItemSchema } from './schemas/saved-item.schema';
import {
  AiGenerationJob,
  AiGenerationJobSchema,
} from './schemas/ai-generation-job.schema';
import {
  ItineraryVersion,
  ItineraryVersionSchema,
} from './schemas/itinerary-version.schema';
import {
  Notification,
  NotificationSchema,
} from './schemas/notification.schema';
import { PlaceReport, PlaceReportSchema } from './schemas/place-report.schema';
import { Feedback, FeedbackSchema } from './schemas/feedback.schema';
import { AuditLog, AuditLogSchema } from './schemas/audit-log.schema';
import {
  SearchSession,
  SearchSessionSchema,
} from './schemas/search-session.schema';

import { MasterDataItem, MasterDataItemSchema } from './schemas/master-data.schema';
import { MediaFile, MediaFileSchema } from './schemas/media-file.schema';

const MODELS = [
  { name: User.name, schema: UserSchema },
  { name: UserPreference.name, schema: UserPreferenceSchema },
  { name: RefreshToken.name, schema: RefreshTokenSchema },
  { name: PasswordResetToken.name, schema: PasswordResetTokenSchema },
  { name: Destination.name, schema: DestinationSchema },
  { name: Place.name, schema: PlaceSchema },
  { name: Trip.name, schema: TripSchema },
  { name: TripMember.name, schema: TripMemberSchema },
  { name: TripInvitation.name, schema: TripInvitationSchema },
  { name: ItineraryDay.name, schema: ItineraryDaySchema },
  { name: ItineraryItem.name, schema: ItineraryItemSchema },
  { name: TripNote.name, schema: TripNoteSchema },
  { name: TripExpense.name, schema: TripExpenseSchema },
  { name: SavedItem.name, schema: SavedItemSchema },
  { name: AiGenerationJob.name, schema: AiGenerationJobSchema },
  { name: ItineraryVersion.name, schema: ItineraryVersionSchema },
  { name: Notification.name, schema: NotificationSchema },
  { name: AuditLog.name, schema: AuditLogSchema },
  { name: SearchSession.name, schema: SearchSessionSchema },
  { name: PlaceReport.name, schema: PlaceReportSchema },
  { name: Feedback.name, schema: FeedbackSchema },
  { name: MasterDataItem.name, schema: MasterDataItemSchema },
  { name: MediaFile.name, schema: MediaFileSchema },
];

@Global()
@Module({
  imports: [MongooseModule.forFeature(MODELS)],
  exports: [MongooseModule],
})
export class DatabaseModule {}
