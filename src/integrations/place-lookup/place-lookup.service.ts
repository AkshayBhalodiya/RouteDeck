import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DestinationType, PlaceCategory, PlaceFacility } from '../../common/enums';
import { parseOsmOpeningHours } from './osm-opening-hours';

/**
 * "Fetch details" for the admin place editor.
 *
 * Geoapify (OpenStreetMap data) gives the name, address, pin, category, hours,
 * phone and website. Wikipedia gives a description and a photo from Wikimedia
 * Commons with its licence. Nothing is saved here: the admin checks the
 * suggested values in the editor and saves the place as usual.
 *
 * The Geoapify key stays on the server (GEOAPIFY_API_KEY). Each search costs
 * 1 Geoapify credit and each details lookup 1 credit; the free plan has 3,000
 * credits a day. Answers are cached in memory for an hour.
 */

const GEOAPIFY = 'https://api.geoapify.com';
const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const WIKIVOYAGE_API = 'https://en.wikivoyage.org/w/api.php';
/**
 * Wikimedia asks every client for a User-Agent with a way to contact the operator;
 * without one the API treats us as unidentified (10 requests a minute).
 * https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy
 */
const USER_AGENT_BASE = 'RouteDeckBot/1.0';
const CACHE_MS = 60 * 60 * 1000;
const CACHE_MAX = 1000;
const SEARCH_RADIUS_M = 50_000;
const MIN_PHOTO_WIDTH = 600;
/**
 * Wikimedia only serves a fixed list of thumbnail widths (20, 40, 60, 120, 250, 330,
 * 500, 960, 1280, 1920, 3840) without rate limits; other widths are throttled.
 * https://phabricator.wikimedia.org/T414805
 */
export const WIKI_PHOTO_WIDTH = 1280;
const WIKIMEDIA_UPLOAD = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//;

export const PLACE_LOOKUP_ATTRIBUTION = [
  { text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' },
  { text: '© OpenStreetMap contributors (ODbL)', url: 'https://www.openstreetmap.org/copyright' },
];

/** Geoapify category prefixes → place category, most specific first. */
const CATEGORY_MAP: [string, PlaceCategory][] = [
  ['entertainment.museum', PlaceCategory.MUSEUM],
  ['entertainment.culture', PlaceCategory.MUSEUM],
  ['catering.cafe', PlaceCategory.CAFE],
  ['catering', PlaceCategory.RESTAURANT],
  ['religion', PlaceCategory.RELIGIOUS_PLACE],
  ['building.place_of_worship', PlaceCategory.RELIGIOUS_PLACE],
  ['beach', PlaceCategory.BEACH],
  ['heritage', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.castle', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.fort', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.memorial', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.archaeological_site', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.ruines', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.city_gate', PlaceCategory.HISTORICAL_PLACE],
  ['building.historic', PlaceCategory.HISTORICAL_PLACE],
  ['tourism.sights.place_of_worship', PlaceCategory.RELIGIOUS_PLACE],
  ['national_park', PlaceCategory.NATURE_PARK],
  ['natural', PlaceCategory.NATURE_PARK],
  ['leisure.park', PlaceCategory.NATURE_PARK],
  ['commercial', PlaceCategory.SHOPPING],
  ['activity', PlaceCategory.ADVENTURE_ACTIVITY],
  ['sport', PlaceCategory.ADVENTURE_ACTIVITY],
  ['entertainment', PlaceCategory.ENTERTAINMENT],
  ['tourism', PlaceCategory.TOURIST_ATTRACTION],
];

/** Photo licences that allow reuse with credit. */
const OPEN_LICENCE = /^(cc[ -]by(-sa)?([ -][\d.]+)?|cc0|public domain|pd\b)/i;

/** A free photo from Wikimedia Commons, ready to store as place media. */
export interface WikiPhoto {
  url: string;
  caption: string;
  /** "Author, CC BY-SA 4.0, via Wikimedia Commons" */
  credit: string;
  source: 'wikipedia';
  /** The photo's page on Wikimedia Commons (author, licence, original). */
  sourceUrl?: string;
  licenseUrl?: string;
}

export interface LookupDestination {
  name?: string;
  latitude?: number | null;
  longitude?: number | null;
}

/** Kinds of places the admin can ask suggestions for → Geoapify categories. */
export const SUGGESTION_GROUPS = {
  sights: 'tourism.sights,tourism.attraction,heritage,entertainment.museum,entertainment.culture',
  temples: 'religion.place_of_worship',
  nature: 'natural,national_park,leisure.park,beach',
  food: 'catering.restaurant,catering.cafe',
  shopping: 'commercial.marketplace,commercial.shopping_mall,commercial.gift_and_souvenir',
  activities: 'activity,entertainment.zoo,entertainment.theme_park,entertainment.water_park',
} as const;
export type SuggestionGroup = keyof typeof SUGGESTION_GROUPS;

const SUGGESTION_LIMIT = 60;

/** Jails, courts and stadiums: on the map as landmarks, but not what travellers come to see. */
const NOT_FOR_VISITORS =
  /\b(?:jail|prison|kara(?:gar|griha)|(?:high|district|supreme|family|sessions|civil|city|magistrates?'?)\s+courts?|courts?\s+(?:complex|campus|building)|nyayalaya|stadium|cricket\s+ground|sports\s+(?:complex|ground|stadium|club))\b/i;
/** Jails kept as sights: museums, memorials and historic ones like Cellular Jail and Rajgir's Bimbisara Jail. */
const VISITED_JAIL = /\b(?:cellular\s+jail|bimbisara|museum|memorial)\b/i;

/** False for jails, courts and stadiums, which the auto-fill and "Add places" leave out. */
export function isForVisitors(name: string): boolean {
  const n = String(name || '');
  return !NOT_FOR_VISITORS.test(n) || VISITED_JAIL.test(n);
}
/** Geocoding results that are a whole area, never a sight. */
const AREA_RESULT_TYPES = new Set(['city', 'county', 'state', 'country', 'postcode', 'district']);
const SUGGESTION_RADIUS_M: Record<string, number> = {
  CITY: 15_000,
  ISLAND: 30_000,
  TOURIST_REGION: 40_000,
  STATE: 50_000,
  COUNTRY: 50_000,
};

export interface NearbySuggestion {
  placeId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string | null;
  distanceM: number | null;
  /** Has a Wikipedia or Wikidata link, so it is probably a known sight. */
  wellKnown: boolean;
  /** Wikidata id (Q…), when OpenStreetMap links one: used to rank by popularity. */
  wikidata?: string | null;
}

export interface DestinationCandidate {
  placeId: string;
  name: string;
  /** "Rajasthan, India" */
  region: string;
  type: DestinationType;
  countryCode: string;
  latitude: number;
  longitude: number;
  timezone: string | null;
  /** The state a city or region is in ("Uttarakhand"), when the map says. */
  state?: string | null;
}

/** A town or city inside a state, with how well known it is to travellers. */
export interface TownCandidate {
  placeId: string;
  name: string;
  latitude: number;
  longitude: number;
  wikidata: string | null;
}

/** A road between two cities: drive minutes, km and the road as points. */
export interface DriveRoute {
  minutes: number;
  km: number;
  path: { latitude: number; longitude: number }[];
}

/** A sight or activity from a Wikivoyage city guide ("See" and "Do" lists), in the guide's order. */
export interface GuideListing {
  name: string;
  alt: string | null;
  latitude: number | null;
  longitude: number | null;
  wikidata: string | null;
  section: 'see' | 'do';
}

/** A named point found by geocoding (a street, viewpoint or neighbourhood counts too). */
export interface FoundPoint {
  placeId: string;
  name: string;
  latitude: number;
  longitude: number;
}

/** Wikipedia languages and whether Wikivoyage (the travel guide) has an article. */
export interface TravelSignal {
  languages: number;
  wikivoyage: boolean;
}

/** Geoapify result types that can be a destination → destination type. */
const DESTINATION_RESULT_TYPES: Record<string, DestinationType> = {
  city: DestinationType.CITY,
  county: DestinationType.TOURIST_REGION,
  state: DestinationType.STATE,
  country: DestinationType.COUNTRY,
};

/** Keeps the geocoding results that can be a destination, one per name and region. */
export function toDestinationCandidates(results: any[]): DestinationCandidate[] {
  const out: DestinationCandidate[] = [];
  const seen = new Set<string>();
  for (const r of results || []) {
    const type = DESTINATION_RESULT_TYPES[String(r?.result_type || '')];
    if (!type || !r.place_id || typeof r.lat !== 'number' || typeof r.lon !== 'number') continue;
    const countryCode = String(r.country_code || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) continue;
    const name = String(
      (type === DestinationType.CITY && r.city) ||
        (type === DestinationType.TOURIST_REGION && r.county) ||
        (type === DestinationType.STATE && r.state) ||
        (type === DestinationType.COUNTRY && r.country) ||
        r.name ||
        r.address_line1 ||
        '',
    ).trim();
    if (!name) continue;
    const regionParts =
      type === DestinationType.COUNTRY
        ? []
        : [type === DestinationType.STATE ? null : r.state, r.country].filter((x) => x && x !== name);
    const region = regionParts.join(', ');
    const key = `${name}|${region}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      placeId: String(r.place_id),
      name: name.slice(0, 200),
      region,
      type,
      countryCode,
      latitude: r.lat,
      longitude: r.lon,
      timezone: typeof r.timezone?.name === 'string' ? r.timezone.name : null,
      state: type === DestinationType.CITY || type === DestinationType.TOURIST_REGION ? String(r.state || '').trim() || null : null,
    });
  }
  return out;
}

/** Map results that are a town or village of [stateName], as CITY candidates, one per name. */
export function toStateTownCandidates(results: any[], stateName: string): DestinationCandidate[] {
  const TOWN_TYPES = new Set(['city', 'suburb', 'district', 'county', 'unknown']);
  const want = stateName.trim().toLowerCase();
  const out: DestinationCandidate[] = [];
  const seen = new Set<string>();
  for (const r of results || []) {
    if (!TOWN_TYPES.has(String(r?.result_type || '')) || !r.place_id || typeof r.lat !== 'number' || typeof r.lon !== 'number') continue;
    if (String(r.state || '').trim().toLowerCase() !== want) continue;
    const countryCode = String(r.country_code || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) continue;
    const name = String(r.city || r.village || r.town || r.suburb || r.hamlet || r.name || r.county || '').trim();
    if (!name || name.toLowerCase() === want) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      placeId: String(r.place_id),
      name: name.slice(0, 200),
      region: [r.state, r.country].filter(Boolean).join(', '),
      type: DestinationType.CITY,
      countryCode,
      latitude: r.lat,
      longitude: r.lon,
      timezone: typeof r.timezone?.name === 'string' ? r.timezone.name : null,
      state: String(r.state).trim(),
    });
  }
  return out;
}

export interface LookupCandidate {
  placeId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string | null;
  resultType: string | null;
}

interface CacheEntry {
  value: any;
  expiresAt: number;
}

@Injectable()
export class PlaceLookupService {
  private readonly logger = new Logger(PlaceLookupService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly config: ConfigService) {}

  /**
   * Geoapify filter for the countries the app covers (DESTINATION_COUNTRIES, default India).
   * Without it "Delhi" finds only towns in the USA and "Goa" finds nothing.
   */
  private countryFilter(): Record<string, string> {
    const codes = String(this.config.get<string>('placeLookup.destinationCountries') ?? '')
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter((c) => /^[a-z]{2}$/.test(c));
    return codes.length ? { filter: `countrycode:${codes.join(',')}` } : {};
  }

  private get userAgent(): string {
    const contact = String(this.config.get<string>('wikimedia.contact') || '').trim();
    const appUrl = String(this.config.get<string>('appUrl') || '').trim();
    const reach = contact || (/^https:\/\//.test(appUrl) ? appUrl : '');
    return reach ? `${USER_AGENT_BASE} (${reach})` : USER_AGENT_BASE;
  }

  private get apiKey(): string {
    return String(this.config.get<string>('placeLookup.geoapifyApiKey') || '').trim();
  }

  isConfigured() {
    return !!this.apiKey;
  }

  // ==================== SEARCH ====================

  async search(query: string, destination?: LookupDestination | null): Promise<LookupCandidate[]> {
    const q = String(query || '').trim();
    if (q.length < 2) throw new BadRequestException('Type at least 2 letters of the place name');
    const params = new URLSearchParams({ text: q, limit: '8', format: 'json', lang: 'en' });
    const lat = destination?.latitude;
    const lon = destination?.longitude;
    if (typeof lat === 'number' && typeof lon === 'number') {
      params.set('filter', `circle:${lon},${lat},${SEARCH_RADIUS_M}`);
      params.set('bias', `proximity:${lon},${lat}`);
    }
    const cacheKey = `s:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;

    const data = await this.geoapify(`/v1/geocode/search?${params}`);
    const results: LookupCandidate[] = (data?.results || [])
      .filter((r: any) => typeof r.lat === 'number' && typeof r.lon === 'number' && r.place_id)
      .map((r: any) => ({
        placeId: String(r.place_id),
        name: String(r.name || r.address_line1 || r.formatted || '').trim(),
        address: String(r.formatted || [r.address_line1, r.address_line2].filter(Boolean).join(', ')).trim(),
        latitude: r.lat,
        longitude: r.lon,
        category: r.category || null,
        resultType: r.result_type || null,
      }));
    this.toCache(cacheKey, results);
    return results;
  }

  // ==================== DESTINATIONS (app search for a place we don't have yet) ====================

  /**
   * Towns, cities, districts, states and countries matching what an app user typed
   * (Geoapify geocoding, 1 credit; cached for an hour). Streets, shops and the like
   * are left out. Nothing is saved.
   */
  async searchDestinations(query: string): Promise<DestinationCandidate[]> {
    const q = String(query || '').trim();
    if (q.length < 2) throw new BadRequestException('Type at least 2 letters of the destination name');
    if (q.length > 100) throw new BadRequestException('The destination name is too long');
    const params = new URLSearchParams({ text: q, limit: '10', format: 'json', lang: 'en', ...this.countryFilter() });
    const cacheKey = `ds:${params.toString().toLowerCase()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;

    const data = await this.geoapify(`/v1/geocode/search?${params}`);
    const results = toDestinationCandidates(data?.results || []);
    this.toCache(cacheKey, results);
    return results;
  }

  /**
   * Like searchDestinations, for text still being typed (Geoapify autocomplete, 1 credit;
   * cached for an hour and shared by all users).
   */
  async autocompleteDestinations(query: string): Promise<DestinationCandidate[]> {
    const q = String(query || '').trim().toLowerCase();
    if (q.length < 3 || q.length > 100) return [];
    const params = new URLSearchParams({ text: q, limit: '8', format: 'json', lang: 'en', ...this.countryFilter() });
    const cacheKey = `da:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;

    const data = await this.geoapify(`/v1/geocode/autocomplete?${params}`);
    const results = toDestinationCandidates(data?.results || []);
    this.toCache(cacheKey, results);
    return results;
  }

  /**
   * Towns and villages inside a state matching what is typed ("Kana" → Kanatal), for adding
   * a city to a state trip. Geoapify autocomplete in the country, near the state's centre;
   * only places the map puts in that state. Each comes back as a CITY.
   */
  async townsInStateMatching(query: string, state: { name: string; countryCode: string; latitude: number; longitude: number }): Promise<DestinationCandidate[]> {
    const q = String(query || '').trim();
    if (q.length < 2 || q.length > 100) return [];
    const params = new URLSearchParams({
      text: `${q}, ${state.name}`,
      filter: `countrycode:${state.countryCode.toLowerCase()}`,
      bias: `proximity:${state.longitude},${state.latitude}`,
      limit: '10',
      format: 'json',
      lang: 'en',
    });
    const cacheKey = `ts:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;
    const data = await this.geoapify(`/v1/geocode/autocomplete?${params}`);
    const out = toStateTownCandidates(data?.results || [], state.name);
    this.toCache(cacheKey, out);
    return out;
  }

  /** A short Wikipedia summary of a destination, or null. Never throws. */
  async destinationSummary(name: string, latitude?: number, longitude?: number) {
    try {
      let wiki = await this.wikipedia(`en:${name}`, name);
      if (wiki && /\bmay (also )?refer to\b/i.test(wiki.description)) wiki = null;
      if (!wiki && typeof latitude === 'number' && typeof longitude === 'number') {
        const geo = await this.wikiQuery({
          list: 'geosearch',
          gscoord: `${latitude}|${longitude}`,
          gsradius: '10000',
          gslimit: '20',
        });
        const title = bestTitle(name, (geo?.query?.geosearch || []).map((g: any) => String(g.title)));
        if (title) wiki = await this.wikipedia(`en:${title}`, name);
      }
      if (!wiki) return null;
      return { title: wiki.title, url: wiki.url, description: wiki.description, photo: wiki.photo };
    } catch (err) {
      this.logger.warn(`Wikipedia summary for ${name} failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ==================== NEARBY (suggested places for a destination) ====================

  /**
   * Places of one kind around a destination (Geoapify Places API). 60 results cost
   * 4 credits. Places with a Wikipedia or Wikidata link come first: they are usually
   * the well-known ones.
   */
  async nearby(
    destination: LookupDestination & { type?: string },
    group: SuggestionGroup = 'sights',
    /** Search inside this Geoapify place's boundary (a state or region) instead of a circle. */
    boundaryPlaceId?: string | null,
  ): Promise<NearbySuggestion[]> {
    const lat = destination?.latitude;
    const lon = destination?.longitude;
    if (typeof lat !== 'number' || typeof lon !== 'number') {
      throw new BadRequestException('The destination has no map position (latitude and longitude), so places cannot be suggested');
    }
    const categories = SUGGESTION_GROUPS[group];
    if (!categories) throw new BadRequestException(`Unknown place group "${group}"`);
    const radius = SUGGESTION_RADIUS_M[destination.type || ''] || SUGGESTION_RADIUS_M.CITY;
    const params = new URLSearchParams({
      categories,
      filter: boundaryPlaceId ? `place:${boundaryPlaceId}` : `circle:${lon},${lat},${radius}`,
      bias: `proximity:${lon},${lat}`,
      limit: String(SUGGESTION_LIMIT),
      lang: 'en',
    });
    const cacheKey = `n:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;

    const data = await this.geoapify(`/v2/places?${params}`);
    const seen = new Set<string>();
    const out: NearbySuggestion[] = [];
    for (const f of data?.features || []) {
      const p = f?.properties || {};
      const raw = p.datasource?.raw || {};
      const name = String(p.name || p.name_international?.en || raw['name:en'] || '').trim();
      const latitude = typeof p.lat === 'number' ? p.lat : f?.geometry?.coordinates?.[1];
      const longitude = typeof p.lon === 'number' ? p.lon : f?.geometry?.coordinates?.[0];
      if (!name || !p.place_id || typeof latitude !== 'number' || typeof longitude !== 'number') continue;
      if (!isForVisitors(name)) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        placeId: String(p.place_id),
        name,
        address: String(p.address_line2 || p.formatted || '').trim(),
        latitude,
        longitude,
        category: mapCategory(p.categories) || null,
        distanceM: typeof p.distance === 'number' ? Math.round(p.distance) : null,
        wellKnown: !!(p.wiki_and_media?.wikipedia || p.wiki_and_media?.wikidata || raw.wikipedia || raw.wikidata),
        wikidata: wikidataId(p.wiki_and_media?.wikidata || raw.wikidata),
      });
    }
    out.sort((a, b) => Number(b.wellKnown) - Number(a.wellKnown) || (a.distanceM ?? 0) - (b.distanceM ?? 0));
    this.toCache(cacheKey, out);
    return out;
  }

  // ==================== POPULARITY (Wikidata, free) ====================

  /**
   * How well known each place is: the number of Wikipedia languages with an article about
   * it, from Wikidata (free, no key; 50 ids per request; cached for an hour). A place
   * travellers love has articles in many languages; a local shrine has one or none.
   * Ids that fail to load are left out of the map.
   */
  async popularity(ids: string[]): Promise<Map<string, number>> {
    const links = await this.sitelinks(ids);
    return new Map([...links].map(([id, keys]) => [id, wikipediaLanguages(keys)]));
  }

  /** Wikipedia languages and Wikivoyage article for each id (free, cached). Ids that fail are left out. */
  async travelSignals(ids: string[]): Promise<Map<string, TravelSignal>> {
    const links = await this.sitelinks(ids);
    return new Map([...links].map(([id, keys]) => [id, { languages: wikipediaLanguages(keys), wikivoyage: keys.includes('enwikivoyage') }]));
  }

  /** Wikidata sitelink keys ("enwiki", "enwikivoyage", …) per id; 50 ids per request, cached for an hour. */
  private async sitelinks(ids: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const todo: string[] = [];
    for (const id of [...new Set(ids.map(wikidataId).filter(Boolean) as string[])]) {
      const hit = this.fromCache(`wdl:${id}`);
      if (Array.isArray(hit)) out.set(id, hit);
      else todo.push(id);
    }
    for (let i = 0; i < todo.length; i += 50) {
      const batch = todo.slice(i, i + 50);
      try {
        const qs = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'sitelinks', format: 'json' });
        const res = await fetch(`${WIKIDATA_API}?${qs}`, {
          headers: { 'User-Agent': this.userAgent, 'Api-User-Agent': this.userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);
        const data: any = await res.json();
        for (const id of batch) {
          const keys = Object.keys(data?.entities?.[id]?.sitelinks || {});
          out.set(id, keys);
          this.toCache(`wdl:${id}`, keys);
        }
      } catch (err) {
        this.logger.warn(`Wikidata popularity lookup failed: ${(err as Error).message}`);
      }
    }
    return out;
  }

  // ==================== WIKIVOYAGE CITY GUIDE ====================

  /**
   * The sights and activities a Wikivoyage city guide lists (free, cached for an hour):
   * what travellers who wrote the guide go to see. [] when there is no guide for the name;
   * null when Wikivoyage could not be reached.
   */
  async guideListings(title: string): Promise<GuideListing[] | null> {
    const name = String(title || '').trim();
    if (!name) return [];
    const cacheKey = `wv:${name.toLowerCase()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;
    try {
      const qs = new URLSearchParams({ action: 'parse', page: name, prop: 'wikitext', redirects: '1', format: 'json', formatversion: '2' });
      const res = await fetch(`${WIKIVOYAGE_API}?${qs}`, {
        headers: { 'User-Agent': this.userAgent, 'Api-User-Agent': this.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`Wikivoyage HTTP ${res.status}`);
      const data: any = await res.json();
      // "missingtitle": no guide for this name.
      const out = data?.error ? [] : parseGuideListings(String(data?.parse?.wikitext || ''));
      this.toCache(cacheKey, out);
      return out;
    } catch (err) {
      this.logger.warn(`Wikivoyage lookup failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * The cities a state's Wikivoyage guide lists under "Cities", in its order (free, cached
   * for an hour): the towns travellers who wrote the guide say to go to. [] when there is
   * no guide or no such list; null when Wikivoyage could not be reached.
   */
  async stateGuideCities(stateName: string): Promise<GuideCity[] | null> {
    const name = String(stateName || '').trim();
    if (!name) return [];
    const cacheKey = `wvc:${name.toLowerCase()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;
    try {
      const qs = new URLSearchParams({ action: 'parse', page: name, prop: 'wikitext', redirects: '1', format: 'json', formatversion: '2' });
      const res = await fetch(`${WIKIVOYAGE_API}?${qs}`, {
        headers: { 'User-Agent': this.userAgent, 'Api-User-Agent': this.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`Wikivoyage HTTP ${res.status}`);
      const data: any = await res.json();
      const out = data?.error ? [] : parseGuideCities(String(data?.parse?.wikitext || ''));
      this.toCache(cacheKey, out);
      return out;
    } catch (err) {
      this.logger.warn(`Wikivoyage cities of ${name} failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * A named point near a destination whose name matches (Geoapify geocoding, 1 credit,
   * cached for an hour), for guide places the map lists under no tourist category,
   * like Mall Road or a viewpoint. Null when nothing close has that name.
   */
  async findPoint(name: string, near: { name: string; latitude: number; longitude: number }, radiusM: number): Promise<FoundPoint | null> {
    const params = new URLSearchParams({
      text: `${name}, ${near.name}`,
      filter: `circle:${near.longitude},${near.latitude},${radiusM}`,
      bias: `proximity:${near.longitude},${near.latitude}`,
      limit: '5',
      format: 'json',
      lang: 'en',
    });
    const cacheKey = `fp:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached !== undefined && cached !== null) return cached === false ? null : cached;
    const data = await this.geoapify(`/v1/geocode/search?${params}`);
    const results: any[] = (data?.results || []).filter(
      (x: any) => x?.place_id && x?.name && typeof x.lat === 'number' && typeof x.lon === 'number' && !AREA_RESULT_TYPES.has(String(x.result_type)),
    );
    const title = bestTitle(name, results.map((x) => String(x.name)));
    const hit = title ? results.find((x) => String(x.name) === title) : null;
    const out: FoundPoint | null = hit ? { placeId: String(hit.place_id), name: String(hit.name).slice(0, 200), latitude: hit.lat, longitude: hit.lon } : null;
    this.toCache(cacheKey, out || false);
    return out;
  }

  /** Wikipedia description and photo for a place found by name near a point, or null. Never throws. */
  async wikipediaNear(name: string, latitude: number, longitude: number) {
    try {
      return await this.wikipedia(undefined, name, latitude, longitude);
    } catch (err) {
      this.logger.warn(`Wikipedia lookup failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ==================== DRIVE BETWEEN TWO CITIES ====================

  /**
   * The road between two points (Geoapify Routing, 1 credit, cached for an hour): drive
   * minutes, km, and the road as up to 120 points, to find stops on the way. Null when
   * the map can't be reached or has no road.
   */
  async drive(from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }) {
    const wp = (p: { latitude: number; longitude: number }) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`;
    const cacheKey = `r:${wp(from)}|${wp(to)}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached as DriveRoute;
    try {
      const data = await this.geoapify(`/v1/routing?waypoints=${encodeURIComponent(`${wp(from)}|${wp(to)}`)}&mode=drive`);
      const f = data?.features?.[0];
      const time = f?.properties?.time;
      if (typeof time !== 'number') return null;
      const g = f?.geometry;
      const lines: number[][][] = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
      const all = lines.flat().filter((c) => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number');
      const step = Math.max(1, Math.ceil(all.length / 120));
      const path = all.filter((_, i) => i % step === 0 || i === all.length - 1).map((c) => ({ latitude: c[1], longitude: c[0] }));
      const out: DriveRoute = { minutes: Math.round(time / 60), km: Math.round((f.properties.distance || 0) / 1000), path };
      this.toCache(cacheKey, out);
      return out;
    } catch (err) {
      this.logger.warn(`Drive route lookup failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ==================== TOWNS IN A STATE ====================

  /**
   * Cities and towns inside a state's boundary (Geoapify Places, one request of up to
   * 200, about 10 credits, cached for an hour). Only ones with a Wikidata link: the
   * others can't be ranked and are rarely places travellers go to.
   */
  async townsIn(statePlaceId: string, near: { latitude: number; longitude: number }): Promise<TownCandidate[]> {
    // Villages apart: there are thousands, and they would push the towns out of one list.
    const lists = await Promise.all(
      ['populated_place.city,populated_place.town', 'populated_place.village'].map((categories, i) =>
        this.townsOfKind(statePlaceId, near, categories).catch((err) => {
          if (i === 0) throw err;
          this.logger.warn(`Villages lookup failed: ${(err as Error).message}`);
          return [] as TownCandidate[];
        }),
      ),
    );
    const seen = new Set<string>();
    return lists.flat().filter((t) => !seen.has(t.wikidata as string) && !!seen.add(t.wikidata as string));
  }

  private async townsOfKind(statePlaceId: string, near: { latitude: number; longitude: number }, categories: string): Promise<TownCandidate[]> {
    const params = new URLSearchParams({
      categories,
      filter: `place:${statePlaceId}`,
      bias: `proximity:${near.longitude},${near.latitude}`,
      conditions: 'named',
      limit: '200',
      lang: 'en',
    });
    const cacheKey = `t:${params.toString()}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;
    const data = await this.geoapify(`/v2/places?${params}`);
    const out: TownCandidate[] = [];
    for (const f of data?.features || []) {
      const p = f?.properties || {};
      const raw = p.datasource?.raw || {};
      const name = String(p.name_international?.en || raw['name:en'] || p.name || '').trim();
      const latitude = typeof p.lat === 'number' ? p.lat : f?.geometry?.coordinates?.[1];
      const longitude = typeof p.lon === 'number' ? p.lon : f?.geometry?.coordinates?.[0];
      const wikidata = wikidataId(p.wiki_and_media?.wikidata || raw.wikidata);
      if (!name || !p.place_id || !wikidata || typeof latitude !== 'number' || typeof longitude !== 'number') continue;
      out.push({ placeId: String(p.place_id), name: name.slice(0, 200), latitude, longitude, wikidata });
    }
    this.toCache(cacheKey, out);
    return out;
  }

  // ==================== DETAILS ====================

  async details(placeId: string) {
    const id = String(placeId || '').trim();
    if (!id || id.length > 300) throw new BadRequestException('placeId is required');
    const cacheKey = `d:${id}`;
    const cached = this.fromCache(cacheKey);
    if (cached) return cached;

    const data = await this.geoapify(
      `/v2/place-details?${new URLSearchParams({ id, features: 'details', lang: 'en' })}`,
    );
    const feature =
      (data?.features || []).find((f: any) => f?.properties?.feature_type === 'details') || data?.features?.[0];
    const p = feature?.properties;
    if (!p) throw new NotFoundException('No details found for this place');
    const raw = p.datasource?.raw || {};
    const notes: string[] = [];

    const latitude = typeof p.lat === 'number' ? p.lat : feature?.geometry?.coordinates?.[1];
    const longitude = typeof p.lon === 'number' ? p.lon : feature?.geometry?.coordinates?.[0];
    const name = String(p.name || p.name_international?.en || raw['name:en'] || raw.name || '').trim();

    const fields: Record<string, any> = {
      name: name || undefined,
      address: String(p.formatted || [p.address_line1, p.address_line2].filter(Boolean).join(', ')).trim() || undefined,
      latitude: typeof latitude === 'number' ? latitude : undefined,
      longitude: typeof longitude === 'number' ? longitude : undefined,
      category: mapCategory(p.categories),
    };

    // Contact: the editor only accepts international phone numbers and https links.
    const phone = firstValue(p.contact?.phone || raw.phone || raw['contact:phone']);
    if (phone) {
      if (/^\+/.test(phone)) fields.phone = phone;
      else notes.push(`Phone "${phone}" has no country code, so it was left out.`);
    }
    const email = firstValue(p.contact?.email || raw.email || raw['contact:email']);
    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = email;
    const website = firstValue(p.website || raw.website || raw['contact:website']);
    if (website) {
      if (/^https:\/\//i.test(website)) fields.website = website;
      else if (/^http:\/\//i.test(website)) {
        fields.website = website.replace(/^http:/i, 'https:');
        notes.push('The website was listed as http://. It was changed to https://; open it once to check it works.');
      }
    }

    const hoursRaw = String(p.opening_hours || raw.opening_hours || '').trim();
    if (hoursRaw) {
      const weekly = parseOsmOpeningHours(hoursRaw);
      if (weekly) fields.openingHours = { weekly };
      else {
        fields.openingHours = { note: `Hours from OpenStreetMap: ${hoursRaw}`.slice(0, 500) };
        notes.push('The opening hours were too complex to read, so they were added as a note. Fill in the days by hand.');
      }
    }

    const facilities = mapFacilities(p.facilities, raw);
    if (facilities.length) fields.facilities = facilities;

    // Wikipedia / Wikimedia Commons: description and a photo.
    let wikipedia: { title: string; url: string } | null = null;
    try {
      const wiki = await this.wikipedia(p.wiki_and_media?.wikipedia || raw.wikipedia, name, latitude, longitude);
      if (wiki) {
        wikipedia = { title: wiki.title, url: wiki.url };
        if (wiki.shortDescription) fields.shortDescription = wiki.shortDescription;
        if (wiki.description) fields.description = wiki.description;
        if (wiki.photo) fields.media = [wiki.photo];
        else if (wiki.photoNote) notes.push(wiki.photoNote);
        if (wiki.description) {
          notes.push('The description is from Wikipedia (CC BY-SA). Rewrite it in your own words, or keep the Wikipedia credit.');
        }
      } else {
        notes.push('No Wikipedia article was found, so there is no description or photo.');
      }
    } catch (err) {
      this.logger.warn(`Wikipedia lookup failed: ${(err as Error).message}`);
      notes.push('Wikipedia could not be reached, so there is no description or photo.');
    }

    Object.keys(fields).forEach((k) => fields[k] === undefined && delete fields[k]);
    const result = {
      source: {
        provider: 'geoapify',
        providerPlaceId: String(p.place_id || id),
        osmId: raw.osm_id ? `${raw.osm_type || ''}${raw.osm_id}` : null,
        attribution: PLACE_LOOKUP_ATTRIBUTION,
      },
      fields,
      wikipedia,
      notes,
    };
    this.toCache(cacheKey, result);
    return result;
  }

  // ==================== WIKIPEDIA ====================

  private async wikipedia(tag: string | undefined, name: string, lat?: number, lon?: number) {
    let title: string | null = null;
    const m = /^en:(.+)$/.exec(String(tag || '').trim());
    if (m) title = m[1].trim();
    if (!title && typeof lat === 'number' && typeof lon === 'number' && name) {
      const geo = await this.wikiQuery({
        list: 'geosearch',
        gscoord: `${lat}|${lon}`,
        gsradius: '1000',
        gslimit: '15',
      });
      title = bestTitle(name, (geo?.query?.geosearch || []).map((g: any) => String(g.title)));
    }
    if (!title) return null;

    const pageRes = await this.wikiQuery({
      titles: title,
      redirects: '1',
      prop: 'extracts|pageimages|description|info',
      exintro: '1',
      explaintext: '1',
      exsentences: '5',
      piprop: 'name',
      // Only photos with a free licence (never the fair-use posters and logos).
      pilicense: 'free',
      inprop: 'url',
    });
    const page = pageRes?.query?.pages?.[0];
    if (!page || page.missing) return null;

    const extract = cleanWikiExtract(String(page.extract || '').replace(/\s+\n/g, '\n').trim());
    const description = extract ? extract.slice(0, 2000) : '';
    const desc = String(page.description || '').trim();
    const shortDescription = desc && desc.length <= 200 ? desc[0].toUpperCase() + desc.slice(1) : '';

    let photo: WikiPhoto | null = null;
    let photoNote = '';
    if (page.pageimage) {
      const checked = await this.filePhoto(String(page.pageimage), String(page.title));
      photo = checked.photo;
      photoNote = checked.note;
    } else {
      photoNote = 'The Wikipedia article has no free main photo.';
    }

    return {
      title: String(page.title),
      url: String(page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title)}`),
      shortDescription,
      description,
      photo,
      photoNote,
    };
  }

  /**
   * A free Wikipedia photo of a place or destination: the main photo of its article
   * (the `en:Title` tag from OpenStreetMap, or the article found by name and position).
   * Null when there is none. Never throws.
   */
  async findPhoto(opts: {
    name: string;
    wikipediaTag?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    /** Destinations: try the article named like the destination first. */
    byName?: boolean;
  }): Promise<WikiPhoto | null> {
    const lat = typeof opts.latitude === 'number' ? opts.latitude : undefined;
    const lon = typeof opts.longitude === 'number' ? opts.longitude : undefined;
    const cacheKey = `p:${opts.byName ? 'n' : 'g'}:${opts.wikipediaTag || ''}:${opts.name}:${lat},${lon}`;
    const cached = this.fromCache(cacheKey);
    if (cached !== null) return cached.photo;
    try {
      let photo: WikiPhoto | null = null;
      if (opts.byName) {
        photo = (await this.destinationSummary(opts.name, lat, lon))?.photo || null;
      } else {
        photo = (await this.wikipedia(opts.wikipediaTag || undefined, opts.name, lat, lon))?.photo || null;
      }
      this.toCache(cacheKey, { photo });
      return photo;
    } catch (err) {
      this.logger.warn(`Wikipedia photo for ${opts.name} failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Credit for a photo that is already on Wikimedia Commons (an upload.wikimedia.org
   * link without a credit, e.g. from an import file). Null when the link is not a
   * Commons file or its licence is not free. Never throws.
   */
  async commonsCredit(url: string): Promise<Omit<WikiPhoto, 'url' | 'caption'> | null> {
    const file = commonsFileName(url);
    if (!file) return null;
    try {
      const { photo } = await this.filePhoto(file, file.replace(/\.[a-z0-9]+$/i, ''), { anyWidth: true });
      if (!photo) return null;
      return { credit: photo.credit, source: 'wikipedia', sourceUrl: photo.sourceUrl, licenseUrl: photo.licenseUrl };
    } catch (err) {
      this.logger.warn(`Commons credit for ${file} failed: ${(err as Error).message}`);
      return null;
    }
  }

  /** Licence, author and a standard-width link of one Commons file. */
  private async filePhoto(file: string, title: string, opts: { anyWidth?: boolean } = {}) {
    const img = await this.wikiQuery({
      titles: `File:${file}`,
      prop: 'imageinfo',
      iiprop: 'url|size|extmetadata',
      iiurlwidth: String(WIKI_PHOTO_WIDTH),
    });
    const info = img?.query?.pages?.[0]?.imageinfo?.[0];
    const meta = info?.extmetadata || {};
    const licence = stripHtml(meta.LicenseShortName?.value);
    const artist = stripHtml(meta.Artist?.value) || 'Unknown author';
    // The original's width: the thumbnail link is never wider than the original.
    const width = Number(info?.width || info?.thumbwidth || 0);
    const url = String(info?.thumburl || info?.url || '');
    const sourceUrl = String(info?.descriptionurl || '');
    const licenseUrl = String(meta.LicenseUrl?.value || '').trim();
    let note = '';
    let photo: WikiPhoto | null = null;
    if (!info) {
      note = 'The Wikipedia photo could not be found on Wikimedia Commons.';
    } else if (!url.startsWith('https://')) {
      note = 'The Wikipedia photo has no usable link.';
    } else if (!OPEN_LICENCE.test(licence)) {
      note = `The Wikipedia photo was skipped because its licence (${licence || 'unknown'}) may not allow reuse.`;
    } else if (!opts.anyWidth && width && width < MIN_PHOTO_WIDTH) {
      note = `The Wikipedia photo was skipped because it is only ${width}px wide.`;
    } else {
      photo = {
        url,
        caption: stripHtml(meta.ObjectName?.value).slice(0, 300) || title,
        credit: `${artist}, ${licence}, via Wikimedia Commons`.slice(0, 300),
        source: 'wikipedia',
        ...(sourceUrl.startsWith('https://') ? { sourceUrl: sourceUrl.slice(0, 2000) } : {}),
        ...(/^https?:\/\//.test(licenseUrl) ? { licenseUrl: licenseUrl.replace(/^http:/, 'https:').slice(0, 2000) } : {}),
      };
    }
    return { photo, note };
  }

  private async wikiQuery(params: Record<string, string>) {
    const qs = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params });
    const res = await fetch(`${WIKI_API}?${qs}`, {
      headers: { 'User-Agent': this.userAgent, 'Api-User-Agent': this.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
    return res.json() as Promise<any>;
  }

  // ==================== GEOAPIFY ====================

  private async geoapify(pathAndQuery: string) {
    const key = this.apiKey;
    if (!key) {
      throw new ServiceUnavailableException(
        'Fetch details is not set up yet. Add a Geoapify key as GEOAPIFY_API_KEY in the server settings.',
      );
    }
    const sep = pathAndQuery.includes('?') ? '&' : '?';
    let res: Response;
    try {
      res = await fetch(`${GEOAPIFY}${pathAndQuery}${sep}apiKey=${encodeURIComponent(key)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      this.logger.error(`Geoapify request failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Geoapify could not be reached. Try again in a minute.');
    }
    if (res.status === 401 || res.status === 403) {
      throw new ServiceUnavailableException('Geoapify refused the key. Check GEOAPIFY_API_KEY in the server settings.');
    }
    if (res.status === 429) {
      throw new ServiceUnavailableException("Today's free Geoapify limit is used up. Try again tomorrow.");
    }
    if (res.status === 404) throw new NotFoundException('Geoapify has no details for this place');
    if (!res.ok) {
      this.logger.error(`Geoapify HTTP ${res.status}`);
      throw new ServiceUnavailableException('Geoapify had an error. Try again in a minute.');
    }
    return res.json() as Promise<any>;
  }

  // ==================== CACHE ====================

  private fromCache(key: string) {
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value;
    if (hit) this.cache.delete(key);
    return null;
  }

  private toCache(key: string, value: any) {
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
  }

  /** For tests. */
  clearCache() {
    this.cache.clear();
  }
}

// ==================== HELPERS ====================

export function mapCategory(categories: unknown): PlaceCategory | undefined {
  const list = Array.isArray(categories) ? categories.map(String) : [];
  for (const [prefix, cat] of CATEGORY_MAP) {
    if (list.some((c) => c === prefix || c.startsWith(`${prefix}.`))) return cat;
  }
  return undefined;
}

function mapFacilities(fac: any, raw: Record<string, any>): PlaceFacility[] {
  const out = new Set<PlaceFacility>();
  const yes = (v: any) => v === true || v === 'yes' || v === 'designated';
  if (yes(fac?.wheelchair) || yes(raw.wheelchair)) out.add(PlaceFacility.WHEELCHAIR_ACCESS);
  if (yes(fac?.toilets) || yes(raw.toilets)) out.add(PlaceFacility.RESTROOM);
  if (yes(fac?.internet_access) || ['wlan', 'yes'].includes(String(raw.internet_access || ''))) {
    out.add(PlaceFacility.WIFI);
  }
  if (yes(fac?.dogs) || yes(raw.dog)) out.add(PlaceFacility.PET_FRIENDLY);
  if (yes(raw.drinking_water)) out.add(PlaceFacility.DRINKING_WATER);
  return [...out];
}

/**
 * "File.jpg" from a Wikimedia Commons link, full size or thumbnail:
 * …/wikipedia/commons/a/ab/File.jpg or …/wikipedia/commons/thumb/a/ab/File.jpg/1280px-File.jpg.
 * Null for anything else (other sites, or files local to one Wikipedia, which may not be free).
 */
export function commonsFileName(url: string): string | null {
  const u = String(url || '').trim();
  if (!WIKIMEDIA_UPLOAD.test(u)) return null;
  const path = u.replace(WIKIMEDIA_UPLOAD, '').split(/[?#]/)[0];
  const m = /^(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/]+)/.exec(path);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).replace(/_/g, ' ');
  } catch {
    return null;
  }
}

function firstValue(v: unknown): string {
  return String(v || '')
    .split(';')[0]
    .trim();
}

export function stripHtml(v: unknown): string {
  return String(v || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !['the', 'of', 'and'].includes(w));

/** Picks the nearby Wikipedia title that shares most words with the place name, or null. */
export function bestTitle(name: string, titles: string[]): string | null {
  const target = new Set(words(name));
  if (!target.size) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const t of titles) {
    const tw = new Set(words(t.split(',')[0]));
    if (!tw.size) continue;
    const shared = [...target].filter((w) => tw.has(w)).length;
    const score = shared / Math.max(target.size, tw.size);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/**
 * Wikipedia intros start with pronunciations and other-language names:
 * "Mussoorie (Garhwali: [məsuːriː]) is a hill station…". Drops those brackets from
 * the first sentence; other brackets stay.
 */
export function cleanWikiExtract(text: string): string {
  if (!text) return text;
  // End of the first sentence, not counting full stops inside brackets ("lit. 'Northern Land'").
  let depth = 0;
  let headEnd = Math.min(text.length, 600);
  for (let i = 0; i < headEnd; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;
    else if (ch === '.' && depth === 0 && /\s/.test(text[i + 1] || '')) {
      headEnd = i + 1;
      break;
    }
  }
  let head = text.slice(0, headEnd);
  const tail = text.slice(headEnd);
  const noisy = /pronounced|pronunciation|listen|ⓘ|IPA|[ːˈˌəɪʊɛɔæɐʃʒθðŋɳɖɾʰ]|\[|^\s*(?:[A-Z][\p{L} ]{1,30}):|;\s*lit\.|\blit\.|\bromani[sz]ed\b|\b[A-Z][a-z]+ script\b/u;
  let prev = '';
  while (prev !== head) {
    prev = head;
    head = head.replace(/\s*\((?:[^()]|\([^()]*\))*\)/g, (m) => (noisy.test(m.replace(/^\s*\(/, '')) ? '' : m));
  }
  head = head.replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1');
  return (head + tail).trim();
}

/** "Q12345" from an OSM/Geoapify wikidata tag, or null. */
export function wikidataId(v: unknown): string | null {
  const m = /^Q\d+$/i.exec(String(v || '').trim());
  return m ? m[0].toUpperCase() : null;
}

/** Number of Wikipedia languages in Wikidata sitelinks (not Commons, Wikivoyage, Wikisource and the like). */
export function wikipediaLanguages(sitelinks: Record<string, unknown> | string[] | null | undefined): number {
  const NOT_WIKIPEDIA = new Set(['commonswiki', 'specieswiki', 'metawiki', 'mediawikiwiki', 'wikidatawiki', 'sourceswiki', 'outreachwiki', 'wikimaniawiki']);
  return (Array.isArray(sitelinks) ? sitelinks : Object.keys(sitelinks || {})).filter((k) => /^[a-z_]+wiki$/.test(k) && !NOT_WIKIPEDIA.has(k)).length;
}

/** Sights and activities that are businesses or services, not places to visit. */
const NOT_A_SIGHT = /\b(school|institute|academy|college|university|cafe|caf[eé]|restaurant|hotel|hostel|shop|store|depot|book(s|shop)?|agency|travels|tours|walks|rentals?|hire|bank|atm|hospital|pharmacy)\b/i;

/**
 * The listings of a Wikivoyage guide's "See" and "Do" sections ({{see}}, {{do}}, and
 * {{listing}}/{{marker}} inside those sections), in the guide's order. Businesses
 * (schools, shops, tour companies…) are left out.
 */
/** A city a state's travel guide lists: its name, and the point and Wikidata id when given. */
export interface GuideCity {
  name: string;
  latitude: number | null;
  longitude: number | null;
  wikidata: string | null;
}

/**
 * The cities under a Wikivoyage region page's "Cities" heading, in the guide's order. Each
 * bullet is a {{marker|type=city|name=[[X]]…}} or a plain "* [[X]] — …"; the first link names it.
 */
export function parseGuideCities(wikitext: string): GuideCity[] {
  const text = String(wikitext || '');
  const head = /^==\s*Cities\s*==\s*$/im.exec(text);
  if (!head) return [];
  const rest = text.slice(head.index + head[0].length);
  const next = /^==[^=].*==\s*$/m.exec(rest);
  const section = next ? rest.slice(0, next.index) : rest;
  const out: GuideCity[] = [];
  const seen = new Set<string>();
  // A bullet runs until the next bullet; a marker can span several lines.
  for (const bullet of section.split(/^\*/m).slice(1)) {
    const isMarker = /^\s*\{\{\s*marker\s*\|/i.test(bullet);
    const end = bullet.indexOf('}}');
    const marker = isMarker ? (end >= 0 ? bullet.slice(0, end + 2) : bullet) : '';
    const field = (k: string) => {
      const m = new RegExp(`\\|\\s*${k}\\s*=\\s*([^|}\\n]*)`, 'i').exec(marker);
      return m ? m[1].trim() : '';
    };
    // A marker's name: the link right after "name=", else its plain text. A plain bullet: its first link.
    const nameAt = isMarker ? marker.search(/\|\s*name\s*=/i) : 0;
    const nameSource = isMarker ? (nameAt >= 0 ? marker.slice(nameAt).replace(/^\|\s*name\s*=\s*/i, '') : '') : bullet;
    const link = /^\s*\[\[([^|\]#]+)(?:\|[^\]]*)?\]\]/.exec(nameSource) || (isMarker ? null : /\[\[([^|\]#]+)(?:\|[^\]]*)?\]\]/.exec(nameSource));
    const plain = isMarker ? field('name').replace(/'{2,}/g, '') : '';
    const raw = (link ? link[1] : plain).trim();
    const name = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (!name || name.length > 100 || /^(image|file):/i.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const num = (v: string) => (v && Number.isFinite(Number(v)) ? Number(v) : null);
    const latitude = num(field('lat'));
    const longitude = num(field('long'));
    const wd = /^Q\d+$/i.test(field('wikidata')) ? field('wikidata').toUpperCase() : null;
    out.push({ name, latitude, longitude, wikidata: wd });
  }
  return out;
}

export function parseGuideListings(wikitext: string): GuideListing[] {
  const text = String(wikitext || '');
  const heads = [...text.matchAll(/^==+\s*(.*?)\s*==+\s*$/gm)].map((m) => ({ at: m.index as number, level: (m[0].match(/^=+/) as RegExpMatchArray)[0].length, title: m[1] }));
  const sectionAt = (pos: number): 'see' | 'do' | null => {
    // The nearest level-2 heading above the listing decides ("=== Temples ===" under "== See ==").
    const top = heads.filter((h) => h.at < pos && h.level === 2).pop();
    const t = (top?.title || '').trim().toLowerCase();
    return t === 'see' ? 'see' : t === 'do' ? 'do' : null;
  };
  const out: GuideListing[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*(see|do|listing|marker)\s*\|/gi)) {
    const start = m.index as number;
    let depth = 0;
    let end = start;
    while (end < text.length) {
      if (text.startsWith('{{', end)) {
        depth++;
        end += 2;
      } else if (text.startsWith('}}', end)) {
        depth--;
        end += 2;
        if (depth === 0) break;
      } else end++;
    }
    const kind = m[1].toLowerCase();
    const section = kind === 'see' || kind === 'do' ? (kind as 'see' | 'do') : sectionAt(start);
    if (!section) continue;
    // Top-level fields only: nested templates and links keep their own "|".
    const body = text.slice(start + 2, end - 2);
    const fields: Record<string, string> = {};
    let d = 0;
    let part = '';
    const parts: string[] = [];
    for (let i = 0; i < body.length; i++) {
      const two = body.slice(i, i + 2);
      if (two === '{{' || two === '[[') {
        d++;
        part += two;
        i++;
      } else if (two === '}}' || two === ']]') {
        d--;
        part += two;
        i++;
      } else if (body[i] === '|' && d === 0) {
        parts.push(part);
        part = '';
      } else part += body[i];
    }
    parts.push(part);
    for (const p of parts.slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) fields[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
    }
    const clean = (v?: string) => stripHtml(String(v || '').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '')).trim();
    const name = clean(fields.name);
    if (!name || name.length > 120 || NOT_A_SIGHT.test(name) || !isForVisitors(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const lat = Number(fields.lat);
    const lon = Number(fields.long ?? fields.lon);
    const ok = fields.lat && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    out.push({
      name: name.slice(0, 200),
      alt: clean(fields.alt) || null,
      latitude: ok ? lat : null,
      longitude: ok ? lon : null,
      wikidata: wikidataId(fields.wikidata),
      section,
    });
  }
  return out;
}
