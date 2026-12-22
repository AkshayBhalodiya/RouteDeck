import { Model } from 'mongoose';
import { TripStatus } from '../../common/enums';
import { TripDocument } from '../../database/schemas/trip.schema';

/**
 * Trip statuses that follow the calendar.
 *
 * - PLANNING whose start date has passed → EXPIRED (the trip never got confirmed).
 * - UPCOMING on or after its start date → ONGOING.
 * - UPCOMING or ONGOING after its end date → COMPLETED.
 *
 * DRAFT, CANCELLED and ARCHIVED never change by date. Trip dates are plain
 * YYYY-MM-DD strings, so they compare as text. "Today" is the UTC date.
 */
export function todayDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Moves a status forward along the calendar. Never moves it back, so a trip
 * someone marked Completed early stays Completed.
 */
export function dateStatus(
  status: TripStatus,
  startDate: string,
  endDate: string,
  now: Date = new Date(),
): TripStatus {
  const today = todayDate(now);
  switch (status) {
    case TripStatus.PLANNING:
      return startDate < today ? TripStatus.EXPIRED : status;
    case TripStatus.UPCOMING:
      if (endDate < today) return TripStatus.COMPLETED;
      return startDate <= today ? TripStatus.ONGOING : status;
    case TripStatus.ONGOING:
      return endDate < today ? TripStatus.COMPLETED : status;
    default:
      return status;
  }
}

/**
 * The status after someone changes a trip's dates: Expired goes back to
 * Planning, and Upcoming / Ongoing / Completed are worked out again from the
 * new dates (so moving a finished trip into the future makes it Upcoming).
 */
export function statusAfterDateChange(
  status: TripStatus,
  startDate: string,
  endDate: string,
  now: Date = new Date(),
): TripStatus {
  const today = todayDate(now);
  if (status === TripStatus.EXPIRED) {
    return dateStatus(TripStatus.PLANNING, startDate, endDate, now);
  }
  if (
    status === TripStatus.UPCOMING ||
    status === TripStatus.ONGOING ||
    status === TripStatus.COMPLETED
  ) {
    if (endDate < today) return TripStatus.COMPLETED;
    return startDate <= today ? TripStatus.ONGOING : TripStatus.UPCOMING;
  }
  return dateStatus(status, startDate, endDate, now);
}

/** Applies dateStatus to every matching trip in the database. Returns how many changed. */
export async function advanceTripStatuses(
  tripModel: Model<TripDocument>,
  filter: Record<string, any> = {},
  now: Date = new Date(),
): Promise<number> {
  const today = todayDate(now);
  const base = { ...filter, deletedAt: null };
  const results = await Promise.all([
    tripModel.updateMany(
      { ...base, status: TripStatus.PLANNING, startDate: { $lt: today } },
      { $set: { status: TripStatus.EXPIRED } },
    ),
    tripModel.updateMany(
      { ...base, status: { $in: [TripStatus.UPCOMING, TripStatus.ONGOING] }, endDate: { $lt: today } },
      { $set: { status: TripStatus.COMPLETED } },
    ),
    tripModel.updateMany(
      { ...base, status: TripStatus.UPCOMING, startDate: { $lte: today }, endDate: { $gte: today } },
      { $set: { status: TripStatus.ONGOING } },
    ),
  ]);
  return results.reduce((n, r) => n + (r.modifiedCount ?? 0), 0);
}

/** Applies dateStatus (or statusAfterDateChange) to one loaded trip and saves it if it changed. */
export async function syncTripStatus(
  trip: TripDocument,
  opts: { datesChanged?: boolean } = {},
  now: Date = new Date(),
) {
  const next = (opts.datesChanged ? statusAfterDateChange : dateStatus)(
    trip.status,
    trip.startDate,
    trip.endDate,
    now,
  );
  if (next !== trip.status) {
    trip.status = next;
    await trip.save();
  }
  return trip;
}
