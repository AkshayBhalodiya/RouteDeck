/**
 * Multi-city trips in a state (no AI): which cities, how many days in each, the order
 * to visit them, and stops worth making on the drive between two cities.
 *
 * Pure and deterministic: the same input always gives the same route.
 */

export interface RouteCity {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  /** 1 = best known in the state; null = not ranked (added by the team). */
  rank: number | null;
  /** Live places it has. */
  placesCount: number;
}

export interface RouteLeg {
  cityId: string;
  name: string;
  days: number;
  latitude: number;
  longitude: number;
  /** Cities so close that their places are seen from this one (Haridwar from Rishikesh). */
  nearbyCityIds: string[];
}

/** A city closer than this to a chosen one is a day trip from it, not a stop of its own. */
export const SAME_BASE_KM = 25;
/** Two cities further apart than this (straight line) make too long a drive for one morning. */
export const MAX_HOP_KM = 130;
/** A city needs this many places to be worth a night. */
const MIN_PLACES = 3;
/** Most days the split gives one city before the next city gets another. */
const MAX_DAYS_PER_CITY = 4;

/** How many cities a trip of this many days visits: about two days in each. */
export function cityCountFor(days: number): number {
  if (days <= 2) return 1;
  if (days <= 4) return 2;
  if (days <= 7) return 3;
  if (days <= 10) return 4;
  return 5;
}

export function km(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

const dist = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  km(a.latitude, a.longitude, b.latitude, b.longitude);

/**
 * Picks the cities of a state trip and splits the days. The best-known city comes first;
 * each next one is the best mix of fame and closeness to the cities already picked, within
 * a morning's drive. Cities within [SAME_BASE_KM] of a picked one aren't picked: their
 * places join that city's. Then the order with the shortest total drive, and the days:
 * one each, the rest to the cities with the most places.
 */
export function suggestRoute(totalDays: number, cities: RouteCity[], wanted?: number): RouteLeg[] {
  const usable = cities.filter((c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
  const withPlaces = usable.filter((c) => c.placesCount >= MIN_PLACES);
  const pool = (withPlaces.length ? withPlaces : usable.filter((c) => c.placesCount > 0)).slice();
  if (!pool.length || totalDays < 1) return [];
  pool.sort(byRank);
  const fame = new Map(pool.map((c, i) => [c.id, 1 - i / pool.length]));

  const count = Math.min(wanted ?? cityCountFor(totalDays), totalDays, pool.length);
  const chosen: RouteCity[] = [pool[0]];
  while (chosen.length < count) {
    let best: RouteCity | null = null;
    let bestScore = -Infinity;
    for (const c of pool) {
      if (chosen.includes(c)) continue;
      const near = Math.min(...chosen.map((x) => dist(x, c)));
      if (near < SAME_BASE_KM || near > MAX_HOP_KM) continue;
      const score = (fame.get(c.id) || 0) - near / 250;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best) break;
    chosen.push(best);
  }

  const ordered = shortestOrder(chosen);
  const days = splitDays(totalDays, ordered);
  return ordered.map((c, i) => ({
    cityId: c.id,
    name: c.name,
    days: days[i],
    latitude: c.latitude,
    longitude: c.longitude,
    nearbyCityIds: usable.filter((o) => !chosen.includes(o) && nearestOf(o, chosen) === c).map((o) => o.id),
  }));
}

/** Legs for cities the traveller picked (in their order), with their days or a fair split. */
export function legsFor(totalDays: number, picked: { city: RouteCity; days?: number | null }[], all: RouteCity[]): RouteLeg[] {
  const cities = picked.map((p) => p.city);
  const given = picked.map((p) => (p.days && p.days > 0 ? Math.floor(p.days) : 0));
  const fair = splitDays(totalDays, cities);
  const days = given.every((d) => d > 0) ? given : given.map((d, i) => d || fair[i]);
  return cities.map((c, i) => ({
    cityId: c.id,
    name: c.name,
    days: days[i],
    latitude: c.latitude,
    longitude: c.longitude,
    nearbyCityIds: all.filter((o) => !cities.includes(o) && nearestOf(o, cities) === c && dist(o, c) < SAME_BASE_KM).map((o) => o.id),
  }));
}

function nearestOf(o: RouteCity, chosen: RouteCity[]): RouteCity | null {
  let best: RouteCity | null = null;
  let bestKm = SAME_BASE_KM;
  for (const c of chosen) {
    const d = dist(o, c);
    if (d < bestKm) {
      bestKm = d;
      best = c;
    }
  }
  return best;
}

function byRank(a: RouteCity, b: RouteCity) {
  return (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.placesCount - a.placesCount || a.name.localeCompare(b.name);
}

/** Visiting order with the least driving (all orders tried; at most 6 cities). Ties keep the best-known city first. */
export function shortestOrder<T extends { latitude: number; longitude: number }>(cities: T[]): T[] {
  if (cities.length <= 2) return cities.slice();
  let best = cities.slice();
  let bestKm = pathKm(best);
  const permute = (rest: T[], acc: T[]) => {
    if (!rest.length) {
      const d = pathKm(acc);
      if (d < bestKm - 0.5) {
        bestKm = d;
        best = acc.slice();
      }
      return;
    }
    for (let i = 0; i < rest.length; i++) permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, rest[i]]);
  };
  permute(cities.slice(0, 6), []);
  return best;
}

function pathKm(c: { latitude: number; longitude: number }[]) {
  let s = 0;
  for (let i = 1; i < c.length; i++) s += dist(c[i - 1], c[i]);
  return s;
}

/** One day each, then the rest one at a time to the city with the most places per day so far. */
export function splitDays(totalDays: number, cities: { placesCount: number }[]): number[] {
  if (!cities.length) return [];
  const days = cities.map(() => 1);
  let left = totalDays - cities.length;
  while (left > 0) {
    let pick = 0;
    let bestScore = -Infinity;
    cities.forEach((c, i) => {
      const capped = days[i] >= MAX_DAYS_PER_CITY && cities.some((_, j) => days[j] < MAX_DAYS_PER_CITY);
      const score = capped ? -Infinity : Math.max(c.placesCount, 1) / days[i];
      if (score > bestScore) {
        bestScore = score;
        pick = i;
      }
    });
    days[pick]++;
    left--;
  }
  return days;
}

// ---------------------------------------------------------------------------
// The drive between two cities
// ---------------------------------------------------------------------------

export interface DrivePoint {
  latitude: number;
  longitude: number;
}

/** Drive time by road, when no map route is at hand: winding roads, about 30 km/h door to door. */
export function estimateDriveMinutes(from: DrivePoint, to: DrivePoint): number {
  const roadKm = dist(from, to) * 1.4;
  return Math.max(30, Math.round(((roadKm / 30) * 60) / 15) * 15);
}

/** Shortest distance (km) from a point to a path of points. */
export function kmFromPath(p: DrivePoint, path: DrivePoint[]): { km: number; along: number } {
  if (path.length === 1) return { km: dist(p, path[0]), along: 0 };
  // Flat projection is fine at these distances.
  const lat0 = (p.latitude * Math.PI) / 180;
  const xy = (q: DrivePoint) => ({ x: q.longitude * 111.32 * Math.cos(lat0), y: q.latitude * 110.57 });
  const P = xy(p);
  let best = { km: Infinity, along: 0 };
  let walked = 0;
  const total = pathKm(path) || 1;
  for (let i = 1; i < path.length; i++) {
    const A = xy(path[i - 1]);
    const B = xy(path[i]);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2)) : 0;
    const d = Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
    const seg = dist(path[i - 1], path[i]);
    if (d < best.km) best = { km: d, along: (walked + t * seg) / total };
    walked += seg;
  }
  return best;
}

export interface WayPlace extends DrivePoint {
  id: string;
  /** Higher = more worth stopping for. */
  score: number;
}

/** Off the road by at most this much. */
const ON_THE_WAY_KM = 6;
/** Not this close to either city: those are seen from the city itself. */
const CITY_EDGE_KM = 5;

/**
 * Places worth a stop on the drive: close to the road (the map route, else the straight
 * line), away from both ends, best first, in driving order. At most [max].
 */
export function stopsOnTheWay<T extends WayPlace>(from: DrivePoint, to: DrivePoint, places: T[], path?: DrivePoint[] | null, max = 2): T[] {
  const line = path && path.length >= 2 ? path : [from, to];
  const tolerance = path && path.length >= 2 ? ON_THE_WAY_KM : ON_THE_WAY_KM * 1.5;
  const near = places
    .map((p) => ({ p, ...kmFromPath(p, line) }))
    .filter((x) => x.km <= tolerance && dist(x.p, from) > CITY_EDGE_KM && dist(x.p, to) > CITY_EDGE_KM && x.along > 0.05 && x.along < 0.95);
  return near
    .sort((a, b) => b.p.score - a.p.score || a.km - b.km)
    .slice(0, max)
    .sort((a, b) => a.along - b.along)
    .map((x) => x.p);
}
