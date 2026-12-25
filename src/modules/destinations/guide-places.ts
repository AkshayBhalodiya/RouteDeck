import { PlaceCategory } from '../../common/enums';
import { GuideListing, NearbySuggestion } from '../../integrations/place-lookup/place-lookup.service';

/** Guide places further than this from the destination's centre are left out (day trips like Kempty Falls are ~15 km). */
export const GUIDE_RADIUS_M = 25_000;
/** A guide place and a map place with the same name this close are the same place. */
const SAME_LISTING_M = 2_000;

/** A guide place the map doesn't have: added from the guide's name and position. */
export interface GuideItem {
  name: string;
  latitude: number;
  longitude: number;
  section: 'see' | 'do';
}

/** One place chosen for a destination: a map place (placeId) or a guide-only place. */
export interface PlaceChoice {
  placeId: string | null;
  guide: GuideItem | null;
  name: string;
  latitude: number;
  longitude: number;
  wikidata: string | null;
}

export function metres(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

/**
 * Drops guide positions that can't be trusted: too far from the destination, or shared
 * by two or more listings (guides often copy one placeholder position).
 */
export function trustPositions(listings: GuideListing[], center: { latitude: number; longitude: number }, radiusM = GUIDE_RADIUS_M): GuideListing[] {
  const key = (l: GuideListing) => `${l.latitude?.toFixed(4)},${l.longitude?.toFixed(4)}`;
  const count = new Map<string, number>();
  for (const l of listings) if (l.latitude !== null) count.set(key(l), (count.get(key(l)) || 0) + 1);
  return listings.flatMap((l) => {
    if (l.latitude === null || l.longitude === null) return [l];
    if (metres(center.latitude, center.longitude, l.latitude, l.longitude) > radiusM) return [];
    if ((count.get(key(l)) || 0) > 1) return [{ ...l, latitude: null, longitude: null }];
    return [l];
  });
}

/** The map place that is the guide's listing: same name (or other name), and close when the guide has a position. */
export function matchListing(l: GuideListing, found: NearbySuggestion[]): NearbySuggestion | null {
  for (const name of [l.name, l.alt].filter(Boolean) as string[]) {
    const candidates = found.filter(
      (f) => l.latitude === null || l.longitude === null || metres(l.latitude, l.longitude, f.latitude, f.longitude) <= SAME_LISTING_M,
    );
    const hit = candidates.find((f) => plain(f.name) === plain(name)) || candidates.find((f) => sameName(f.name, name));
    if (hit) return hit;
  }
  return null;
}

/** A category from the guide place's name, for places the map doesn't describe. */
export function guessCategory(name: string, section: 'see' | 'do'): PlaceCategory {
  const n = name.toLowerCase();
  if (/\b(temple|mandir|church|mosque|masjid|gurudwara|gurdwara|monastery|gompa|cathedral|ashram|dham|devi|ghat|shrine|dargah)\b/.test(n)) return PlaceCategory.RELIGIOUS_PLACE;
  if (/\b(museum|aquarium|gallery)\b/.test(n)) return PlaceCategory.MUSEUM;
  if (/\b(rafting|trek|trekking|paragliding|camping|bungee|zipline|zip line|ropeway|cable car|skiing|kayaking)\b/.test(n)) return PlaceCategory.ADVENTURE_ACTIVITY;
  if (/\b(falls?|lake|hills?|valley|peak|garden|gardens|park|forest|view ?point|point|top|tibba|river|waterfall|sanctuary|meadow|bugyal)\b/.test(n)) return PlaceCategory.NATURE_PARK;
  if (/\b(fort|palace|mahal|haveli|house|memorial|cemetery|tomb|stepwell|baori|ruins)\b/.test(n)) return PlaceCategory.HISTORICAL_PLACE;
  if (/\b(bazaar|market|haat)\b/.test(n)) return PlaceCategory.SHOPPING;
  return section === 'do' ? PlaceCategory.ADVENTURE_ACTIVITY : PlaceCategory.TOURIST_ATTRACTION;
}

/**
 * The places for a destination: the guide's places first (the ones in more Wikipedia
 * languages first, else in the guide's order), then popular map places the guide
 * doesn't list, up to `target`. With no guide, only the map's popular places.
 */
export function chooseWithGuide(
  guide: PlaceChoice[],
  popular: NearbySuggestion[],
  scores: Map<string, number>,
  target: number,
): PlaceChoice[] {
  const langs = (q: string | null) => (q ? scores.get(q) ?? 0 : 0);
  const fromGuide = guide
    .map((c, i) => ({ c, i, n: langs(c.wikidata) }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, target)
    .map((x) => x.c);
  const out = [...fromGuide];
  for (const s of popular) {
    if (out.length >= target) break;
    if (out.some((c) => isSame(c, s))) continue;
    out.push({ placeId: s.placeId, guide: null, name: s.name, latitude: s.latitude, longitude: s.longitude, wikidata: s.wikidata || null });
  }
  return out;
}

function isSame(c: PlaceChoice, s: NearbySuggestion) {
  if (c.placeId && c.placeId === s.placeId) return true;
  if (metres(c.latitude, c.longitude, s.latitude, s.longitude) > SAME_LISTING_M) return false;
  return sameName(c.name, s.name);
}

/**
 * Two names for one place: all words of the shorter name are in the longer one
 * ("Gun Hill" and "Gun Hill Point", "The Mall road" and "Mall Road"). A one-word name
 * must be the whole other name, so "Kempty Falls" and "Bhatta Falls" stay apart.
 */
export function sameName(a: string, b: string): boolean {
  const wa = nameWords(a);
  const wb = nameWords(b);
  if (!wa.size || !wb.size) return false;
  const [short, long] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  if (![...short].every((w) => long.has(w))) return false;
  return short.size >= 2 || long.size === 1;
}

const nameWords = (s: string) => new Set(plain(s).split(' ').filter((w) => w && !['the', 'of', 'and', 's'].includes(w)));

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
