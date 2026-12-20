import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { PlaceStatus, PUBLIC_PLACE_STATUSES } from '../../common/enums';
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
  toPlaceSummary,
} from '../../database/schemas/place-normalize';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  CreatePlaceDto,
  ListPlacesQueryDto,
  NearbyPlacesQueryDto,
  UpdatePlaceDto,
} from './dto/places.dto';

interface ListOptions {
  /** Return the lighter list representation (B2). */
  summary?: boolean;
}

@Injectable()
export class PlacesService {
  constructor(
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itineraryItemModel: Model<ItineraryItemDocument>,
  ) {}

  // ==================== READ ====================

  private buildFilter(query: ListPlacesQueryDto, includeInactive: boolean) {
    const and: Record<string, any>[] = [];

    if (!includeInactive) and.push({ status: { $in: PUBLIC_PLACE_STATUSES } });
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
    const filter = this.buildFilter(query, includeInactive);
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
      const json: Record<string, any> = p.toJSON();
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
    const filter: Record<string, any> = { status: { $in: PUBLIC_PLACE_STATUSES } };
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

  /** Public place detail. INACTIVE places are hidden (404). */
  async getById(id: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!place || place.status === PlaceStatus.INACTIVE) {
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
      set.media = normalizeMedia(set.media);
      set.images = mediaToImages(set.media);
    } else if (set.images) {
      set.images = set.images.map((u: string) => u.trim()).filter(Boolean);
      set.media = imagesToMedia(set.images, existing?.media as any);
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

    if (set.bestTimeToVisit?.months) {
      set.bestTimeToVisit = {
        ...set.bestTimeToVisit,
        months: [...new Set<number>(set.bestTimeToVisit.months)],
      };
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

    if (errors.length) throw fieldErrors(errors);
    return { set, unset };
  }

  async create(dto: CreatePlaceDto) {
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

    const { set } = this.prepareWrite(dto, dest.timezone);
    const created = await this.placeModel.create({
      ...set,
      location: {
        type: 'Point',
        coordinates: [dto.longitude, dto.latitude],
      },
    });
    return created.toJSON();
  }

  async update(id: string, dto: UpdatePlaceDto) {
    const existing = await this.placeModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Place not found');
    }
    const destId = dto.destinationId ?? existing.destinationId;
    const dest = await this.destinationModel.findById(destId).select('timezone').exec();
    if (!dest) throw new NotFoundException('Destination not found');

    const { set, unset } = this.prepareWrite(dto, dest.timezone, existing);

    const lat = dto.latitude ?? existing.latitude;
    const lon = dto.longitude ?? existing.longitude;
    set.location = {
      type: 'Point',
      coordinates: [lon, lat],
    };

    const updated = await this.placeModel
      .findByIdAndUpdate(
        id,
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true },
      )
      .exec();
    return updated!.toJSON();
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
