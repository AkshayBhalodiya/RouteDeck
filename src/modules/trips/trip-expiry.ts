import { Model } from 'mongoose';
import { TripStatus } from '../../common/enums';
import { TripDocument } from '../../database/schemas/trip.schema';

/**
 * A trip that is still PLANNING after its start date has passed is EXPIRED.
 * Trip dates are plain YYYY-MM-DD strings, so they compare as text.
 * "Today" is the UTC date.
 */
export function todayDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isPastStart(startDate: string, now: Date = new Date()): boolean {
  return !!startDate && startDate < todayDate(now);
}

/**
 * The status a trip should have, given its dates: PLANNING with a past start
 * becomes EXPIRED, and EXPIRED whose start moved to today or later goes back
 * to PLANNING. Every other status is left alone.
 */
export function expiryStatus(
  status: TripStatus,
  startDate: string,
  now: Date = new Date(),
): TripStatus {
  if (status === TripStatus.PLANNING && isPastStart(startDate, now)) {
    return TripStatus.EXPIRED;
  }
  if (status === TripStatus.EXPIRED && !isPastStart(startDate, now)) {
    return TripStatus.PLANNING;
  }
  return status;
}

/** Marks matching PLANNING trips with a past start date EXPIRED. Returns how many changed. */
export async function expireStalePlanningTrips(
  tripModel: Model<TripDocument>,
  filter: Record<string, any> = {},
  now: Date = new Date(),
): Promise<number> {
  const res = await tripModel.updateMany(
    {
      ...filter,
      deletedAt: null,
      status: TripStatus.PLANNING,
      startDate: { $lt: todayDate(now) },
    },
    { $set: { status: TripStatus.EXPIRED } },
  );
  return res.modifiedCount ?? 0;
}

/** Applies expiryStatus to one loaded trip and saves it if it changed. */
export async function syncTripExpiry(trip: TripDocument, now: Date = new Date()) {
  const next = expiryStatus(trip.status, trip.startDate, now);
  if (next !== trip.status) {
    trip.status = next;
    await trip.save();
  }
  return trip;
}
