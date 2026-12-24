import { cleanMonths, seasonErrors } from '../../common/dto/best-time.dto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import {
  isPlacePublic,
  PlacePublishState,
  PlaceStatus,
  PUBLIC_PLACE_FILTER,
} from '../../common/enums';
import { haversineDistanceKm } from '../../common/utils/geo.util';
import {
  escapeRegex,
  FieldError,
  fieldError,
  fieldErrors,
  isValidTimeZone,
} from '../../common/utils/validation.util';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import {
  imagesToMedia,
  mediaToImages,
  normalizeMedia,
  preferOwnPhotos,
  toPlaceSummary,
} from '../../database/schemas/place-normalize';
import {
  Place,
  PlaceDocument,
  toAdminPlace,
} from '../../database/schemas/place.schema';
import { MasterDataKind } from '../../database/schemas/master-data.schema';
import { isStale, placeCompleteness, QUALITY_SECTIONS } from './place-quality';
import { MASTER_FIELD, MasterDataService } from '../master-data/master-data.service';
import {
  CreatePlaceDto,
  ListPlacesQueryDto,
  NearbyPlacesQueryDto,
  UpdatePlaceDto,
} from './dto/places.dto';

interface ListOptions {
  /** Return the lighter list representation (B2). */
  summary?: boolean;
  /** Admin-only extra filter (AND-ed with the query filter). */
  adminFilter?: Record<string, any>;
}

export type PlaceWorkflowAction = 'submit' | 'publish' | 'unpublish' | 'reject';

export interface FieldChange {
  field: string;
  from: any;
  to: any;
}

/** Fields that never count as an edit in the audit trail. */
const AUDIT_IGNORED_FIELDS = new Set(['location', 'updatedAt', 'createdAt', 'updatedBy', '__v']);

const comparable = (v: any) => (v === undefined || v === null || v === '' ? null : JSON.stringify(v));

/** Top-level fields that differ between two plain place objects. */
export function diffPlaceFields(
  before: Record<string, any>,
  after: Record<string, any>,
  fields: Iterable<string>,
): FieldChange[] {
  const out: FieldChange[] = [];
  for (const field of new Set(fields)) {
    if (AUDIT_IGNORED_FIELDS.has(field)) continue;
    if (comparable(before[field]) !== comparable(after[field])) {
      out.push({ field, from: before[field] ?? null, to: after[field] ?? null });
    }
  }
  return out;
}

const WORKFLOW_RULES: Record<PlaceWorkflowAction, { from: PlacePublishState[]; to: PlacePublishState }> = {
  submit: { from: [PlacePublishState.DRAFT], to: PlacePublishState.IN_REVIEW },
  publish: { from: [PlacePublishState.DRAFT, PlacePublishState.IN_REVIEW], to: PlacePublishState.PUBLISHED },
  unpublish: { from: [PlacePublishState.PUBLISHED], to: PlacePublishState.DRAFT },
  reject: { from: [PlacePublishState.IN_REVIEW], to: PlacePublishState.DRAFT },
};

@Injectable()
export class PlacesService {
  constructor(
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itineraryItemModel: Model<ItineraryItemDocument>,
    private readonly masterData: MasterDataService,
  ) {}

  /** Category, tags and facilities must be active master data values (existing ones may stay). */
  private async checkMasterValues(
    set: Record<string, any>,
    existing?: PlaceDocument,
    errors: FieldError[] = [],
  ) {
    const checks: [MasterDataKind, string[], string[]][] = [];
    if (set.category) checks.push([MasterDataKind.CATEGORY, [set.category], existing ? [existing.category] : []]);
    if (set.tags) checks.push([MasterDataKind.TAG, set.tags, existing?.tags || []]);
    if (set.facilities) checks.push([MasterDataKind.FACILITY, set.facilities, existing?.facilities || []]);
    for (const [kind, values, keep] of checks) {
      const msg = await this.masterData.check(kind, values, keep);
      if (msg) errors.push({ field: MASTER_FIELD[kind], message: msg });
    }
    if (errors.length) throw fieldErrors(errors);
  }

  // ==================== READ ====================

  private buildFilter(query: ListPlacesQueryDto, includeInactive: boolean) {
    const and: Record<string, any>[] = [];

    if (!includeInactive) and.push({ ...PUBLIC_PLACE_FILTER });
    if (query.destinationId) and.push({ destinationId: query.destinationId });
    if (query.category) and.push({ category: query.category });
    if (query.q?.trim()) {
      const rx = { $regex: escapeRegex(query.q.trim()), $options: 'i' };
      and.push({ $or: [{ name: rx }, { shortDescription: rx }, { description: rx }] });
    }
    if (query.tags?.length) and.push({ tags: { $in: query.tags } });
    if (query.isFree !== undefined) and.push({ 'entryFee.isFree': query.isFree });
    if (query.openOn) {
      // Open on that weekday: hours known for the day, not closed, at least one period,
      // and the place itself is not (temporarily or permanently) closed.
      and.push({ status: PlaceStatus.ACTIVE });
      and.push({
        'openingHours.weekly': {
          $elemMatch: {
            day: query.openOn,
            closed: { $ne: true },
            'periods.0': { $exists: true },
          },
        },
      });
    }
    if (query.maxDurationMinutes) {
      const n = query.maxDurationMinutes;
      and.push({
        $or: [
          { 'visitDuration.minMinutes': { $lte: n } },
          { 'visitDuration.minMinutes': { $exists: false }, 'visitDuration.maxMinutes': { $lte: n } },
        ],
      });
    }
    return and.length ? { $and: and } : {};
  }

  async list(query: ListPlacesQueryDto, includeInactive = false, opts: ListOptions = {}) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const base = this.buildFilter(query, includeInactive);
    const filter = opts.adminFilter
      ? { $and: [...((base as any).$and || []), opts.adminFilter] }
      : base;
    const hasPoint = query.latitude !== undefined && query.longitude !== undefined;
    const sort = query.sort || 'rating';

    if (sort === 'distance' && !hasPoint) {
      throw fieldErrors([
        { field: 'latitude', message: 'latitude is required when sort=distance' },
        { field: 'longitude', message: 'longitude is required when sort=distance' },
      ]);
    }
    if ((query.latitude === undefined) !== (query.longitude === undefined)) {
      throw fieldError(
        query.latitude === undefined ? 'latitude' : 'longitude',
        'latitude and longitude must be sent together',
      );
    }

    let docs: PlaceDocument[];
    let total: number;
    let distances: (number | undefined)[];

    if (sort === 'distance') {
      const [res] = await this.placeModel.aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [query.longitude!, query.latitude!] },
            distanceField: '__distanceMeters',
            spherical: true,
            query: filter,
          },
        },
        {
          $facet: {
            items: [{ $skip: skip }, { $limit: limit }],
            total: [{ $count: 'n' }],
          },
        },
      ]);
      const raw: any[] = res?.items || [];
      total = res?.total?.[0]?.n || 0;
      distances = raw.map((r) => r.__distanceMeters / 1000);
      docs = raw.map(({ __distanceMeters, ...r }) => this.placeModel.hydrate(r));
    } else {
      const sortSpec: Record<string, 1 | -1> =
        sort === 'popularity'
          ? { reviewCount: -1, rating: -1, name: 1 }
          : { rating: -1, name: 1 };
      [docs, total] = await Promise.all([
        this.placeModel.find(filter).sort(sortSpec).skip(skip).limit(limit).exec(),
        this.placeModel.countDocuments(filter),
      ]);
      distances = docs.map((p) =>
        hasPoint
          ? haversineDistanceKm(query.latitude!, query.longitude!, p.latitude, p.longitude)
          : undefined,
      );
    }

    const data = docs.map((p, i) => {
      const json: Record<string, any> = includeInactive ? toAdminPlace(p) : p.toJSON();
      if (opts.summary) return toPlaceSummary(json, distances[i]);
      if (distances[i] !== undefined) json.distanceKm = Number(distances[i]!.toFixed(2));
      return json;
    });

    return { data, meta: buildPaginationMeta(page, limit, total) };
  }

  async listByDestination(destinationId: string, query: ListPlacesQueryDto) {
    const exists = await this.destinationModel.exists({ _id: destinationId });
    if (!exists) throw new NotFoundException('Destination not found');
    return this.list({ ...query, destinationId }, false, { summary: true });
  }

  async search(query: ListPlacesQueryDto) {
    return this.list(query, false, { summary: true });
  }

  async nearby(query: NearbyPlacesQueryDto) {
    const radiusKm = query.radiusKm || 10;
    const filter: Record<string, any> = { ...PUBLIC_PLACE_FILTER };
    if (query.category) {
      filter.category = query.category;
    }

    let places: PlaceDocument[];
    try {
      places = await this.placeModel
        .find({
          ...filter,
          location: {
            $nearSphere: {
              $geometry: {
                type: 'Point',
                coordinates: [query.longitude, query.latitude],
              },
              $maxDistance: radiusKm * 1000,
            },
          },
        })
        .limit(50)
        .exec();
    } catch {
      const all = await this.placeModel.find(filter).exec();
      places = all.filter(
        (p) =>
          haversineDistanceKm(
            query.latitude,
            query.longitude,
            p.latitude,
            p.longitude,
          ) <= radiusKm,
      );
    }

    return places.map((p) => ({
      ...p.toJSON(),
      distanceKm: Number(
        haversineDistanceKm(
          query.latitude,
          query.longitude,
          p.latitude,
          p.longitude,
        ).toFixed(2),
      ),
    }));
  }

  /** Public place detail. INACTIVE and unpublished places are hidden (404). */
  async getById(id: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!isPlacePublic(place)) {
      throw new NotFoundException('Place not found');
    }
    const json: Record<string, any> = place.toJSON();
    // Times are local to the place: always tell the app which timezone they are in.
    if (json.openingHours && !json.openingHours.timezone) {
      const dest = await this.destinationModel
        .findById(place.destinationId)
        .select('timezone')
        .exec();
      if (dest?.timezone) json.openingHours = { timezone: dest.timezone, ...json.openingHours };
    }
    return json;
  }

  // ==================== WRITE ====================

  /**
   * Normalizes and cross-validates the new structured fields before saving.
   * Returns the $set and $unset parts of the update (`null` in the body clears a field).
   */
  private prepareWrite(
    dto: Partial<CreatePlaceDto>,
    destTimezone: string | undefined,
    existing?: PlaceDocument,
  ) {
    const set: Record<string, any> = {};
    const unset: Record<string, ''> = {};
    const errors: FieldError[] = [];

    // Plain JSON copy: nested DTO class instances must not end up in Mixed fields.
    for (const [key, value] of Object.entries(JSON.parse(JSON.stringify(dto)) as Record<string, any>)) {
      if (value === undefined) continue;
      if (value === null) unset[key] = '';
      else set[key] = value;
    }

    if (set.slug) set.slug = String(set.slug).toLowerCase();

    // media <-> images (legacy) stay in step
    if (set.media) {
      set.media = normalizeMedia(preferOwnPhotos(set.media));
      set.images = mediaToImages(set.media);
    } else if (set.images) {
      set.images = set.images.map((u: string) => u.trim()).filter(Boolean);
      set.media = normalizeMedia(preferOwnPhotos(imagesToMedia(set.images, existing?.media as any)));
      set.images = mediaToImages(set.media);
    } else if ('media' in unset || 'images' in unset) {
      unset.media = '';
      delete unset.images;
      set.images = [];
    }

    if (set.entryFee) {
      const fee = { ...set.entryFee };
      fee.prices = (fee.prices || []).map((p: any) => ({
        label: String(p.label).trim(),
        amount: p.amount,
        currency: String(p.currency).toUpperCase(),
      }));
      const anyPaid = fee.prices.some((p: any) => p.amount > 0);
      if (fee.isFree === undefined && fee.prices.length) fee.isFree = !anyPaid;
      if (fee.isFree === true && anyPaid) {
        errors.push({ field: 'entryFee.isFree', message: 'entryFee.isFree cannot be true when a price is above 0' });
      }
      if (!fee.prices.length) delete fee.prices;
      set.entryFee = fee;
    }

    if (set.visitDuration) {
      const { minMinutes, maxMinutes } = set.visitDuration;
      if (minMinutes === undefined && maxMinutes === undefined) {
        delete set.visitDuration;
        unset.visitDuration = '';
      } else if (minMinutes !== undefined && maxMinutes !== undefined && minMinutes > maxMinutes) {
        errors.push({ field: 'visitDuration.maxMinutes', message: 'visitDuration.maxMinutes must be greater than or equal to minMinutes' });
      }
    }

    if (set.openingHours) {
      const hours = { ...set.openingHours };
      if (hours.timezone && !isValidTimeZone(hours.timezone)) {
        errors.push({ field: 'openingHours.timezone', message: 'openingHours.timezone must be an IANA timezone, e.g. Asia/Kolkata' });
      }
      if (!hours.timezone && destTimezone) hours.timezone = destTimezone;
      const checkDay = (entry: any, path: string) => {
        if (entry.closed && entry.periods?.length) {
          errors.push({ field: `${path}.periods`, message: `${path} cannot have periods when closed is true` });
        }
        (entry.periods || []).forEach((p: any, i: number) => {
          if (p.open === p.close) {
            errors.push({ field: `${path}.periods.${i}.close`, message: `${path}.periods.${i}: close must differ from open` });
          }
        });
      };
      const seenDays = new Set<string>();
      (hours.weekly || []).forEach((w: any, i: number) => {
        if (seenDays.has(w.day)) errors.push({ field: `openingHours.weekly.${i}.day`, message: `openingHours.weekly has ${w.day} more than once` });
        seenDays.add(w.day);
        checkDay(w, `openingHours.weekly.${i}`);
      });
      const seenDates = new Set<string>();
      (hours.specialDays || []).forEach((d: any, i: number) => {
        if (seenDates.has(d.date)) errors.push({ field: `openingHours.specialDays.${i}.date`, message: `openingHours.specialDays has ${d.date} more than once` });
        seenDates.add(d.date);
        checkDay(d, `openingHours.specialDays.${i}`);
      });
      set.openingHours = hours;
    }

    if (set.bestTimeToVisit) {
      const b = { ...set.bestTimeToVisit };
      for (const k of ['months', 'peakMonths', 'avoidMonths']) b[k] = cleanMonths(b[k]);
      if (b.busyDays) b.busyDays = [...new Set(b.busyDays)];
      errors.push(...seasonErrors(b, 'bestTimeToVisit'));
      for (const k of ['busyHours', 'quietHours']) {
        (b[k] || []).forEach((r: { from: string; to: string }, i: number) => {
          if (r.from >= r.to) errors.push({ field: `bestTimeToVisit.${k}.${i}.to`, message: `${k}: ${r.from}-${r.to} must end after it starts` });
        });
        if (b[k]) b[k] = [...b[k]].map((r: any) => ({ from: r.from, to: r.to })).sort((x: any, y: any) => x.from.localeCompare(y.from));
      }
      Object.keys(b).forEach((k) => (b[k] === undefined || (Array.isArray(b[k]) && !b[k].length)) && delete b[k]);
      set.bestTimeToVisit = b;
    }
    for (const key of ['tags', 'facilities']) {
      if (set[key]) set[key] = [...new Set(set[key])];
    }
    for (const key of ['tips', 'rules']) {
      if (set[key]) set[key] = set[key].map((t: string) => t.trim()).filter(Boolean);
    }
    if (set.contactInfo) {
      const c: Record<string, string> = {};
      for (const k of ['phone', 'email', 'website']) {
        if (set.contactInfo[k]?.trim()) c[k] = set.contactInfo[k].trim();
      }
      if (Object.keys(c).length) set.contactInfo = c;
      else {
        delete set.contactInfo;
        unset.contactInfo = '';
      }
    }
    if (set.lastVerifiedAt) set.lastVerifiedAt = new Date(set.lastVerifiedAt);

    return { set, unset, errors };
  }

  async create(
    dto: CreatePlaceDto,
    opts: { actorId?: string; publishState?: PlacePublishState } = {},
  ) {
    const dest = await this.destinationModel.findById(dto.destinationId).exec();
    if (!dest) {
      throw new NotFoundException('Destination not found');
    }

    const existing = await this.placeModel
      .findOne({ slug: dto.slug.toLowerCase() })
      .exec();
    if (existing) {
      throw new ConflictException('Place with this slug already exists');
    }

    const { set, errors } = this.prepareWrite(dto, dest.timezone);
    await this.checkMasterValues(set, undefined, errors);
    const publishState = opts.publishState || PlacePublishState.DRAFT;
    const now = new Date();
    const created = await this.placeModel.create({
      ...set,
      location: {
        type: 'Point',
        coordinates: [dto.longitude, dto.latitude],
      },
      publishState,
      createdBy: opts.actorId,
      updatedBy: opts.actorId,
      ...(publishState === PlacePublishState.PUBLISHED
        ? { publishedAt: now, publishedBy: opts.actorId }
        : {}),
    });
    return toAdminPlace(created);
  }

  async getForAdmin(id: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!place) throw new NotFoundException('Place not found');
    return toAdminPlace(place);
  }

  async update(id: string, dto: UpdatePlaceDto, actorId?: string) {
    return (await this.updateWithChanges(id, dto, actorId)).place;
  }

  /** Updates a place and returns the fields that actually changed (for the audit log). */
  async updateWithChanges(id: string, dto: UpdatePlaceDto, actorId?: string) {
    const existing = await this.placeModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Place not found');
    }
    const destId = dto.destinationId ?? existing.destinationId;
    const dest = await this.destinationModel.findById(destId).select('timezone').exec();
    if (!dest) throw new NotFoundException('Destination not found');

    const { set, unset, errors } = this.prepareWrite(dto, dest.timezone, existing);
    await this.checkMasterValues(set, existing, errors);
    const touched = [...Object.keys(set), ...Object.keys(unset)];

    const lat = dto.latitude ?? existing.latitude;
    const lon = dto.longitude ?? existing.longitude;
    set.location = {
      type: 'Point',
      coordinates: [lon, lat],
    };
    if (actorId) set.updatedBy = actorId;

    const updated = await this.placeModel
      .findByIdAndUpdate(
        id,
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true },
      )
      .exec();
    const changes = diffPlaceFields(
      existing.toObject() as any,
      updated!.toObject() as any,
      touched,
    );
    return { place: toAdminPlace(updated!), changes };
  }

  // ==================== DATA QUALITY (C2) ====================

  /** "Mark as verified": the place's details were checked today. */
  async verify(id: string, actorId: string) {
    const updated = await this.placeModel
      .findByIdAndUpdate(id, { $set: { lastVerifiedAt: new Date(), lastVerifiedBy: actorId } }, { new: true })
      .exec();
    if (!updated) throw new NotFoundException('Place not found');
    return toAdminPlace(updated);
  }

  async bulkVerify(ids: string[], actorId: string) {
    const res = await this.placeModel.updateMany(
      { _id: { $in: ids } },
      { $set: { lastVerifiedAt: new Date(), lastVerifiedBy: actorId } },
    );
    return { matched: ids.length, verified: res.modifiedCount };
  }

  /** Mongo filter used by the admin list, export and quality summary. */
  adminFilter(query: ListPlacesQueryDto, extra?: Record<string, any> | null) {
    const base = this.buildFilter(query, true);
    const and = [...((base as any).$and || []), ...(extra ? [extra] : [])];
    return and.length ? { $and: and } : {};
  }

  /** Every place matching the admin filters (for export), sorted by name. */
  async findForExport(filter: Record<string, any>, max = 20000): Promise<Record<string, any>[]> {
    const total = await this.placeModel.countDocuments(filter);
    if (total > max) {
      throw new ConflictException(`${total} places match. Narrow the filters to export at most ${max} at a time`);
    }
    return (await this.placeModel.find(filter).sort({ name: 1 }).lean().exec()) as Record<string, any>[];
  }

  /** Counts per missing section, stale verification and the average completeness. */
  async qualitySummary(filter: Record<string, any>) {
    const docs = await this.placeModel
      .find(filter)
      .select('shortDescription description address media images openingHours.weekly entryFee visitDuration bestTimeToVisit tags facilities tips rules contactInfo bookingUrl website lastVerifiedAt')
      .lean()
      .exec();
    const counts: Record<string, number> = Object.fromEntries(QUALITY_SECTIONS.map((s) => [s, 0]));
    let unverified = 0;
    let scoreSum = 0;
    let complete = 0;
    const now = Date.now();
    for (const d of docs) {
      const c = placeCompleteness(d as any);
      c.missing.forEach((s) => counts[s]++);
      scoreSum += c.score;
      if (!c.missing.length) complete++;
      if (isStale(d as any, now)) unverified++;
    }
    return {
      total: docs.length,
      sections: QUALITY_SECTIONS.length,
      averageScore: docs.length ? Number((scoreSum / docs.length).toFixed(1)) : 0,
      complete,
      missing: counts,
      unverified,
    };
  }

  // ==================== WORKFLOW (C3) ====================

  /**
   * Moves a place through Draft -> In review -> Published.
   * - submit:    DRAFT -> IN_REVIEW (editors and admins)
   * - publish:   DRAFT | IN_REVIEW -> PUBLISHED (admins)
   * - unpublish: PUBLISHED -> DRAFT (admins)
   * - reject:    IN_REVIEW -> DRAFT, with an optional note for the editor (admins)
   * Role checks are done by the controller.
   */
  async transition(id: string, action: PlaceWorkflowAction, actorId: string, note?: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!place) throw new NotFoundException('Place not found');
    const from = (place.publishState || PlacePublishState.PUBLISHED) as PlacePublishState;
    const rule = WORKFLOW_RULES[action];
    if (!rule.from.includes(from)) {
      throw new ConflictException(
        `Cannot ${action} a place that is ${from.replace('_', ' ').toLowerCase()}`,
      );
    }
    const now = new Date();
    const set: Record<string, any> = { publishState: rule.to, updatedBy: actorId };
    const unset: Record<string, ''> = {};
    if (action === 'submit') {
      set.submittedAt = now;
      set.submittedBy = actorId;
      unset.reviewNote = '';
    } else if (action === 'publish') {
      set.publishedAt = now;
      set.publishedBy = actorId;
      unset.reviewNote = '';
    } else if (action === 'reject') {
      if (note?.trim()) set.reviewNote = note.trim();
      else unset.reviewNote = '';
    }
    const updated = await this.placeModel
      .findByIdAndUpdate(
        id,
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true },
      )
      .exec();
    return { place: toAdminPlace(updated!), from, to: rule.to };
  }

  /** Publishes or unpublishes many places at once. Places already in the target state are left alone. */
  async bulkTransition(ids: string[], action: 'publish' | 'unpublish', actorId: string) {
    const rule = WORKFLOW_RULES[action];
    const fromFilter = rule.from.includes(PlacePublishState.PUBLISHED)
      ? { $or: [{ publishState: { $in: rule.from } }, { publishState: { $exists: false } }, { publishState: null }] }
      : { publishState: { $in: rule.from } };
    const filter = { _id: { $in: ids }, ...fromFilter };
    const changedIds: string[] = (await this.placeModel.find(filter).select('_id').lean().exec()).map(
      (p: any) => p._id,
    );
    if (changedIds.length) {
      const now = new Date();
      const set: Record<string, any> = { publishState: rule.to, updatedBy: actorId };
      if (action === 'publish') Object.assign(set, { publishedAt: now, publishedBy: actorId });
      await this.placeModel.updateMany(
        { _id: { $in: changedIds } },
        { $set: set, ...(action === 'publish' ? { $unset: { reviewNote: '' } } : {}) },
      );
    }
    return { matched: ids.length, changed: changedIds.length, changedIds, publishState: rule.to };
  }

  async remove(id: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!place) {
      throw new NotFoundException('Place not found');
    }

    const referencedCount = await this.itineraryItemModel.countDocuments({
      placeId: id,
    });
    if (referencedCount > 0) {
      place.status = PlaceStatus.INACTIVE;
      await place.save();
      return {
        id: place._id,
        status: place.status,
        deactivatedInsteadOfDeleted: true,
      };
    }

    await this.placeModel.deleteOne({ _id: id });
    return { id, deleted: true };
  }

  /**
   * Bulk delete places matching `ids`, or every place (optionally limited to
   * one destination). Like `remove`, places used in trip itineraries are
   * deactivated instead of deleted. With `dryRun` nothing is changed and the
   * counts that would apply are returned.
   */
  async removeMany(opts: {
    ids?: string[];
    destinationId?: string;
    dryRun?: boolean;
  }) {
    const filter: Record<string, any> = {};
    if (opts.ids) filter._id = { $in: opts.ids };
    if (opts.destinationId) filter.destinationId = opts.destinationId;

    const ids: string[] = (
      await this.placeModel.find(filter).select('_id').lean().exec()
    ).map((p: any) => p._id);

    const referenced: string[] = ids.length
      ? await this.itineraryItemModel.distinct('placeId', {
          placeId: { $in: ids },
        })
      : [];
    const referencedSet = new Set(referenced);
    const toDelete = ids.filter((id) => !referencedSet.has(id));

    const result = {
      matched: ids.length,
      deleted: toDelete.length,
      deactivated: referenced.length,
      dryRun: !!opts.dryRun,
    };
    if (opts.dryRun || ids.length === 0) return result;

    if (referenced.length) {
      await this.placeModel.updateMany(
        { _id: { $in: referenced } },
        { status: PlaceStatus.INACTIVE },
      );
    }
    if (toDelete.length) {
      await this.placeModel.deleteMany({ _id: { $in: toDelete } });
    }
    return result;
  }
}
