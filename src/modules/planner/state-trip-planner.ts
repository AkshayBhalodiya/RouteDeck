/**
 * Plans a trip across several cities of a state (no AI): each city gets its days planned
 * by the one-city planner, and the first day in each new city starts with the drive from
 * the last one, with the best places on the way as stops (Surkanda Devi on the way from
 * Mussoorie to Kanatal). Pure: the data (places, drives) is looked up by the caller.
 */
import { ItineraryItemType, TravelPace } from '../../common/enums';
import { PACE_RULES, PlannedDay, PlannedItem, PlannerInput, PlannerPlace, PlanResult, placeScore, planItinerary, visitMinutes } from './auto-planner';
import { DrivePoint, estimateDriveMinutes, km, RouteLeg, stopsOnTheWay } from './state-route';

/** When the drive to the next city starts. */
export const DRIVE_START_MIN = 8 * 60 + 30;
/** Most minutes at a stop on the way. */
const MAX_STOP_MIN = 75;

export interface LegDrive {
  minutes: number;
  km: number;
  path: DrivePoint[];
}

export interface StateTripInput extends Omit<PlannerInput, 'places' | 'base'> {
  legs: RouteLeg[];
  /** Places to see from each city (its own and those of cities a short ride away). */
  placesByCity: Map<string, PlannerPlace[]>;
  /** Places anywhere in the state, for stops on the drives. */
  allPlaces: PlannerPlace[];
  /** The road from leg i-1 to leg i (index i), or null to estimate. */
  drives: (LegDrive | null)[];
}

export interface StateTripCity {
  destinationId: string;
  name: string;
  days: number;
  /** Drive from the city before, when there is one. */
  driveFromPrevious: { minutes: number; km: number; estimated: boolean; stops: string[] } | null;
}

export interface StatePlanResult extends PlanResult {
  cities: StateTripCity[];
}

export function planStateTrip(input: StateTripInput): StatePlanResult {
  const total = input.legs.reduce((s, l) => s + l.days, 0);
  if (total !== input.dates.length) throw new Error(`The cities have ${total} days but the trip has ${input.dates.length}`);
  const pace = PACE_RULES[input.pace] ?? PACE_RULES[TravelPace.BALANCED];
  const interests = [...new Set(input.interests.map((i) => i.trim().toUpperCase()).filter(Boolean))];
  const currency = (input.currency || 'USD').toUpperCase();
  const used = new Set<string>();
  const days: PlannedDay[] = [];
  const cities: StateTripCity[] = [];
  const notes: string[] = [];
  let available = 0;
  let scheduled = 0;
  const freeDays: number[] = [];
  let dayOffset = 0;
  const travel = input.travel ?? {};

  input.legs.forEach((leg, i) => {
    const dates = input.dates.slice(dayOffset, dayOffset + leg.days);
    const prev = i > 0 ? input.legs[i - 1] : null;
    const isLast = i === input.legs.length - 1;
    const lead: PlannedItem[] = [];
    let legTravel: PlannerInput['travel'] = {};
    let drive: StateTripCity['driveFromPrevious'] = null;

    if (!prev) {
      legTravel = { startTime: travel.startTime, arrival: travel.arrival };
    } else {
      // The drive from the last city, with stops on the way.
      const road = input.drives[i] ?? null;
      const minutes = road?.minutes ?? estimateDriveMinutes(prev, leg);
      const roadKm = road?.km ?? Math.round(km(prev.latitude, prev.longitude, leg.latitude, leg.longitude) * 1.4);
      // Places seen from either city aren't stops on the way (Ram Jhula is part of Rishikesh).
      const inCity = new Set([...(input.placesByCity.get(prev.cityId) || []), ...(input.placesByCity.get(leg.cityId) || [])].map((p) => p.id));
      const candidates = input.allPlaces
        .filter((p) => !used.has(p.id) && !inCity.has(p.id) && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && !isMeal(p))
        .map((p) => ({ ...p, score: placeScore(p, interests, (input.children || 0) > 0) }));
      const stops = stopsOnTheWay(prev, leg, candidates, road?.path, 2);
      let t = DRIVE_START_MIN;
      let driven = 0;
      for (const stop of stops) {
        const part = Math.max(15, roundTo(minutes * share(prev, leg, stop) - driven, 5));
        lead.push(driveItem(`Drive to ${stop.name}`, `On the way from ${prev.name} to ${leg.name}.`, t, part, currency));
        t += part;
        driven += part;
        const stay = Math.min(MAX_STOP_MIN, visitMinutes(stop, pace));
        lead.push({
          type: ItineraryItemType.PLACE,
          placeId: stop.id,
          name: stop.name,
          description: `A stop on the way to ${leg.name}.`,
          startTime: fmt(t),
          endTime: fmt(t + stay),
          durationMinutes: stay,
          latitude: stop.latitude,
          longitude: stop.longitude,
          locationName: stop.address || stop.name,
          estimatedCost: 0,
          currency,
        });
        used.add(stop.id);
        t += stay;
      }
      const rest = Math.max(15, roundTo(minutes - driven, 5));
      lead.push(driveItem(`Drive to ${leg.name}`, `About ${hm(minutes)} on the road from ${prev.name} in all (${roadKm} km${road ? '' : ', estimated'}). Check in and freshen up.`, t, rest, currency));
      t += rest;
      // Time to check in before seeing the new city.
      legTravel = { startTime: fmt(Math.min(t + 30, 23 * 60)) };
      drive = { minutes, km: roadKm, estimated: !road, stops: stops.map((s) => s.name) };
    }
    if (isLast) legTravel = { ...legTravel, departure: travel.departure };

    const pool = (input.placesByCity.get(leg.cityId) || []).filter((p) => !used.has(p.id));
    const plan = planItinerary({
      dates,
      interests: input.interests,
      pace: input.pace,
      adults: input.adults,
      children: input.children,
      currency,
      places: pool,
      base: { latitude: leg.latitude, longitude: leg.longitude },
      travel: legTravel,
    });
    available += pool.length;
    plan.days.forEach((d, k) => {
      const dayNumber = dayOffset + k + 1;
      d.items.forEach((it) => it.placeId && used.add(it.placeId));
      const items = k === 0 && lead.length ? [...lead, ...d.items] : d.items;
      const what = d.title.replace(/^Day \d+: ?/, '');
      const title = k === 0 && prev
        ? `Day ${dayNumber}: ${prev.name} to ${leg.name}${what && !/^(Free day|Departure)$/.test(what) ? `, ${what}` : ''}`
        : `Day ${dayNumber}: ${leg.name}${what && what !== 'Free day' ? `, ${what}` : ''}`;
      if (!items.some((x) => x.type !== ItineraryItemType.TRANSPORT)) freeDays.push(dayNumber);
      scheduled += items.filter((x) => x.type === ItineraryItemType.PLACE).length;
      days.push({ dayNumber, date: d.date, title, items });
    });
    for (const n of plan.summary.notes) notes.push(`${leg.name}: ${n}`);
    cities.push({ destinationId: leg.cityId, name: leg.name, days: leg.days, driveFromPrevious: drive });
    dayOffset += leg.days;
  });

  if (cities.some((c) => c.driveFromPrevious?.estimated)) notes.push('Some drive times are estimates. Check the road before you set off.');
  return {
    days,
    cities,
    summary: {
      pace: PACE_RULES[input.pace] ? String(input.pace) : TravelPace.BALANCED,
      interests,
      placesAvailable: available,
      placesScheduled: scheduled,
      freeDays,
      notes,
    },
  };
}

const MEALS = new Set(['RESTAURANT', 'CAFE']);
function isMeal(p: PlannerPlace) {
  return MEALS.has(p.category);
}

/** How far along the drive a stop is (0..1), by straight-line distance. */
function share(a: DrivePoint, b: DrivePoint, p: DrivePoint) {
  const da = km(a.latitude, a.longitude, p.latitude, p.longitude);
  const db = km(b.latitude, b.longitude, p.latitude, p.longitude);
  return da + db > 0 ? da / (da + db) : 0.5;
}

function driveItem(name: string, description: string, start: number, minutes: number, currency: string): PlannedItem {
  return {
    type: ItineraryItemType.TRANSPORT,
    placeId: null,
    name,
    description,
    startTime: fmt(start),
    endTime: fmt(Math.min(start + minutes, 23 * 60 + 59)),
    durationMinutes: minutes,
    latitude: null,
    longitude: null,
    locationName: null,
    estimatedCost: 0,
    currency,
  };
}

function roundTo(n: number, step: number) {
  return Math.round(n / step) * step;
}

function fmt(min: number) {
  const m = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function hm(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}
