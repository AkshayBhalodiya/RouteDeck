import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AccountStatus, NoteVisibility, TripRole } from '../../common/enums';
import { AiGenerationJob } from '../../database/schemas/ai-generation-job.schema';
import { Feedback } from '../../database/schemas/feedback.schema';
import { ItineraryDay } from '../../database/schemas/itinerary-day.schema';
import { ItineraryItem } from '../../database/schemas/itinerary-item.schema';
import { ItineraryVersion } from '../../database/schemas/itinerary-version.schema';
import { MediaFile } from '../../database/schemas/media-file.schema';
import { Notification } from '../../database/schemas/notification.schema';
import { PasswordResetToken } from '../../database/schemas/password-reset-token.schema';
import { PlaceReport } from '../../database/schemas/place-report.schema';
import { RefreshToken } from '../../database/schemas/refresh-token.schema';
import { SavedItem } from '../../database/schemas/saved-item.schema';
import { SearchSession } from '../../database/schemas/search-session.schema';
import { TripExpense } from '../../database/schemas/trip-expense.schema';
import { TripInvitation } from '../../database/schemas/trip-invitation.schema';
import { TripMember } from '../../database/schemas/trip-member.schema';
import { TripNote } from '../../database/schemas/trip-note.schema';
import { Trip } from '../../database/schemas/trip.schema';
import { UserPreference } from '../../database/schemas/user-preference.schema';
import { User } from '../../database/schemas/user.schema';

/**
 * Stands in for an erased person's id where a record must stay for others
 * (shared trip notes and expenses, feedback, place reports). No user has this id.
 */
export const DELETED_USER_ID = 'deleted-user';

export interface PurgeRunResult {
  purged: number;
  failed: number;
  /** True when the batch or time budget ran out before every due account was erased. */
  more: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Permanently erases accounts that were deleted more than `retentionDays` ago.
 * What is erased and what is kept matches the public /delete-account page.
 * Every step is safe to run twice, so a repeated or interrupted run just carries on.
 */
@Injectable()
export class AccountPurgeService {
  private readonly logger = new Logger(AccountPurgeService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<any>,
    @InjectModel(Trip.name) private readonly tripModel: Model<any>,
    @InjectModel(TripMember.name) private readonly memberModel: Model<any>,
    @InjectModel(TripInvitation.name) private readonly invitationModel: Model<any>,
    @InjectModel(ItineraryDay.name) private readonly dayModel: Model<any>,
    @InjectModel(ItineraryItem.name) private readonly itemModel: Model<any>,
    @InjectModel(ItineraryVersion.name) private readonly versionModel: Model<any>,
    @InjectModel(TripNote.name) private readonly noteModel: Model<any>,
    @InjectModel(TripExpense.name) private readonly expenseModel: Model<any>,
    @InjectModel(SavedItem.name) private readonly savedModel: Model<any>,
    @InjectModel(UserPreference.name) private readonly prefModel: Model<any>,
    @InjectModel(RefreshToken.name) private readonly refreshTokenModel: Model<any>,
    @InjectModel(PasswordResetToken.name) private readonly resetTokenModel: Model<any>,
    @InjectModel(Notification.name) private readonly notificationModel: Model<any>,
    @InjectModel(SearchSession.name) private readonly searchModel: Model<any>,
    @InjectModel(AiGenerationJob.name) private readonly aiJobModel: Model<any>,
    @InjectModel(MediaFile.name) private readonly mediaModel: Model<any>,
    @InjectModel(Feedback.name) private readonly feedbackModel: Model<any>,
    @InjectModel(PlaceReport.name) private readonly reportModel: Model<any>,
  ) {}

  async purgeExpired(
    retentionDays: number,
    opts: { limit?: number; timeBudgetMs?: number; now?: Date } = {},
  ): Promise<PurgeRunResult> {
    const limit = opts.limit ?? 50;
    const started = Date.now();
    const budget = opts.timeBudgetMs ?? 8_000;
    const cutoff = new Date((opts.now ?? new Date()).getTime() - retentionDays * DAY_MS);

    const due = await this.userModel
      .find({ accountStatus: AccountStatus.DELETED, deletedAt: { $ne: null, $lte: cutoff } })
      .select('_id email')
      .sort({ deletedAt: 1 })
      .limit(limit + 1)
      .lean()
      .exec();

    let purged = 0;
    let failed = 0;
    for (const user of due.slice(0, limit)) {
      if (Date.now() - started > budget) {
        return { purged, failed, more: true };
      }
      try {
        await this.purgeUser(String(user._id), String(user.email ?? ""));
        purged++;
        this.logger.log(`Permanently erased deleted account ${user._id}`);
      } catch (err) {
        failed++;
        this.logger.error(`Could not erase account ${user._id}: ${(err as Error).message}`);
      }
    }
    return { purged, failed, more: due.length > limit };
  }

  async purgeUser(userId: string, email: string) {
    // 1. Trips the person owns: hand shared ones to another member, erase the rest.
    const owned = await this.tripModel.find({ ownerId: userId }).select('_id deletedAt').lean().exec();
    const eraseTripIds: string[] = [];
    for (const trip of owned) {
      const heir = trip.deletedAt
        ? null
        : await this.memberModel
            .findOne({ tripId: trip._id, userId: { $ne: userId } })
            .sort({ role: 1, joinedAt: 1 })
            .exec();
      if (heir) {
        await this.tripModel.updateOne({ _id: trip._id }, { ownerId: heir.userId }).exec();
        heir.role = TripRole.OWNER;
        await heir.save();
      } else {
        eraseTripIds.push(String(trip._id));
      }
    }
    if (eraseTripIds.length) {
      const inTrips = { tripId: { $in: eraseTripIds } };
      await Promise.all([
        this.itemModel.deleteMany(inTrips).exec(),
        this.dayModel.deleteMany(inTrips).exec(),
        this.versionModel.deleteMany(inTrips).exec(),
        this.noteModel.deleteMany(inTrips).exec(),
        this.expenseModel.deleteMany(inTrips).exec(),
        this.invitationModel.deleteMany(inTrips).exec(),
        this.memberModel.deleteMany(inTrips).exec(),
      ]);
      await this.tripModel.deleteMany({ _id: { $in: eraseTripIds } }).exec();
    }

    // 2. Trips other people keep: drop private notes, keep shared work without the person's id.
    await this.noteModel.deleteMany({ authorId: userId, visibility: NoteVisibility.PRIVATE }).exec();
    await Promise.all([
      this.noteModel.updateMany({ authorId: userId }, { $set: { authorId: DELETED_USER_ID } }).exec(),
      this.expenseModel.updateMany({ paidBy: userId }, { $set: { paidBy: DELETED_USER_ID } }).exec(),
      this.expenseModel.updateMany({ createdBy: userId }, { $set: { createdBy: DELETED_USER_ID } }).exec(),
      this.versionModel.updateMany({ createdBy: userId }, { $set: { createdBy: DELETED_USER_ID } }).exec(),
      this.memberModel.updateMany({ invitedBy: userId }, { $set: { invitedBy: null } }).exec(),
      this.invitationModel.updateMany({ invitedBy: userId }, { $set: { invitedBy: DELETED_USER_ID } }).exec(),
    ]);
    await this.memberModel.deleteMany({ userId }).exec();
    await this.invitationModel
      .deleteMany({ $or: [{ invitedUserId: userId }, ...(email ? [{ email: email.toLowerCase() }] : [])] })
      .exec();

    // 3. Personal data that only matters to the person.
    await Promise.all([
      this.savedModel.deleteMany({ userId }).exec(),
      this.prefModel.deleteMany({ userId }).exec(),
      this.refreshTokenModel.deleteMany({ userId }).exec(),
      this.resetTokenModel.deleteMany({ userId }).exec(),
      this.notificationModel.deleteMany({ userId }).exec(),
      this.searchModel.deleteMany({ userId }).exec(),
      this.aiJobModel.deleteMany({ userId }).exec(),
      this.mediaModel.deleteMany({ uploadedBy: userId, purpose: 'PROFILE' }).exec(),
    ]);

    // 4. Kept to improve the app, without anything that points back to the person.
    await Promise.all([
      this.feedbackModel.updateMany({ userId }, { $set: { userId: DELETED_USER_ID } }).exec(),
      this.reportModel.updateMany({ userId }, { $set: { userId: DELETED_USER_ID } }).exec(),
      this.mediaModel.updateMany({ uploadedBy: userId }, { $set: { uploadedBy: DELETED_USER_ID } }).exec(),
    ]);

    // 5. The account itself, last, so an interrupted run is picked up again next time.
    await this.userModel.deleteOne({ _id: userId, accountStatus: AccountStatus.DELETED }).exec();
  }
}
