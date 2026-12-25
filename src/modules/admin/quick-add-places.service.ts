import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { Model } from 'mongoose';
import { PlaceCategory, PlacePublishState } from '../../common/enums';
import { Destination, DestinationDocument } from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  NearbySuggestion,
  PlaceLookupService,
  SuggestionGroup,
} from '../../integrations/place-lookup/place-lookup.service';
import { guessCategory } from '../destinations/guide-places';
import { CreatePlaceDto } from '../places/dto/places.dto';
import { PlacesService } from '../places/places.service';

/** Most places one "Add selected" request handles; the admin page sends bigger picks in parts. */
export const QUICK_ADD_MAX = 5;
const PARALLEL = 3;
const SAME_PLACE_M = 150;

export type QuickAddResult =
  | { placeId: string; status: 'added'; id: string; name: string; slug: string; filled: string[]; notes: string[] }
  | { placeId: string; status: 'skipped'; name: string; reason: string; existingId?: string }
  | { placeId: string; status: 'failed'; name?: string; reason: string };

/**
 * "Add places" for a destination: suggests places around it and adds the ticked ones
 * as drafts, filled from Geoapify + Wikipedia, with the article's free photo and its
 * credit when there is one. A photo the team adds later replaces the Wikipedia one.
 */
@Injectable()
export class QuickAddPlacesService {
  private readonly logger = new Logger(QuickAddPlacesService.name);

  constructor(
    @InjectModel(Destination.name) private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    private readonly placesService: PlacesService,
    private readonly lookup: PlaceLookupService,
  ) {}

  private async destination(id: string) {
    const dest = await this.destinationModel
      .findById(id)
      .select('name slug type latitude longitude')
      .lean()
      .exec();
    if (!dest) throw new NotFoundException('Destination not found');
    return dest as any;
  }

  existingPlaces(destinationId: string) {
    return this.placeModel
      .find({ destinationId })
      .select('name slug location providerPlaceId')
      .lean()
      .exec() as Promise<any[]>;
  }

  async suggestions(destinationId: string, group: SuggestionGroup) {
    const dest = await this.destination(destinationId);
    const [found, existing] = await Promise.all([
      this.lookup.nearby(dest, group),
      this.existingPlaces(destinationId),
    ]);
    const results = found.map((s) => {
      const match = findExisting(s, existing);
      return { ...s, alreadyAdded: !!match, existingId: match ? String(match._id) : null };
    });
    return {
      destination: { id: String(dest._id), name: dest.name },
      group,
      results,
    };
  }

  async add(destinationId: string, placeIds: string[], actorId: string) {
    const dest = await this.destination(destinationId);
    const ids = [...new Set(placeIds.map((p) => String(p).trim()).filter(Boolean))];
    if (!ids.length) throw new BadRequestException('Pick at least one place');
    if (ids.length > QUICK_ADD_MAX) throw new BadRequestException(`Add at most ${QUICK_ADD_MAX} places per request`);

    const existing = await this.existingPlaces(destinationId);
    const results: QuickAddResult[] = new Array(ids.length);
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const i = next++;
        results[i] = await this.addOne(dest, ids[i], existing, actorId);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, ids.length) }, worker));
    return {
      added: results.filter((r) => r.status === 'added').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      failed: results.filter((r) => r.status === 'failed').length,
      results,
    };
  }

  /**
   * Adds one Geoapify place to the destination, filled from Geoapify + Wikipedia.
   * `existing` is the destination's places so far; the new place is pushed onto it.
   * Drafts unless another publish state is given.
   */
  async addOne(
    dest: any,
    placeId: string,
    existing: any[],
    actorId: string | undefined,
    publishState: PlacePublishState = PlacePublishState.DRAFT,
  ): Promise<QuickAddResult> {
    let details: any;
    try {
      details = await this.lookup.details(placeId);
    } catch (err) {
      return { placeId, status: 'failed', reason: errMessage(err) };
    }
    const f = details.fields || {};
    const name = String(f.name || '').trim();
    if (!name || typeof f.latitude !== 'number' || typeof f.longitude !== 'number') {
      return { placeId, status: 'failed', name: name || undefined, reason: 'The map data has no name or position for this place' };
    }
    const match = findExisting({ placeId: details.source?.providerPlaceId || placeId, name, latitude: f.latitude, longitude: f.longitude }, existing);
    if (match) {
      return { placeId, status: 'skipped', name, reason: `Already added as "${match.name}"`, existingId: String(match._id) };
    }

    const body: Record<string, any> = {
      destinationId: String(dest._id),
      name: name.slice(0, 200),
      slug: await this.freeSlug(name, dest.slug),
      category: f.category || PlaceCategory.TOURIST_ATTRACTION,
      description: f.description,
      shortDescription: f.shortDescription,
      address: f.address,
      latitude: f.latitude,
      longitude: f.longitude,
      openingHours: f.openingHours,
      facilities: f.facilities?.length ? f.facilities : undefined,
      media: f.media?.length ? f.media.map((m: any, i: number) => ({ ...m, isCover: i === 0, order: i + 1 })) : undefined,
      contactInfo:
        f.phone || f.email || f.website
          ? { phone: f.phone || undefined, email: f.email || undefined, website: f.website || undefined }
          : undefined,
      provider: details.source?.provider,
      providerPlaceId: details.source?.providerPlaceId || placeId,
    };
    Object.keys(body).forEach((k) => body[k] === undefined && delete body[k]);
    // Notes about a missing or skipped photo are noise here: the place simply has no photo yet.
    const notes: string[] = [...(details.notes || [])].filter((n: string) => !/photo/i.test(n));

    // Same checks as the editor's save. A field the checks refuse is dropped, not the place.
    const dropped = await dropInvalid(body);
    if (dropped.includes('name') || dropped.includes('latitude') || dropped.includes('longitude')) {
      return { placeId, status: 'failed', name, reason: 'The map data for this place did not pass the checks' };
    }
    if (dropped.length) notes.push(`Left out because it did not pass the checks: ${dropped.join(', ')}.`);

    try {
      const created = await this.createWithFallback(body, actorId, notes, publishState);
      existing.push({ _id: created.id, name: created.name, providerPlaceId: body.providerPlaceId, location: { coordinates: [body.longitude, body.latitude] } });
      const filled = FILLED_LABELS.filter(([k]) => body[k] !== undefined).map(([, label]) => label);
      return { placeId, status: 'added', id: created.id, name: created.name, slug: created.slug, filled, notes };
    } catch (err) {
      this.logger.warn(`Quick add of ${placeId} failed: ${errMessage(err)}`);
      return { placeId, status: 'failed', name, reason: errMessage(err) };
    }
  }

  /**
   * Adds a place that the destination's travel guide (Wikivoyage) lists and the map
   * doesn't have: the guide's name and position, a category from the name, and a
   * Wikipedia description and photo when an article is found nearby.
   */
  async addFromGuide(
    dest: any,
    g: { name: string; latitude: number; longitude: number; section: 'see' | 'do' },
    key: string,
    existing: any[],
    publishState: PlacePublishState = PlacePublishState.DRAFT,
  ): Promise<QuickAddResult> {
    const match = findExisting({ placeId: key, name: g.name, latitude: g.latitude, longitude: g.longitude }, existing);
    if (match) return { placeId: key, status: 'skipped', name: g.name, reason: `Already added as "${match.name}"`, existingId: String(match._id) };
    const wiki = await this.lookup.wikipediaNear(g.name, g.latitude, g.longitude);
    const body: Record<string, any> = {
      destinationId: String(dest._id),
      name: g.name.slice(0, 200),
      slug: await this.freeSlug(g.name, dest.slug),
      category: guessCategory(g.name, g.section),
      description: wiki?.description || undefined,
      shortDescription: wiki?.shortDescription || undefined,
      latitude: g.latitude,
      longitude: g.longitude,
      media: wiki?.photo ? [{ ...wiki.photo, isCover: true, order: 1 }] : undefined,
      provider: 'wikivoyage',
      providerPlaceId: key,
    };
    Object.keys(body).forEach((k) => body[k] === undefined && delete body[k]);
    const notes: string[] = ['Found in the Wikivoyage travel guide; the map has no details for it, so check the position.'];
    const dropped = await dropInvalid(body);
    if (dropped.includes('name') || dropped.includes('latitude') || dropped.includes('longitude')) {
      return { placeId: key, status: 'failed', name: g.name, reason: 'The guide data for this place did not pass the checks' };
    }
    try {
      const created = await this.createWithFallback(body, undefined, notes, publishState);
      existing.push({ _id: created.id, name: created.name, providerPlaceId: key, location: { coordinates: [g.longitude, g.latitude] } });
      return { placeId: key, status: 'added', id: created.id, name: created.name, slug: created.slug, filled: [], notes };
    } catch (err) {
      this.logger.warn(`Guide add of ${g.name} failed: ${errMessage(err)}`);
      return { placeId: key, status: 'failed', name: g.name, reason: errMessage(err) };
    }
  }

  /** A category or facility switched off in master data should not stop the place from being added. */
  private async createWithFallback(
    body: Record<string, any>,
    actorId: string | undefined,
    notes: string[],
    publishState: PlacePublishState,
  ) {
    try {
      return await this.placesService.create(body as CreatePlaceDto, { actorId, publishState });
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      const retry: Record<string, any> = { ...body, category: PlaceCategory.TOURIST_ATTRACTION };
      delete retry.facilities;
      const created = await this.placesService.create(retry as CreatePlaceDto, { actorId, publishState });
      notes.push('The suggested category or facilities are not in use, so it was saved as a Tourist attraction without facilities.');
      return created;
    }
  }

  private async freeSlug(name: string, destSlug: string) {
    const base = slugify(name).slice(0, 80) || 'place';
    const tries = [base, `${base}-${destSlug}`];
    for (let i = 2; i < 50; i++) tries.push(`${base}-${destSlug}-${i}`);
    for (const slug of tries) {
      if (!(await this.placeModel.exists({ slug }))) return slug;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
}

const FILLED_LABELS: [string, string][] = [
  ['address', 'address'],
  ['media', 'photo'],
  ['shortDescription', 'short description'],
  ['description', 'description'],
  ['openingHours', 'hours'],
  ['contactInfo', 'contact'],
  ['facilities', 'facilities'],
];

/** Validates like the API does and removes the top-level fields that fail. Returns their names. */
async function dropInvalid(body: Record<string, any>): Promise<string[]> {
  const dropped: string[] = [];
  for (let round = 0; round < 3; round++) {
    const errors: ValidationError[] = await validate(plainToInstance(CreatePlaceDto, body), {
      whitelist: true,
      forbidUnknownValues: false,
    });
    if (!errors.length) break;
    for (const e of errors) {
      if (e.property in body) {
        delete body[e.property];
        dropped.push(e.property);
      }
    }
  }
  return dropped;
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

const nameKey = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(the|of|and|shri|sri)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');

function metres(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

/** An existing place of the destination that is the same as the suggestion, if any. */
export function findExisting(
  s: Pick<NearbySuggestion, 'placeId' | 'name' | 'latitude' | 'longitude'>,
  existing: any[],
) {
  const key = nameKey(s.name);
  return (
    existing.find((p) => p.providerPlaceId && p.providerPlaceId === s.placeId) ||
    existing.find((p) => {
      const pk = nameKey(p.name);
      if (!pk || !key) return false;
      if (pk === key) return true;
      const [lon, lat] = p.location?.coordinates || [];
      const near = typeof lat === 'number' && metres(lat, lon, s.latitude, s.longitude) <= SAME_PLACE_M;
      return near && (pk.includes(key) || key.includes(pk));
    }) ||
    null
  );
}

function errMessage(err: unknown) {
  if (err instanceof HttpException) {
    const r: any = err.getResponse();
    const m = typeof r === 'string' ? r : r?.message;
    if (Array.isArray(m)) return m.join('; ');
    if (Array.isArray(r?.details)) return r.details.map((e: any) => `${e.field}: ${e.message}`).join('; ');
    return String(m || err.message);
  }
  return (err as Error)?.message || 'Unknown error';
}
