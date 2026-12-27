import { Model } from 'mongoose';
import { TripStatus } from '../../common/enums';
import { ItineraryItem } from '../../database/schemas/itinerary-item.schema';
import { TripDocument } from '../../database/schemas/trip.schema';

/**
 * Trip statuses that follow the calendar.
 *
 * - PLANNING that is fully planned (every trip day has a stop), from its start
 *   date to its end date → ONGOING.
 * - PLANNING whose start date has passed and is not fully planned → EXPIRED
 *   (the trip never got confirmed).
 * - UPCOMING on or after its start date → ONGOING.
 * - UPCOMING or ONGOING after its end date → COMPLETED.
 *
 * DRAFT, CANCELLED and ARCHIVED never change by date. Trip dates are plain
 * YYYY-MM-DD strings, so they compare as text. "Today" is the date in India
 * (IST, UTC+5:30, no daylight saving), so a new day starts at midnight IST.
 */
const IST_OFFSET_MS = 330 * 60_000;

export function todayDate(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Number of calendar days from startDate to endDate, both included. */
export function tripLengthDays(startDate: string, endDate: string): number {
  const ms = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

/** True when the itinerary has a stop on as many days as the trip is long. */
export function isFullyPlanned(
  plannedDays: number,
  startDate: string,
  endDate: string,
): boolean {
  return plannedDays > 0 && plannedDays >= tripLengthDays(startDate, endDate);
}

export interface DateStatusOptions {
  /** Every trip day has at least one stop. Lets a PLANNING trip start (→ ONGOING). */
  fullyPlanned?: boolean;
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
  opts: DateStatusOptions = {},
): TripStatus {
  const today = todayDate(now);
  switch (status) {
    case TripStatus.PLANNING:
      if (opts.fullyPlanned && startDate <= today && endDate >= today) {
        return TripStatus.ONGOING;
      }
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
  opts: DateStatusOptions = {},
): TripStatus {
  const today = todayDate(now);
  if (status === TripStatus.EXPIRED) {
    return dateStatus(TripStatus.PLANNING, startDate, endDate, now, opts);
  }
  if (
    status === TripStatus.UPCOMING ||
    status === TripStatus.ONGOING ||
    status === TripStatus.COMPLETED
  ) {
    if (endDate < today) return TripStatus.COMPLETED;
    return startDate <= today ? TripStatus.ONGOING : TripStatus.UPCOMING;
  }
  return dateStatus(status, startDate, endDate, now, opts);
}

/** Itinerary days with at least one stop, per trip id. */
export async function plannedDaysByTrip(
  itemModel: Model<any>,
  tripIds: string[],
): Promise<Map<string, number>> {
  if (!tripIds.length) return new Map();
  const rows: { _id: string; days: number }[] = await itemModel
    .aggregate([
      { $match: { tripId: { $in: tripIds } } },
      { $group: { _id: '$tripId', dayIds: { $addToSet: '$itineraryDayId' } } },
      { $project: { days: { $size: '$dayIds' } } },
    ])
    .exec();
  return new Map(rows.map((r) => [r._id, r.days]));
}

/** The itinerary item model, from the same connection as the trip model. */
function itemModelFor(tripModel: Model<any>): Model<any> {
  return tripModel.db.model(ItineraryItem.name);
}

/** Whether one trip has a stop on every day. */
export async function tripIsFullyPlanned(trip: TripDocument): Promise<boolean> {
  const planned = await plannedDaysByTrip(
    itemModelFor(trip.$model() as Model<any>),
    [trip._id],
  );
  return isFullyPlanned(planned.get(trip._id) ?? 0, trip.startDate, trip.endDate);
}

/** Applies dateStatus to every matching trip in the database. Returns how many changed. */
export async function advanceTripStatuses(
  tripModel: Model<TripDocument>,
  filter: Record<string, any> = {},
  now: Date = new Date(),
): Promise<number> {
  const today = todayDate(now);
  const base = { ...filter, deletedAt: null };

  // Fully planned PLANNING trips start on their start day. This runs first so
  // the expiry below doesn't catch a planned trip whose start day has passed.
  const starting = await tripModel
    .find(
      { ...base, status: TripStatus.PLANNING, startDate: { $lte: today }, endDate: { $gte: today } },
      { _id: 1, startDate: 1, endDate: 1 },
    )
    .lean()
    .exec();
  let started = 0;
  if (starting.length) {
    const planned = await plannedDaysByTrip(
      itemModelFor(tripModel),
      starting.map((t: any) => t._id),
    );
    const ids = starting
      .filter((t: any) => isFullyPlanned(planned.get(t._id) ?? 0, t.startDate, t.endDate))
      .map((t: any) => t._id);
    if (ids.length) {
      const r = await tripModel.updateMany(
        { _id: { $in: ids }, status: TripStatus.PLANNING },
        { $set: { status: TripStatus.ONGOING } },
      );
      started = r.modifiedCount ?? 0;
    }
  }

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
  return results.reduce((n, r) => n + (r.modifiedCount ?? 0), started);
}

/** Applies dateStatus (or statusAfterDateChange) to one loaded trip and saves it if it changed. */
export async function syncTripStatus(
  trip: TripDocument,
  opts: { datesChanged?: boolean; fullyPlanned?: boolean } = {},
  now: Date = new Date(),
) {
  // Only a Planning (or, after a date change, Expired) trip cares whether it is fully planned.
  const needsPlan =
    trip.status === TripStatus.PLANNING ||
    (opts.datesChanged && trip.status === TripStatus.EXPIRED);
  const fullyPlanned =
    opts.fullyPlanned ?? (needsPlan ? await tripIsFullyPlanned(trip) : false);
  const next = (opts.datesChanged ? statusAfterDateChange : dateStatus)(
    trip.status,
    trip.startDate,
    trip.endDate,
    now,
    { fullyPlanned },
  );
  if (next !== trip.status) {
    trip.status = next;
    await trip.save();
  }
  return trip;
}
