import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DestinationType, EntityStatus, PlacePublishState } from '../../common/enums';
import { currencyForCountry } from '../../common/utils/country-currency';
import { escapeRegex } from '../../common/utils/validation.util';
import { Destination, DestinationDocument } from '../../database/schemas/destination.schema';
import { ItineraryItem } from '../../database/schemas/itinerary-item.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { SavedItem } from '../../database/schemas/saved-item.schema';
import {
  DestinationCandidate,
  GuideCity,
  GuideListing,
  NearbySuggestion,
  PLACE_LOOKUP_ATTRIBUTION,
  PlaceLookupService,
  SuggestionGroup,
  TownCandidate,
  cleanWikiExtract,
} from '../../integrations/place-lookup/place-lookup.service';
import { findExisting, QuickAddPlacesService } from '../admin/quick-add-places.service';
import { DestinationsService } from './destinations.service';
import { destinationCredit } from './free-photos.service';
import { AUTO_FILL_VERSION, isFillDone } from './fill-status';
import { chooseCities, townKey, withGuideCities } from './state-cities';
import { chooseWithGuide, GUIDE_RADIUS_M, GuideItem, matchListing, metres, PlaceChoice, trustPositions } from './guide-places';

export { AUTO_FILL_VERSION, isFillDone };

/** How many places an auto-added destination gets, at most. */
export const AUTO_FILL_TARGET = 20;
/** A place needs Wikipedia articles in at least this many languages to count as loved by travellers. */
export const POPULAR_MIN_LANGUAGES = 3;
/** Fewer popular places than this → also take places with any Wikipedia article, most languages first. */
const AUTO_FILL_MIN = 6;
/** Kinds of places looked for (each about 4 Geoapify credits, cached for an hour). */
const AUTO_FILL_GROUPS: SuggestionGroup[] = ['sights', 'temples', 'nature', 'activities'];
/** Destination types searched inside their boundary, not in a circle around their centre. */
const BOUNDARY_TYPES = new Set(['STATE', 'COUNTRY', 'TOURIST_REGION']);
/** Stop starting new places after this long, so the request ends in time; the next call goes on. */
const FILL_BUDGET_MS = 6_000;
const FILL_PARALLEL = 5;
/** Two destinations with the same name this close are the same one. */
const SAME_DESTINATION_KM = 30;
/** Rules for picking a state's cities. v2: the state's travel guide's city list comes first. */
export const CITIES_FILL_VERSION = 2;
/** A map town this close to the point a state guide gives for a city is that city. */
const GUIDE_CITY_RADIUS_M = 20_000;

export interface AutoFillStatus {
  added: number;
  skipped: number;
  failed: number;
  remaining: number;
  done: boolean;
}

/**
 * Destinations the app adds by itself: when a user searches for a destination we
 * don't have, the app shows matches from the map (Geoapify), and the one the user
 * picks is created right away; the app then calls fill() while the user is on the
 * screen, and well-known sights (Geoapify + Wikipedia) are added a few at a time.
 * Both go live at once; admin sees them tagged "Auto-added" to review.
 */
@Injectable()
export class DestinationDiscoveryService {
  private readonly logger = new Logger(DestinationDiscoveryService.name);

  constructor(
    @InjectModel(Destination.name) private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(ItineraryItem.name) private readonly itineraryItemModel: Model<any>,
    @InjectModel(SavedItem.name) private readonly savedItemModel: Model<any>,
    private readonly lookup: PlaceLookupService,
    private readonly quickAdd: QuickAddPlacesService,
    private readonly destinations: DestinationsService,
  ) {}

  /** Map matches for what the user typed, each saying whether we already have it. Nothing is saved. */
  async search(q: string) {
    const candidates = await this.lookup.searchDestinations(q);
    const results = await Promise.all(
      candidates.map(async (c) => {
        const existing = await this.findExistingDestination(c);
        return {
          ...c,
          existingId: existing ? String(existing._id) : null,
          available: !existing || existing.status === EntityStatus.ACTIVE,
        };
      }),
    );
    return { results: results.filter((r) => r.available), attribution: PLACE_LOOKUP_ATTRIBUTION };
  }

  /**
   * Map matches for text being typed, for search suggestions. Never throws: when the
   * map can't be reached, suggestions just show our own destinations.
   */
  async suggest(q: string) {
    try {
      const candidates = await this.lookup.autocompleteDestinations(q);
      const out = await Promise.all(
        candidates.map(async (c) => {
          const existing = await this.findExistingDestination(c);
          return { ...c, existingId: existing ? String(existing._id) : null, available: !existing || existing.status === EntityStatus.ACTIVE };
        }),
      );
      return out.filter((r) => r.available);
    } catch (err) {
      this.logger.warn(`Destination suggestions for "${q}" failed: ${(err as Error).message}`);
      return [];
    }
  }

  /**
   * Adds the picked match as a destination (or finds the one we have) and returns it
   * at once, without places. The app then calls fill() until autoFill.done.
   */
  async discover(q: string, placeId: string, userId?: string | null) {
    const c = await this.findCandidate(q, placeId);
    if (!c) throw new BadRequestException('That result is no longer in the search. Search again and pick it.');

    let dest: any = await this.findExistingDestination(c);
    let created = false;
    if (dest && dest.status !== EntityStatus.ACTIVE) {
      throw new NotFoundException('This destination is not available');
    }
    if (!dest) {
      dest = await this.createFrom(c, userId || null);
      created = true;
    }
    const full: any = await this.destinationModel.findById(dest._id).select('autoAdded autoFill').lean().exec();
    return {
      created,
      destination: await this.destinations.getById(String(dest._id)),
      autoFill: full?.autoAdded ? fillStatus(full.autoFill) : null,
    };
  }

  /** The match the user picked: from suggestions (autocomplete) or from a full search. Both are cached. */
  private async findCandidate(q: string, placeId: string): Promise<DestinationCandidate | null> {
    const fromSuggest = await this.lookup.autocompleteDestinations(q).catch(() => [] as DestinationCandidate[]);
    const hit = fromSuggest.find((x) => x.placeId === placeId);
    if (hit) return hit;
    const fromSearch = await this.lookup.searchDestinations(q);
    return fromSearch.find((x) => x.placeId === placeId) || null;
  }

  /** Adds the next few places of an auto-added destination. Public; the app calls it until done. */
  async fillPublic(destinationId: string) {
    const dest: any = await this.destinationModel.findById(destinationId).select('autoAdded status').lean().exec();
    if (!dest || dest.status !== EntityStatus.ACTIVE) throw new NotFoundException('Destination not found');
    if (!dest.autoAdded) return { added: 0, skipped: 0, failed: 0, remaining: 0, done: true };
    return this.fill(destinationId);
  }

  // ==================== CREATE ====================

  private async createFrom(c: DestinationCandidate, userId: string | null, extra: Record<string, any> = {}) {
    const parentDestinationId = extra.parentDestinationId ?? (await this.stateIdFor(c));
    const summary = await this.lookup.destinationSummary(c.name, c.latitude, c.longitude);
    const doc = {
      name: c.name,
      slug: await this.freeSlug(c),
      type: c.type,
      countryCode: c.countryCode,
      description: summary?.description || '',
      // A free Wikipedia photo with its credit; the team's own photo replaces it later.
      ...(summary?.photo
        ? { imageUrl: summary.photo.url, images: [summary.photo.url], imageCredit: destinationCredit(summary.photo), photoCheckedAt: new Date() }
        : { photoCheckedAt: new Date() }),
      latitude: c.latitude,
      longitude: c.longitude,
      timezone: c.timezone || 'UTC',
      localCurrency: currencyForCountry(c.countryCode),
      status: EntityStatus.ACTIVE,
      autoAdded: true,
      addedByUserId: userId,
      providerPlaceId: c.placeId,
      parentDestinationId,
      ...extra,
    };
    try {
      const createdDoc = await this.destinationModel.create(doc);
      this.logger.log(`Auto-added destination ${c.name} (${c.countryCode}) from an app search`);
      return createdDoc.toObject({ transform: false } as any);
    } catch (err: any) {
      // Two users picked it at the same moment: use the one that won.
      if (err?.code === 11000) {
        const again = await this.findExistingDestination(c);
        if (again) return again;
      }
      throw err;
    }
  }

  private async freeSlug(c: DestinationCandidate) {
    const base = slugify(c.name).slice(0, 80) || 'destination';
    const region = slugify(c.region.split(',')[0] || '');
    const country = c.countryCode.toLowerCase();
    const tries = [base, region && `${base}-${region}`, `${base}-${country}`].filter(Boolean) as string[];
    for (let i = 2; i < 30; i++) tries.push(`${base}-${country}-${i}`);
    for (const slug of tries) {
      if (!(await this.destinationModel.exists({ slug }))) return slug;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  /** A destination we already have (any status) that is the same as the match. */
  async findExistingDestination(c: DestinationCandidate): Promise<any | null> {
    const docs: any[] = await this.destinationModel
      .find({
        $or: [
          { providerPlaceId: c.placeId },
          { name: { $regex: `^${escapeRegex(c.name)}$`, $options: 'i' } },
          { slug: slugify(c.name) },
        ],
      })
      .select('name slug type status countryCode latitude longitude providerPlaceId autoAdded')
      .lean()
      .exec();
    return (
      docs.find((d) => d.providerPlaceId === c.placeId) ||
      docs.find((d) => isSameDestination(d, c)) ||
      null
    );
  }

  /** The state destination a new city or region belongs in, when we have it. */
  private async stateIdFor(c: DestinationCandidate): Promise<string | null> {
    if (!c.state || (c.type !== 'CITY' && c.type !== 'TOURIST_REGION')) return null;
    const state: any = await this.destinationModel
      .findOne({ type: 'STATE', countryCode: c.countryCode, name: { $regex: `^${escapeRegex(c.state)}$`, $options: 'i' } })
      .select('_id')
      .lean()
      .exec();
    return state ? String(state._id) : null;
  }

  // ==================== CITIES OF A STATE ====================

  /**
   * Finds the cities travellers visit in a state, once: towns inside the state's boundary
   * (Geoapify) ranked by Wikivoyage and Wikipedia (free). Each becomes a CITY destination
   * of the state (auto-added, live at once, its places fill in when opened); cities we
   * already have are put under the state if they have no state yet. Public; the app calls
   * it when a state's citiesStatus.done is false. Returns the state's cities.
   */
  async fillCities(stateId: string) {
    const state: any = await this.destinationModel.findById(stateId).lean().exec();
    if (!state || state.status !== EntityStatus.ACTIVE) throw new NotFoundException('Destination not found');
    if (state.type !== 'STATE') throw new BadRequestException('Only a state has cities');
    // Picked under older rules (no travel-guide list): picked again once, keeping every city.
    const repick = !!state.citiesFill?.finishedAt && (state.citiesFill.v || 1) < CITIES_FILL_VERSION;
    if (state.citiesFill && !repick) return this.citiesResult(stateId);

    // Claim the work so two calls don't both add cities.
    const claimed = await this.destinationModel
      .findOneAndUpdate(
        repick ? { _id: stateId, 'citiesFill.startedAt': state.citiesFill.startedAt, 'citiesFill.v': state.citiesFill.v ?? null } : { _id: stateId, citiesFill: null },
        { $set: { citiesFill: { v: CITIES_FILL_VERSION, startedAt: new Date(), finishedAt: null } } },
      )
      .exec();
    if (!claimed) return this.citiesResult(stateId);

    let added = 0;
    let linked = 0;
    try {
      const boundaryId = state.providerPlaceId || (await this.findStatePlaceId(state));
      if (!boundaryId) throw new Error('state not found on the map');
      const towns = await this.lookup.townsIn(boundaryId, state);
      const signals = await this.lookup.travelSignals(towns.map((t) => t.wikidata || ''));
      if (towns.length && !signals.size) throw new Error('Wikidata could not be reached');
      // The state's travel guide names the cities travellers go to; the boundary search alone
      // returns up to 200 towns near the middle of the state and can miss far ones (Jaisalmer).
      const guideCities = await this.lookup.stateGuideCities(state.name);
      if (guideCities === null) throw new Error('Wikivoyage could not be reached');
      const guide = await this.guideTowns(guideCities, towns, state);
      const chosen = withGuideCities(guide, chooseCities(towns, signals));
      // Cities picked before keep their place in the state, after the ones picked now.
      if (repick) {
        await this.destinationModel.updateMany({ parentDestinationId: stateId, stateRank: { $ne: null } }, { $inc: { stateRank: 100 } });
      }
      await Promise.all(
        chosen.map(async (t, i) => {
          const c: DestinationCandidate = {
            placeId: t.placeId,
            name: t.name,
            region: [state.name, state.countryCode === 'IN' ? 'India' : null].filter(Boolean).join(', '),
            type: DestinationType.CITY,
            countryCode: state.countryCode,
            latitude: t.latitude,
            longitude: t.longitude,
            timezone: state.timezone || null,
            state: state.name,
          };
          const have = await this.findExistingDestination(c);
          if (have) {
            if (String(have._id) === stateId) return;
            const r = await this.destinationModel.updateOne(
              { _id: have._id, $or: [{ parentDestinationId: null }, { parentDestinationId: stateId }] },
              { $set: { parentDestinationId: stateId, stateRank: i + 1 } },
            );
            if (r.modifiedCount) linked++;
            return;
          }
          await this.createFrom(c, null, { parentDestinationId: stateId, stateRank: i + 1 });
          added++;
        }),
      );
      await this.destinationModel.updateOne(
        { _id: stateId },
        { $set: { citiesFill: { v: CITIES_FILL_VERSION, startedAt: claimed.get('citiesFill')?.startedAt, finishedAt: new Date(), added, linked, guide: guide.length } } },
      );
      this.logger.log(`Cities of ${state.name}: added ${added}, linked ${linked}`);
    } catch (err) {
      // Let the next open try again.
      this.logger.warn(`Could not find cities of ${state.name}: ${(err as Error).message}`);
      await this.destinationModel.updateOne({ _id: stateId }, { $set: { citiesFill: null } });
    }
    return this.citiesResult(stateId);
  }

  /**
   * The travel guide's cities as towns: the boundary search's own town when it has the same
   * name or Wikidata id, else a map search for the name inside the state (1 credit each),
   * taking the town with that name or the one nearest the guide's point. Guide order kept.
   */
  private async guideTowns(guide: GuideCity[], towns: TownCandidate[], state: any): Promise<TownCandidate[]> {
    const found = await Promise.all(
      guide.map(async (g): Promise<TownCandidate | null> => {
        const key = townKey(g.name);
        const own = towns.find((t) => (g.wikidata && t.wikidata === g.wikidata) || townKey(t.name) === key);
        if (own) return own;
        try {
          const hits = await this.lookup.townsInStateMatching(g.name, state);
          const near = (h: DestinationCandidate) =>
            g.latitude !== null && g.longitude !== null ? metres(g.latitude as number, g.longitude as number, h.latitude, h.longitude) : Number.POSITIVE_INFINITY;
          const hit =
            hits.find((h) => townKey(h.name) === key) ||
            hits.filter((h) => near(h) <= GUIDE_CITY_RADIUS_M).sort((a, b) => near(a) - near(b))[0];
          return hit ? { placeId: hit.placeId, name: g.name, latitude: hit.latitude, longitude: hit.longitude, wikidata: g.wikidata } : null;
        } catch (err) {
          this.logger.warn(`Could not place ${g.name} (${state.name}): ${(err as Error).message}`);
          return null;
        }
      }),
    );
    return found.filter((t): t is TownCandidate => !!t);
  }

  private async citiesResult(stateId: string) {
    const state: any = await this.destinationModel.findById(stateId).select('citiesFill').lean().exec();
    return { done: !!state?.citiesFill?.finishedAt, cities: await this.destinations.cities(stateId) };
  }

  /**
   * Cities to add to a state trip for what is typed: the state's cities we have (any, by
   * name) and towns on the map in the state that we don't have yet. Nothing is saved.
   */
  async searchStateCities(stateId: string, q: string) {
    const state = await this.liveState(stateId);
    const text = String(q || '').trim();
    if (text.length < 2) return { results: [] };
    const [ours, onMap] = await Promise.all([
      this.destinationModel
        .find({ parentDestinationId: stateId, status: EntityStatus.ACTIVE, name: { $regex: escapeRegex(text), $options: 'i' } })
        .select('name')
        .limit(10)
        .lean()
        .exec(),
      this.lookup.townsInStateMatching(text, state).catch((err) => {
        this.logger.warn(`City search in ${state.name} failed: ${(err as Error).message}`);
        return [] as DestinationCandidate[];
      }),
    ]);
    const results: any[] = ours.map((d: any) => ({ destinationId: String(d._id), placeId: null, name: d.name, region: state.name }));
    for (const c of onMap) {
      const have = await this.findExistingDestination(c);
      if (have && have.status !== EntityStatus.ACTIVE) continue;
      if (have && results.some((r) => r.destinationId === String(have._id))) continue;
      if (have && String(have._id) === stateId) continue;
      results.push({ destinationId: have ? String(have._id) : null, placeId: c.placeId, name: c.name, region: c.region });
    }
    return { results: results.slice(0, 10), attribution: PLACE_LOOKUP_ATTRIBUTION };
  }

  /**
   * Adds a town the traveller picked to the state's cities: a new auto-added CITY under the
   * state (places fill in via auto-fill), or the one we have, put under the state if it has
   * none. Returns the city and how far its places are.
   */
  async addStateCity(stateId: string, q: string, placeId: string, userId?: string | null) {
    const state = await this.liveState(stateId);
    const c = (await this.lookup.townsInStateMatching(q, state).catch(() => [] as DestinationCandidate[])).find((x) => x.placeId === placeId);
    if (!c) throw new BadRequestException('That town is no longer in the search. Search again and pick it.');
    let dest: any = await this.findExistingDestination(c);
    if (dest && dest.status !== EntityStatus.ACTIVE) throw new NotFoundException('This city is not available');
    if (dest && String(dest._id) === stateId) throw new BadRequestException('Pick a city of the state, not the state itself');
    if (dest) {
      await this.destinationModel.updateOne({ _id: dest._id, parentDestinationId: null }, { $set: { parentDestinationId: stateId } });
    } else {
      dest = await this.createFrom(c, userId || null, { parentDestinationId: stateId });
    }
    const full: any = await this.destinationModel.findById(dest._id).select('autoAdded autoFill').lean().exec();
    return {
      destination: await this.destinations.getById(String(dest._id)),
      autoFill: full?.autoAdded ? fillStatus(full.autoFill) : null,
    };
  }

  private async liveState(stateId: string): Promise<any> {
    const state: any = await this.destinationModel.findById(stateId).select('name type status countryCode latitude longitude').lean().exec();
    if (!state || state.status !== EntityStatus.ACTIVE) throw new NotFoundException('Destination not found');
    if (state.type !== DestinationType.STATE) throw new BadRequestException('Only a state has cities');
    return state;
  }

  /** Geoapify id of a state the team added by hand (it has none), saved for next time. */
  private async findStatePlaceId(state: any): Promise<string | null> {
    const found = await this.lookup.searchDestinations(state.name).catch(() => [] as DestinationCandidate[]);
    const hit = found.find((c) => c.type === 'STATE' && c.countryCode === state.countryCode && isSameDestination(state, { ...c, type: DestinationType.COUNTRY }));
    if (!hit) return null;
    await this.destinationModel.updateOne({ _id: state._id, providerPlaceId: null }, { $set: { providerPlaceId: hit.placeId } });
    return hit.placeId;
  }

  // ==================== FILL WITH PLACES ====================

  /** Picks the places once, then adds them a few at a time until the time budget runs out. */
  async fill(destinationId: string): Promise<AutoFillStatus> {
    const started = Date.now();
    let dest: any = await this.destinationModel.findById(destinationId).lean().exec();
    if (!dest) throw new NotFoundException('Destination not found');

    // Filled under older rules: tidy the description and pick places again (existing ones are skipped).
    if (dest.autoFill && (dest.autoFill.v || 1) < AUTO_FILL_VERSION && !dest.autoFill.pending?.length) {
      const reset = await this.destinationModel
        .findOneAndUpdate(
          { _id: destinationId, 'autoFill.startedAt': dest.autoFill.startedAt },
          { $set: { autoFill: null, description: cleanWikiExtract(dest.description || '') } },
          { new: true },
        )
        .lean()
        .exec();
      if (reset) dest = reset;
    }

    if (!dest.autoFill) {
      // Claim the start so two calls don't both pick places.
      const claimed = await this.destinationModel
        .findOneAndUpdate(
          { _id: destinationId, autoFill: null },
          { $set: { autoFill: { v: AUTO_FILL_VERSION, pending: [], added: 0, skipped: 0, failed: 0, startedAt: new Date(), finishedAt: null } } },
          { new: true },
        )
        .lean()
        .exec();
      if (claimed) {
        let picked: (string | { guide: GuideItem })[] = [];
        let hidden = 0;
        try {
          const existing = await this.quickAdd.existingPlaces(destinationId);
          // A town's travel guide lists what travellers go to see; a state's lists towns, not sights.
          const [found, listings] = await Promise.all([
            this.findPlaces(dest),
            BOUNDARY_TYPES.has(dest.type) ? Promise.resolve(null) : this.lookup.guideListings(dest.name),
          ]);
          const guide = listings?.length ? await this.guidePlaces(dest, found, listings) : null;
          const scores = await this.lookup.popularity(
            [...found.map((f) => f.wikidata), ...(guide || []).map((g) => g.wikidata)].filter(Boolean) as string[],
          );
          const chosen = guide?.length
            ? chooseWithGuide(guide, scores.size ? choosePopular(found, scores, AUTO_FILL_TARGET, AUTO_FILL_MIN - guide.length) : [], scores, AUTO_FILL_TARGET)
            : choosePopular(found, scores).map(toChoice);
          picked = chosen
            .filter((c) => !findExisting({ ...c, placeId: c.placeId || guideKey(c.name) }, existing))
            .map((c) => (c.guide ? { guide: c.guide } : (c.placeId as string)));
          // Only when popularity or the guide could be checked: never hide places on an outage.
          if (scores.size || guide?.length) hidden = await this.hideUnpicked(destinationId, chosen);
        } catch (err) {
          this.logger.warn(`Could not find places for ${dest.name}: ${(err as Error).message}`);
        }
        await this.destinationModel.updateOne(
          { _id: destinationId },
          picked.length
            ? { $set: { 'autoFill.pending': picked, 'autoFill.hidden': hidden } }
            : { $set: { 'autoFill.finishedAt': new Date(), 'autoFill.hidden': hidden } },
        );
      }
      dest = await this.destinationModel.findById(destinationId).lean().exec();
    }

    if (dest.autoFill?.pending?.length) {
      const existing = await this.quickAdd.existingPlaces(destinationId);
      const worker = async () => {
        while (Date.now() - started < FILL_BUDGET_MS) {
          // Take the next place off the list; another request may be taking them too.
          const before: any = await this.destinationModel
            .findOneAndUpdate(
              { _id: destinationId, 'autoFill.pending.0': { $exists: true } },
              { $pop: { 'autoFill.pending': -1 } },
            )
            .select('autoFill.pending')
            .lean()
            .exec();
          const next: string | { guide: GuideItem } | undefined = before?.autoFill?.pending?.[0];
          if (!next) return;
          const placeId = typeof next === 'string' ? next : next.guide.name;
          const r =
            typeof next === 'string'
              ? await this.quickAdd.addOne(dest, next, existing, undefined, PlacePublishState.PUBLISHED)
              : await this.quickAdd.addFromGuide(dest, next.guide, guideKey(next.guide.name), existing, PlacePublishState.PUBLISHED);
          await this.destinationModel.updateOne({ _id: destinationId }, { $inc: { [`autoFill.${r.status}`]: 1 } });
          if (r.status === 'failed') this.logger.warn(`Auto-fill of ${dest.name}: ${placeId} failed: ${r.reason}`);
        }
      };
      await Promise.all(Array.from({ length: FILL_PARALLEL }, worker));
      await this.destinationModel.updateOne(
        { _id: destinationId, 'autoFill.pending': { $size: 0 }, 'autoFill.finishedAt': null },
        { $set: { 'autoFill.finishedAt': new Date() } },
      );
    }

    const after: any = await this.destinationModel.findById(destinationId).select('autoFill').lean().exec();
    return fillStatus(after?.autoFill);
  }

  /**
   * Hides places that an earlier fill added and that aren't among the popular ones now:
   * they go back to Draft (admin can publish them again). Places the team added or edited,
   * or that a user saved or put in a trip, are never touched. Returns how many were hidden.
   */
  private async hideUnpicked(destinationId: string, chosen: PlaceChoice[]): Promise<number> {
    const auto: any[] = await this.placeModel
      .find({
        destinationId,
        provider: { $in: ['geoapify', 'wikivoyage'] },
        publishState: PlacePublishState.PUBLISHED,
        $and: [
          { $or: [{ createdBy: null }, { createdBy: { $exists: false } }] },
          { $or: [{ updatedBy: null }, { updatedBy: { $exists: false } }] },
        ],
      })
      .select('name location providerPlaceId')
      .lean()
      .exec();
    const keep = chosen.map((c) => ({ ...c, placeId: c.placeId || guideKey(c.name) }));
    const keepIds = new Set(keep.map((c) => c.placeId));
    const drop = auto.filter(
      (p) =>
        !(p.providerPlaceId && keepIds.has(p.providerPlaceId)) &&
        !keep.some((c) => findExisting(c, [p])),
    );
    if (!drop.length) return 0;
    const ids = drop.map((p) => String(p._id));
    const [inTrips, saved] = await Promise.all([
      this.itineraryItemModel.distinct('placeId', { placeId: { $in: ids } }).exec(),
      this.savedItemModel.distinct('itemId', { itemId: { $in: ids } }).exec(),
    ]);
    const used = new Set([...inTrips, ...saved].map(String));
    const hide = ids.filter((id) => !used.has(id));
    if (!hide.length) return 0;
    await this.placeModel.updateMany(
      { _id: { $in: hide }, publishState: PlacePublishState.PUBLISHED },
      { $set: { publishState: PlacePublishState.DRAFT } },
    );
    this.logger.log(`Auto-fill: hid ${hide.length} less known places of destination ${destinationId}`);
    return hide.length;
  }

  /**
   * Places of several kinds for a destination, well-known ones first. A state or region
   * is searched inside its boundary (a circle round its centre misses most of it); a
   * town in a circle, so sights just outside its limits count. A kind that fails is skipped.
   */
  private async findPlaces(dest: any): Promise<NearbySuggestion[]> {
    const boundary = BOUNDARY_TYPES.has(dest.type) && dest.providerPlaceId ? dest.providerPlaceId : null;
    const lists = await Promise.all(
      AUTO_FILL_GROUPS.map((g) =>
        this.lookup.nearby(dest, g, boundary).catch((err) => {
          this.logger.warn(`Finding ${g} for ${dest.name} failed: ${(err as Error).message}`);
          return [] as NearbySuggestion[];
        }),
      ),
    );
    return mergeSuggestions(lists);
  }

  /**
   * The places the destination's Wikivoyage guide lists under See and Do, each tied to
   * the map place it is (from the places found, else by name nearby), or kept as a
   * guide-only place when the map has no such name.
   */
  private async guidePlaces(dest: any, found: NearbySuggestion[], listings: GuideListing[]): Promise<PlaceChoice[]> {
    const near = { name: dest.name, latitude: dest.latitude, longitude: dest.longitude };
    const picks = await Promise.all(
      trustPositions(listings, near).map(async (l): Promise<PlaceChoice | null> => {
        const m = matchListing(l, found);
        if (m) return { placeId: m.placeId, guide: null, name: m.name, latitude: m.latitude, longitude: m.longitude, wikidata: l.wikidata || m.wikidata || null };
        // Streets, viewpoints and neighbourhoods aren't in the tourist categories: look the name up.
        const p = await this.lookup.findPoint(l.name, near, GUIDE_RADIUS_M).catch(() => null);
        const close = p && (l.latitude === null || l.longitude === null || metresApart(p, l) <= 1_000);
        if (p && close) return { placeId: p.placeId, guide: null, name: p.name, latitude: p.latitude, longitude: p.longitude, wikidata: l.wikidata };
        if (l.latitude === null || l.longitude === null) return null;
        return {
          placeId: null,
          guide: { name: l.name, latitude: l.latitude, longitude: l.longitude, section: l.section },
          name: l.name,
          latitude: l.latitude,
          longitude: l.longitude,
          wikidata: l.wikidata,
        };
      }),
    );
    const out: PlaceChoice[] = [];
    for (const c of picks) {
      if (!c) continue;
      // Two listings can be one map place ("Gun Hill" and "Gun Hill Point").
      if (c.placeId && out.some((o) => o.placeId === c.placeId)) continue;
      out.push(c);
    }
    return out;
  }

  /** Admin: mark an auto-added destination as checked. */
  async markReviewed(destinationId: string, adminId: string) {
    const updated = await this.destinationModel
      .findByIdAndUpdate(destinationId, { $set: { reviewedAt: new Date(), reviewedBy: adminId } }, { new: true })
      .exec();
    if (!updated) throw new NotFoundException('Destination not found');
    return updated.toJSON();
  }
}

/** Well-known sights first (the list comes sorted that way); others only to reach a minimum. */
/**
 * The places travellers love: Wikipedia articles in at least POPULAR_MIN_LANGUAGES
 * languages, most first, up to `target`. When fewer than `min` qualify, places with any
 * article fill in, most languages first. Places with no Wikipedia link are never taken.
 * Without popularity data (Wikidata unreachable): the well-known ones in found order, up to 12.
 */
export function choosePopular(
  found: NearbySuggestion[],
  scores: Map<string, number>,
  target = AUTO_FILL_TARGET,
  min = AUTO_FILL_MIN,
): NearbySuggestion[] {
  const known = found.filter((s) => s.wellKnown);
  if (!scores.size) return known.slice(0, 12);
  const score = (s: NearbySuggestion) => (s.wikidata ? scores.get(s.wikidata) ?? 0 : 0);
  const ranked = known
    .map((s, i) => ({ s, n: score(s), i }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i);
  const popular = ranked.filter((x) => x.n >= POPULAR_MIN_LANGUAGES).slice(0, target);
  const extra = popular.length < min ? ranked.filter((x) => x.n < POPULAR_MIN_LANGUAGES).slice(0, min - popular.length) : [];
  return [...popular, ...extra].map((x) => x.s);
}

/**
 * One list from several kinds: each place once (by id, or same name), well-known first,
 * taking the kinds in turn so the list isn't all temples or all parks.
 */
export function mergeSuggestions(lists: NearbySuggestion[][]): NearbySuggestion[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const out: NearbySuggestion[] = [];
  const take = (s: NearbySuggestion) => {
    const name = slugify(s.name);
    if (seenIds.has(s.placeId) || (name && seenNames.has(name))) return;
    seenIds.add(s.placeId);
    if (name) seenNames.add(name);
    out.push(s);
  };
  for (const wellKnown of [true, false]) {
    const queues = lists.map((l) => l.filter((s) => s.wellKnown === wellKnown));
    for (let i = 0; queues.some((q) => i < q.length); i++) {
      for (const q of queues) if (i < q.length) take(q[i]);
    }
  }
  return out;
}

export function fillStatus(f: any): AutoFillStatus {
  return {
    added: f?.added || 0,
    skipped: f?.skipped || 0,
    failed: f?.failed || 0,
    remaining: f?.pending?.length || 0,
    done: isFillDone(f),
  };
}


export function isSameDestination(
  d: { name: string; countryCode?: string; latitude?: number; longitude?: number },
  c: Pick<DestinationCandidate, 'name' | 'countryCode' | 'latitude' | 'longitude' | 'type'>,
) {
  if (slugify(d.name) !== slugify(c.name)) return false;
  if (d.countryCode && d.countryCode !== c.countryCode) return false;
  if (c.type === 'COUNTRY') return true;
  if (typeof d.latitude !== 'number' || typeof d.longitude !== 'number') return false;
  return km(d.latitude, d.longitude, c.latitude, c.longitude) <= SAME_DESTINATION_KM;
}

function km(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function slugify(text: string) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function toChoice(s: NearbySuggestion): PlaceChoice {
  return { placeId: s.placeId, guide: null, name: s.name, latitude: s.latitude, longitude: s.longitude, wikidata: s.wikidata || null };
}

/** providerPlaceId of a place added from the travel guide. */
export function guideKey(name: string) {
  return `wikivoyage:${slugify(name)}`;
}

function metresApart(a: { latitude: number; longitude: number }, b: { latitude: number | null; longitude: number | null }) {
  return metres(a.latitude, a.longitude, b.latitude as number, b.longitude as number);
}
