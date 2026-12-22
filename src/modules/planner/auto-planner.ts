/**
 * Rule-based itinerary planner (no AI).
 *
 * Given a destination's places and the traveller's preferences, it picks places
 * and gives each a day and a time:
 *   - places that match the traveller's interests (category or tag) score higher,
 *     then rating, popularity, "Landmark" places and kid-friendly places for families;
 *   - each day is filled in time order, always choosing the best next place that is
 *     open on that date at the time the traveller would get there, so the visit fits
 *     inside the opening hours and the day;
 *   - travel time to the next place counts against it, so a day stays in one area;
 *   - places best seen at a time of day (sunset spots, night markets) wait for that time;
 *   - pace sets the length of the day, the number of stops and how long each visit is;
 *   - a lunch stop is added around midday (a nearby restaurant or café when there is one);
 *   - day 1 starts at the traveller's start time, or after a booked arrival plus time to reach
 *     the stay; the last day ends in time to reach a booked departure. Both tickets become stops.
 *
 * Pure and deterministic: the same input always gives the same plan.
 */
import { ItineraryItemType, PlaceCategory, PlaceTag, TimeOfDay, TravelPace } from '../../common/enums';
import { WEEK_DAY_BY_INDEX } from '../../common/constants/place-meta';

export interface PlannerPlace {
  id: string;
  name: string;
  category: string;
  tags?: string[] | null;
  rating?: number | null;
  reviewCount?: number | null;
  latitude: number;
  longitude: number;
  address?: string | null;
  openingHours?: {
    weekly?: { day: string; closed?: boolean; periods?: { open: string; close: string }[] }[];
    specialDays?: { date: string; closed?: boolean; periods?: { open: string; close: string }[] }[];
  } | null;
  entryFee?: { isFree?: boolean; prices?: { label?: string; amount: number; currency?: string }[] } | null;
  visitDuration?: { minMinutes?: number; maxMinutes?: number } | null;
  bestTimeToVisit?: { timeOfDay?: string[] } | null;
}

export interface PlannerInput {
  /** One date (YYYY-MM-DD) per trip day, in order. */
  dates: string[];
  /** App interests (HISTORY, NATURE, …) or any place category / tag value. */
  interests: string[];
  pace: TravelPace | string;
  adults: number;
  children: number;
  /** Currency for items with no known price. */
  currency: string;
  places: PlannerPlace[];
  /** Where each day starts (the destination's centre). Defaults to the middle of the places. */
  base?: { latitude: number; longitude: number } | null;
  /** Start time on day 1 and booked tickets (times are HH:mm, local). */
  travel?: PlannerTravel | null;
}

export interface PlannerTicket {
  /** FLIGHT | TRAIN | BUS | CAR | OTHER */
  mode: string;
  time: string;
  reference?: string;
}

export interface PlannerTravel {
  startTime?: string;
  arrival?: PlannerTicket;
  departure?: PlannerTicket;
}

export interface PlannedItem {
  type: ItineraryItemType;
  placeId: string | null;
  name: string;
  description: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  latitude: number | null;
  longitude: number | null;
  locationName: string | null;
  estimatedCost: number;
  currency: string;
}

export interface PlannedDay {
  dayNumber: number;
  date: string;
  title: string;
  items: PlannedItem[];
}

export interface PlanSummary {
  pace: string;
  interests: string[];
  placesAvailable: number;
  placesScheduled: number;
  /** Day numbers left without any place. */
  freeDays: number[];
  /** Short notes for the traveller (missing data, too few places, …). */
  notes: string[];
}

export interface PlanResult {
  days: PlannedDay[];
  summary: PlanSummary;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

interface PaceRule {
  dayStart: number;
  dayEnd: number;
  maxStops: number;
  /** 0 = shortest visit time on file, 1 = longest. */
  visitLength: number;
}

export const PACE_RULES: Record<string, PaceRule> = {
  [TravelPace.RELAXED]: { dayStart: 10 * 60, dayEnd: 18 * 60, maxStops: 3, visitLength: 1 },
  [TravelPace.BALANCED]: { dayStart: 9 * 60, dayEnd: 19 * 60, maxStops: 4, visitLength: 0.5 },
  [TravelPace.PACKED]: { dayStart: 8 * 60, dayEnd: 21 * 60, maxStops: 6, visitLength: 0 },
};

const C = PlaceCategory;
const T = PlaceTag;

/** What each app interest means in place categories and tags. */
export const INTEREST_MATCH: Record<string, { categories: string[]; tags: string[] }> = {
  HISTORY: { categories: [C.HISTORICAL_PLACE, C.MUSEUM], tags: [T.HISTORY, T.ARCHITECTURE, T.CULTURE] },
  NATURE: { categories: [C.NATURE_PARK, C.BEACH], tags: [T.NATURE, T.WILDLIFE, T.MOUNTAINS, T.HIKING, T.VIEWPOINT] },
  ADVENTURE: { categories: [C.ADVENTURE_ACTIVITY], tags: [T.ADVENTURE, T.WATER_SPORTS, T.HIKING] },
  SHOPPING: { categories: [C.SHOPPING], tags: [T.SHOPPING] },
  FOOD: { categories: [C.RESTAURANT, C.CAFE], tags: [T.FOOD] },
  NIGHTLIFE: { categories: [C.ENTERTAINMENT], tags: [T.NIGHTLIFE] },
  PHOTOGRAPHY: { categories: [], tags: [T.PHOTOGRAPHY, T.VIEWPOINT, T.SUNSET, T.ARCHITECTURE] },
  RELAXATION: { categories: [C.BEACH, C.NATURE_PARK], tags: [T.WELLNESS, T.BEACH, T.ROMANTIC] },
  CULTURE: { categories: [C.MUSEUM, C.HISTORICAL_PLACE, C.RELIGIOUS_PLACE], tags: [T.CULTURE, T.ART] },
  SPIRITUAL: { categories: [C.RELIGIOUS_PLACE], tags: [T.RELIGIOUS] },
  BEACH: { categories: [C.BEACH], tags: [T.BEACH, T.WATER_SPORTS] },
};

/** Visit length (minutes) when a place has none on file. */
const DEFAULT_VISIT_MINUTES: Record<string, number> = {
  [C.TOURIST_ATTRACTION]: 90,
  [C.HISTORICAL_PLACE]: 120,
  [C.MUSEUM]: 120,
  [C.RESTAURANT]: 60,
  [C.CAFE]: 45,
  [C.SHOPPING]: 90,
  [C.ADVENTURE_ACTIVITY]: 180,
  [C.BEACH]: 120,
  [C.NATURE_PARK]: 90,
  [C.RELIGIOUS_PLACE]: 45,
  [C.ENTERTAINMENT]: 120,
};
const FALLBACK_VISIT_MINUTES = 60;

const MEAL_CATEGORIES = new Set<string>([C.RESTAURANT, C.CAFE]);
const LUNCH_FROM = 12 * 60;
const LUNCH_UNTIL = 15 * 60; // no lunch stop starts after this
const LUNCH_EARLIEST = 11 * 60 + 30;
const LUNCH_LATEST_END = 14 * 60 + 30;
const LUNCH_MINUTES = 60;
const LUNCH_MAX_KM = 2.5;
const EVENING_FROM = 16 * 60;
const LATE_TIMES = new Set<string>([TimeOfDay.EVENING, TimeOfDay.NIGHT]);
/** Longest wait for a place to open before it is skipped for that slot. */
const MAX_WAIT = 60;
/** A day with less free time than this gets no sightseeing. */
const MIN_SIGHTSEEING = 60;

/** Minutes from a booked arrival until the traveller is out sightseeing (reach the stay, drop bags). */
export const ARRIVAL_BUFFER: Record<string, number> = { FLIGHT: 90, TRAIN: 60, BUS: 60, CAR: 30, OTHER: 60 };
/** Minutes before a booked departure that the traveller heads off (travel there, check-in). */
export const DEPARTURE_BUFFER: Record<string, number> = { FLIGHT: 180, TRAIN: 60, BUS: 60, CAR: 30, OTHER: 60 };
const MODE_NAMES: Record<string, string> = { FLIGHT: 'flight', TRAIN: 'train', BUS: 'bus', CAR: 'car', OTHER: 'transport' };
const modeName = (m: string) => MODE_NAMES[m] ?? 'transport';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const validTime = (t?: string | null): t is string => typeof t === 'string' && HHMM.test(t);
const hm = (min: number) => (min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};
export const fmt = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const roundUp = (min: number, step: number) => Math.ceil(min / step) * step;

export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Rough door-to-door time: a short walk, city roads at ~25 km/h, or highway at ~45 km/h, plus 10 minutes. */
export function travelMinutes(km: number): number {
  if (km < 0.5) return 5;
  const speed = km > 15 ? 45 : 25;
  return roundUp(((km * 1.3) / speed) * 60 + 10, 5);
}

function timeOfDayAt(min: number): TimeOfDay {
  if (min < 8 * 60) return TimeOfDay.EARLY_MORNING;
  if (min < 12 * 60) return TimeOfDay.MORNING;
  if (min < 16 * 60) return TimeOfDay.AFTERNOON;
  if (min < 20 * 60) return TimeOfDay.EVENING;
  return TimeOfDay.NIGHT;
}

function preferredTimes(p: PlannerPlace): string[] {
  const list = p.bestTimeToVisit?.timeOfDay?.filter(Boolean) ?? [];
  if (list.length) return list;
  if (p.tags?.includes(T.SUNSET)) return [TimeOfDay.EVENING];
  if (p.tags?.includes(T.NIGHTLIFE)) return [TimeOfDay.EVENING, TimeOfDay.NIGHT];
  return [];
}

export function visitMinutes(p: PlannerPlace, pace: PaceRule): number {
  const min = Number(p.visitDuration?.minMinutes) || 0;
  const max = Number(p.visitDuration?.maxMinutes) || 0;
  let minutes: number;
  if (min && max) minutes = min + (max - min) * pace.visitLength;
  else minutes = min || max || DEFAULT_VISIT_MINUTES[p.category] || FALLBACK_VISIT_MINUTES;
  return Math.min(360, Math.max(20, roundUp(minutes, 15)));
}

/**
 * Opening periods (minutes, end may pass 24:00) for a date.
 * null = closed that day; undefined = no hours on file.
 */
export function openPeriods(p: PlannerPlace, date: string): [number, number][] | null | undefined {
  const hours = p.openingHours;
  if (!hours) return undefined;
  const special = hours.specialDays?.find((d) => d.date === date);
  const weekday = WEEK_DAY_BY_INDEX[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const entry = special ?? hours.weekly?.find((w) => w.day === weekday);
  if (!entry) return undefined;
  if (entry.closed) return null;
  if (!entry.periods?.length) return undefined;
  return entry.periods.map((pr) => {
    const open = toMin(pr.open);
    let close = toMin(pr.close);
    if (close <= open) close += 1440;
    return [open, close] as [number, number];
  });
}

/** Earliest start at or after `arrive` that fits the visit in an opening period and the day. */
function fitVisit(periods: [number, number][] | undefined, arrive: number, duration: number, dayEnd: number): number | null {
  const windows = periods ?? [[0, 1440]];
  let best: number | null = null;
  for (const [open, close] of windows) {
    const start = Math.max(arrive, open);
    if (start - arrive > MAX_WAIT) continue;
    if (start + duration > Math.min(close, dayEnd)) continue;
    if (best === null || start < best) best = start;
  }
  return best;
}

/** The interests a place matches, by name. */
export function matchedInterests(p: PlannerPlace, interests: string[]): string[] {
  const tags = new Set(p.tags ?? []);
  return interests.filter((i) => {
    const rule = INTEREST_MATCH[i];
    if (rule && (rule.categories.includes(p.category) || rule.tags.some((t) => tags.has(t)))) return true;
    // Any category or tag value works directly as an interest too.
    return p.category === i || tags.has(i);
  });
}

export function placeScore(p: PlannerPlace, interests: string[], hasChildren: boolean): number {
  let score = typeof p.rating === 'number' ? p.rating : 3;
  score += Math.min(2, Math.log10((p.reviewCount ?? 0) + 1) / 2);
  if (p.tags?.includes(T.LANDMARK)) score += 1.5;
  if (hasChildren && (p.tags?.includes(T.KIDS) || p.tags?.includes(T.FAMILY))) score += 1.5;
  if (interests.length) {
    const n = matchedInterests(p, interests).length;
    score += n ? 3 + Math.min(n - 1, 2) : -2;
  }
  return score;
}

/** Entry cost for the group, from the place's prices (adult price, child price when listed). */
export function entryCost(p: PlannerPlace, adults: number, children: number): { amount: number; currency?: string; known: boolean } {
  const fee = p.entryFee;
  if (fee?.isFree) return { amount: 0, known: true };
  const prices = (fee?.prices ?? []).filter((x) => typeof x?.amount === 'number');
  if (!prices.length) return { amount: 0, known: false };
  const isChild = (l?: string) => /child|kid/i.test(l ?? '');
  const adult = prices.find((x) => !/child|kid|student|senior|foreign/i.test(x.label ?? '')) ?? prices[0];
  const child = prices.find((x) => isChild(x.label));
  const amount = adult.amount * adults + (child ?? adult).amount * children;
  return { amount: Math.round(amount * 100) / 100, currency: adult.currency, known: true };
}

const LABELS: Record<string, string> = {
  HISTORY: 'history', NATURE: 'nature', ADVENTURE: 'adventure', SHOPPING: 'shopping', FOOD: 'food',
  NIGHTLIFE: 'nightlife', PHOTOGRAPHY: 'photography', RELAXATION: 'relaxation', CULTURE: 'culture',
  SPIRITUAL: 'spiritual places', BEACH: 'beaches',
};
const label = (i: string) => LABELS[i] ?? i.toLowerCase().replace(/_/g, ' ');

function reasonFor(p: PlannerPlace, interests: string[], hasChildren: boolean): string {
  const parts: string[] = [];
  const m = matchedInterests(p, interests);
  if (m.length) parts.push(`Matches your interest in ${m.map(label).join(', ')}`);
  if (p.tags?.includes(T.LANDMARK)) parts.push('Must-see landmark');
  if (hasChildren && (p.tags?.includes(T.KIDS) || p.tags?.includes(T.FAMILY))) parts.push('Good for kids');
  if (!parts.length && typeof p.rating === 'number') parts.push(`Rated ${p.rating}`);
  return parts.length ? `${parts.join('. ')}.` : 'Popular in this destination.';
}

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

/** Median point of the places, so one far-away place doesn't move it. */
function middleOf(places: PlannerPlace[]): { latitude: number; longitude: number } | null {
  if (!places.length) return null;
  const mid = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  return { latitude: mid(places.map((p) => p.latitude)), longitude: mid(places.map((p) => p.longitude)) };
}

export function planItinerary(input: PlannerInput): PlanResult {
  const pace = PACE_RULES[input.pace] ?? PACE_RULES[TravelPace.BALANCED];
  const interests = [...new Set(input.interests.map((i) => i.trim().toUpperCase()).filter(Boolean))];
  const adults = Math.max(1, input.adults || 1);
  const children = Math.max(0, input.children || 0);
  const hasChildren = children > 0;
  const wantsFood = interests.includes('FOOD');

  const places = input.places.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  const score = new Map(places.map((p) => [p.id, placeScore(p, interests, hasChildren)]));
  // Restaurants and cafés are lunch stops, and sights too only for food lovers.
  const sights = places.filter((p) => wantsFood || !MEAL_CATEGORIES.has(p.category));
  const meals = places.filter((p) => MEAL_CATEGORIES.has(p.category));
  const used = new Set<string>();
  const base = input.base && Number.isFinite(input.base.latitude) && Number.isFinite(input.base.longitude)
    ? input.base
    : middleOf(places);

  let unknownHours = 0;
  let unknownFees = 0;

  // Travel: when day 1 starts and the last day ends.
  const travel = input.travel ?? {};
  const arrival = travel.arrival && validTime(travel.arrival.time) ? travel.arrival : null;
  const departure = travel.departure && validTime(travel.departure.time) ? travel.departure : null;
  const startTime = !arrival && validTime(travel.startTime) ? toMin(travel.startTime) : null;
  const arrivalBuffer = arrival ? (ARRIVAL_BUFFER[arrival.mode] ?? ARRIVAL_BUFFER.OTHER) : 0;
  const departureBuffer = departure ? (DEPARTURE_BUFFER[departure.mode] ?? DEPARTURE_BUFFER.OTHER) : 0;
  const lastIdx = input.dates.length - 1;
  /** Free time for sightseeing on a day: [start, end] in minutes. */
  const windowFor = (idx: number): [number, number] => {
    let start = pace.dayStart;
    let end = pace.dayEnd;
    if (idx === 0 && arrival) start = Math.max(pace.dayStart, roundUp(toMin(arrival.time) + arrivalBuffer, 15));
    else if (idx === 0 && startTime !== null) start = roundUp(startTime, 15);
    if (idx === lastIdx && departure) end = Math.min(pace.dayEnd, toMin(departure.time) - departureBuffer);
    return [start, end];
  };
  const ticketItem = (t: PlannerTicket, kind: 'arrival' | 'departure'): PlannedItem => {
    const at = toMin(t.time);
    const mode = modeName(t.mode);
    const buffer = kind === 'arrival' ? arrivalBuffer : departureBuffer;
    const start = kind === 'arrival' ? at : Math.max(0, at - buffer);
    const end = kind === 'arrival' ? Math.min(at + buffer, 23 * 60 + 59) : at;
    const ref = t.reference?.trim() ? ` Ticket: ${t.reference.trim()}.` : '';
    return {
      type: ItineraryItemType.TRANSPORT,
      placeId: null,
      name: kind === 'arrival' ? `Arrive by ${mode}` : `Leave by ${mode}`,
      description: kind === 'arrival'
        ? `Your ${mode} gets in at ${t.time}. Time to reach your stay and settle in.${ref}`
        : `Your ${mode} leaves at ${t.time}. Head off ${hm(buffer)} before to get there and check in.${ref}`,
      startTime: fmt(start),
      endTime: fmt(end),
      durationMinutes: end - start,
      latitude: null,
      longitude: null,
      locationName: null,
      estimatedCost: 0,
      currency: (input.currency || 'USD').toUpperCase(),
    };
  };
  let arrivalDayFree = false;
  let departureDayFree = false;
  /** Days with too little time for sightseeing (late start, early departure). */
  const noTime = new Set<number>();

  const placeItem = (p: PlannerPlace, start: number, duration: number, type = ItineraryItemType.PLACE): PlannedItem => {
    const cost = entryCost(p, adults, children);
    if (type === ItineraryItemType.PLACE && !cost.known) unknownFees++;
    return {
      type,
      placeId: p.id,
      name: p.name,
      description: type === ItineraryItemType.PLACE ? reasonFor(p, interests, hasChildren) : 'Lunch nearby.',
      startTime: fmt(start),
      endTime: fmt(start + duration),
      durationMinutes: duration,
      latitude: p.latitude,
      longitude: p.longitude,
      locationName: p.address || p.name,
      estimatedCost: type === ItineraryItemType.PLACE ? cost.amount : 0,
      currency: (cost.currency || input.currency || 'USD').toUpperCase(),
    };
  };

  const days: PlannedDay[] = input.dates.map((date, idx) => {
    const items: PlannedItem[] = [];
    const [dayStart, dayEnd] = windowFor(idx);
    const canSightsee = dayEnd - dayStart >= MIN_SIGHTSEEING;
    let t = dayStart;
    let here: { latitude: number; longitude: number } | null = base;
    let stops = 0;
    let lunched = false;

    const addLunch = () => {
      lunched = true;
      const near = here;
      const options = near
        ? meals
            .filter((m) => !used.has(m.id) && distanceKm(near, m) <= LUNCH_MAX_KM)
            .map((m) => ({ m, start: fitVisit(openPeriods(m, date) ?? undefined, t + travelMinutes(distanceKm(near, m)), LUNCH_MINUTES, dayEnd), closed: openPeriods(m, date) === null }))
            .filter((o) => !o.closed && o.start !== null)
            .sort((a, b) => score.get(b.m.id)! - score.get(a.m.id)! || a.m.name.localeCompare(b.m.name))
        : [];
      const pick = options[0];
      if (pick) {
        used.add(pick.m.id);
        items.push(placeItem(pick.m, pick.start!, LUNCH_MINUTES, ItineraryItemType.RESTAURANT));
        t = pick.start! + LUNCH_MINUTES;
        here = pick.m;
      } else {
        items.push({
          type: ItineraryItemType.CUSTOM,
          placeId: null,
          name: 'Lunch break',
          description: 'Time for lunch.',
          startTime: fmt(t),
          endTime: fmt(t + LUNCH_MINUTES),
          durationMinutes: LUNCH_MINUTES,
          latitude: null,
          longitude: null,
          locationName: null,
          estimatedCost: 0,
          currency: (input.currency || 'USD').toUpperCase(),
        });
        t += LUNCH_MINUTES;
      }
    };

    const isLate = (p: PlannerPlace) => {
      const preferred = preferredTimes(p);
      return preferred.length > 0 && preferred.every((x) => LATE_TIMES.has(x));
    };

    /** Best next place from where we are at time t; `eveningOnly` looks only at evening places, from 16:00. */
    const pickNext = (eveningOnly: boolean) => {
      let best: { p: PlannerPlace; start: number; duration: number; value: number } | null = null;
      for (const p of sights) {
        if (used.has(p.id) || (eveningOnly && !isLate(p))) continue;
        const periods = openPeriods(p, date);
        if (periods === null) continue; // closed that day
        const duration = visitMinutes(p, pace);
        const travel = here ? travelMinutes(distanceKm(here, p)) : 0;
        const ready = t + travel;
        const arrive = eveningOnly ? Math.max(ready, EVENING_FROM) : ready;
        const start = fitVisit(periods, arrive, duration, dayEnd);
        if (start === null) continue;

        let value = score.get(p.id)!;
        const preferred = preferredTimes(p);
        if (preferred.length) {
          const fits = preferred.includes(timeOfDayAt(start));
          // Evening and night places (sunset points, night markets) only go in the evening.
          if (!fits && isLate(p)) continue;
          value += fits ? 1.5 : -3;
        }
        value -= travel * 0.05 + (start - arrive) * 0.03;
        if (!best || value > best.value || (value === best.value && p.name.localeCompare(best.p.name) < 0)) {
          best = { p, start, duration, value };
        }
      }
      return best;
    };

    const visit = (b: { p: PlannerPlace; start: number; duration: number }) => {
      used.add(b.p.id);
      if (openPeriods(b.p, date) === undefined) unknownHours++;
      items.push(placeItem(b.p, b.start, b.duration));
      t = b.start + b.duration;
      here = b.p;
      stops++;
    };

    let hadEvening = false;
    // A day that starts at or after noon (late arrival) begins with lunch.
    const lunchFirst = dayStart >= LUNCH_FROM;
    while (canSightsee && stops < pace.maxStops) {
      if (!lunched && (stops > 0 || lunchFirst) && t >= LUNCH_FROM && t <= LUNCH_UNTIL && t + LUNCH_MINUTES <= dayEnd) addLunch();

      const best = pickNext(false);
      if (!best) break;
      // Don't let a long visit swallow lunch: eat first, then choose again.
      if (!lunched && stops > 0 && t >= LUNCH_EARLIEST && best.start + best.duration > LUNCH_LATEST_END) {
        addLunch();
        continue;
      }
      if (isLate(best.p)) hadEvening = true;
      visit(best);
    }

    // Finish the day with a sunset point or night market when one is left, even after the stop limit.
    if (stops > 0 && !hadEvening) {
      const evening = pickNext(true);
      if (evening) visit(evening);
    }

    // A lunch stop alone is not a plan.
    if (!stops) items.length = 0;
    const names = items.filter((i) => i.type === ItineraryItemType.PLACE).map((i) => i.name);
    const arrives = idx === 0 && arrival;
    const leaves = idx === lastIdx && departure;
    if (arrives) items.unshift(ticketItem(arrival, 'arrival'));
    if (leaves) items.push(ticketItem(departure, 'departure'));
    if (!canSightsee) noTime.add(idx + 1);
    if (arrives && !canSightsee) arrivalDayFree = true;
    if (leaves && !canSightsee) departureDayFree = true;
    const title = names.length
      ? `Day ${idx + 1}: ${names.slice(0, 2).join(' & ')}${names.length > 2 ? ' and more' : ''}`
      : arrives && leaves
        ? `Day ${idx + 1}: Arrival and departure`
        : arrives
          ? `Day ${idx + 1}: Arrival`
          : leaves
            ? `Day ${idx + 1}: Departure`
            : `Day ${idx + 1}: Free day`;
    return { dayNumber: idx + 1, date, title, items };
  });

  const scheduled = days.reduce((n, d) => n + d.items.filter((i) => i.type === ItineraryItemType.PLACE).length, 0);
  const freeDays = days.filter((d) => !d.items.some((i) => i.type !== ItineraryItemType.TRANSPORT)).map((d) => d.dayNumber);
  const notes: string[] = [];
  if (!places.length) notes.push('This destination has no places to visit yet, so the days are left empty for you to fill.');
  else {
    const short = freeDays.filter((d) => !noTime.has(d));
    if (short.length) notes.push(`There are not enough places for every day, so ${short.length === 1 ? `day ${short[0]} is` : `days ${short.join(', ')} are`} left free.`);
  }
  if (startTime !== null && noTime.has(1) && !departureDayFree) notes.push(`You start at ${travel.startTime} on day 1, so it is left free.`);
  if (interests.length && places.length && !places.some((p) => matchedInterests(p, interests).length)) {
    notes.push('No places match your interests yet, so the plan uses the most popular places.');
  }
  if (arrivalDayFree) notes.push(`Your ${modeName(arrival!.mode)} gets in at ${arrival!.time}, so day 1 is kept for arriving and settling in.`);
  if (departureDayFree && !(arrivalDayFree && lastIdx === 0)) {
    notes.push(`Your ${modeName(departure!.mode)} leaves at ${departure!.time}, so the last day is kept for getting there.`);
  }
  if (unknownHours) notes.push(`${unknownHours} ${unknownHours === 1 ? 'stop has' : 'stops have'} no opening hours on file. Check before you go.`);
  if (unknownFees) notes.push(`${unknownFees} ${unknownFees === 1 ? 'stop has' : 'stops have'} no entry price on file, so ${unknownFees === 1 ? 'its' : 'their'} cost shows as 0.`);

  return {
    days,
    summary: {
      pace: PACE_RULES[input.pace] ? String(input.pace) : TravelPace.BALANCED,
      interests,
      placesAvailable: places.length,
      placesScheduled: scheduled,
      freeDays,
      notes,
    },
  };
}
