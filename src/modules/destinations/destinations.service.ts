import { cleanMonths, seasonErrors, SeasonDto } from '../../common/dto/best-time.dto';
import { escapeRegex, fieldErrors } from '../../common/utils/validation.util';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isFillDone } from './fill-status';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { DestinationType, EntityStatus, PUBLIC_PLACE_FILTER } from '../../common/enums';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import {
  CreateDestinationDto,
  ListDestinationsQueryDto,
  UpdateDestinationDto,
} from './dto/destinations.dto';

@Injectable()
export class DestinationsService {
  constructor(
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name)
    private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Trip.name)
    private readonly tripModel: Model<TripDocument>,
  ) {}

  async list(query: ListDestinationsQueryDto, includeInactive = false) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const filter: Record<string, any> = {};
    if (!includeInactive) {
      filter.status = EntityStatus.ACTIVE;
    }
    if (query.country) {
      filter.countryCode = query.country.toUpperCase();
    }
    if (query.type) {
      filter.type = query.type;
    }
    if (query.parentId) {
      filter.parentDestinationId = query.parentId;
    }
    if (query.q) {
      filter.name = { $regex: query.q, $options: 'i' };
    }

    const [items, total] = await Promise.all([
      this.destinationModel
        .find(filter)
        .sort({ popularityScore: -1, name: 1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.destinationModel.countDocuments(filter),
    ]);

    return {
      data: items.map((d) => includeInactive ? d.toJSON() : toPublicDestination(d.toJSON())),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async featured(limit = 10) {
    const items = await this.destinationModel
      .find({ status: EntityStatus.ACTIVE, featured: true })
      .sort({ popularityScore: -1 })
      .limit(limit)
      .exec();
    return items.map((d) => toPublicDestination(d.toJSON()));
  }

  async popular(limit = 10) {
    const items = await this.destinationModel
      .find({ status: EntityStatus.ACTIVE })
      .sort({ popularityScore: -1 })
      .limit(limit)
      .exec();
    return items.map((d) => toPublicDestination(d.toJSON()));
  }

  /**
   * Public search, best match first: exact name, then names that start with the words typed,
   * then names that contain them, then cities in a state of that name, then description
   * matches. Ties go to the more popular, states before cities, then the state's own order.
   * Each result carries `parent` (its state) so two cities with one name can be told apart.
   */
  async search(q: string, page = 1, limit = 20) {
    const text = (q || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    const active = { status: EntityStatus.ACTIVE };
    let docs: any[];
    let tier: (d: any) => number = () => 0;
    if (!text) {
      docs = await this.destinationModel.find(active).exec();
    } else {
      const rx = { $regex: escapeRegex(text), $options: 'i' };
      const states = await this.destinationModel.find({ ...active, name: rx }).select('_id').lean().exec();
      const stateIds = states.map((x: any) => String(x._id));
      docs = await this.destinationModel
        .find({ ...active, $or: [{ name: rx }, { description: rx }, ...(stateIds.length ? [{ parentDestinationId: { $in: stateIds } }] : [])] })
        .exec();
      const lower = text.toLowerCase();
      const inState = new Set(stateIds);
      tier = (d) => {
        const name = String(d.name || '').toLowerCase();
        if (name === lower) return 0;
        if (name.startsWith(lower)) return 1;
        if (name.split(/[\s,()-]+/).some((w, i, all) => all.slice(i).join(' ').startsWith(lower))) return 2;
        if (name.includes(lower)) return 3;
        if (d.parentDestinationId && inState.has(String(d.parentDestinationId))) return 4;
        return 5;
      };
    }
    const typeOrder = (t?: string) => (t === DestinationType.STATE ? 0 : t === DestinationType.CITY ? 1 : 2);
    const ranked = docs
      .map((d) => ({ d, t: tier(d) }))
      .sort(
        (a, b) =>
          a.t - b.t ||
          (b.d.popularityScore || 0) - (a.d.popularityScore || 0) ||
          typeOrder(a.d.type) - typeOrder(b.d.type) ||
          (a.d.stateRank ?? 1e9) - (b.d.stateRank ?? 1e9) ||
          String(a.d.name).localeCompare(String(b.d.name)),
      )
      .map((x) => x.d);
    const items = ranked.slice((page - 1) * limit, page * limit);

    const parentIds = [...new Set(items.map((d) => d.parentDestinationId).filter(Boolean).map(String))];
    const parents: any[] = parentIds.length
      ? await this.destinationModel.find({ _id: { $in: parentIds }, ...active }).select('name type').lean().exec()
      : [];
    const parentById = new Map(parents.map((x) => [String(x._id), { id: String(x._id), name: x.name, type: x.type }]));

    return {
      data: items.map((d) => {
        const parent = d.parentDestinationId ? parentById.get(String(d.parentDestinationId)) : undefined;
        return { ...toPublicDestination(d.toJSON()), ...(parent ? { parent } : {}) };
      }),
      meta: buildPaginationMeta(page, limit, ranked.length),
    };
  }

  async getById(id: string): Promise<any> {
    const destination = await this.destinationModel.findById(id).exec();
    if (!destination) {
      throw new NotFoundException('Destination not found');
    }

    const relatedPlaces = await this.placeModel
      .find({ destinationId: id, ...PUBLIC_PLACE_FILTER })
      .sort({ rating: -1 })
      .limit(20)
      .exec();

    const d: any = destination.toJSON();
    const [parent, cities] = await Promise.all([
      d.parentDestinationId
        ? this.destinationModel.findOne({ _id: d.parentDestinationId, status: EntityStatus.ACTIVE }).select('name slug type countryCode').lean().exec()
        : null,
      d.type === DestinationType.STATE ? this.cities(id) : null,
    ]);
    return {
      ...toPublicDestination(d),
      /** The state (or region) it is in, for "India › Uttarakhand › Mussoorie". */
      parent: parent ? { id: String((parent as any)._id), name: (parent as any).name, slug: (parent as any).slug, type: (parent as any).type } : null,
      ...(cities ? { cities, citiesStatus: { done: !!d.citiesFill?.finishedAt } } : {}),
      relatedPlaces: relatedPlaces.map((p) => p.toJSON()),
    };
  }

  /** A state's live cities, best known first, with how many places each has. */
  async cities(stateId: string) {
    const docs: any[] = await this.destinationModel
      .find({ parentDestinationId: stateId, status: EntityStatus.ACTIVE })
      .sort({ stateRank: 1, popularityScore: -1, name: 1 })
      .limit(40)
      .lean()
      .exec();
    // Unranked cities (added by the team) after the ranked ones.
    docs.sort((a, b) => (a.stateRank ?? 1e9) - (b.stateRank ?? 1e9));
    const ids = docs.map((x) => String(x._id));
    const counts: any[] = ids.length
      ? await this.placeModel.aggregate([{ $match: { destinationId: { $in: ids }, ...PUBLIC_PLACE_FILTER } }, { $group: { _id: '$destinationId', n: { $sum: 1 } } }]).exec()
      : [];
    const byId = new Map(counts.map((r) => [String(r._id), r.n]));
    return docs.map((x) => {
      const { _id, __v, ...rest } = x;
      void __v;
      return { ...toPublicDestination({ id: String(_id), ...rest }), placesCount: byId.get(String(_id)) || 0 };
    });
  }

  /** Counts an app user opening the destination; admin sorts auto-added ones by it. */
  async countView(id: string) {
    await this.destinationModel.updateOne({ _id: id }, { $inc: { viewCount: 1 }, $set: { lastViewedAt: new Date() } }).exec();
  }

  /** Trips per destination, for the admin list. */
  async tripCounts(ids: string[]): Promise<Record<string, number>> {
    if (!ids.length) return {};
    const rows = await this.tripModel
      .aggregate([{ $match: { destinationId: { $in: ids }, deletedAt: null } }, { $group: { _id: '$destinationId', n: { $sum: 1 } } }])
      .exec();
    return Object.fromEntries(rows.map((r: any) => [String(r._id), r.n]));
  }

  async create(dto: CreateDestinationDto) {
    const existing = await this.destinationModel
      .findOne({ slug: dto.slug.toLowerCase() })
      .exec();
    if (existing) {
      throw new ConflictException('Destination with this slug already exists');
    }

    const created = await this.destinationModel.create({
      ...dto,
      bestTimeToVisit: cleanSeason(dto.bestTimeToVisit),
      slug: dto.slug.toLowerCase(),
      countryCode: dto.countryCode.toUpperCase(),
      localCurrency: dto.localCurrency.toUpperCase(),
    });
    return created.toJSON();
  }

  async update(id: string, dto: UpdateDestinationDto) {
    const update: Record<string, any> = { ...dto };
    if (update.slug) update.slug = update.slug.toLowerCase();
    if (update.countryCode) update.countryCode = update.countryCode.toUpperCase();
    if (update.localCurrency)
      update.localCurrency = update.localCurrency.toUpperCase();
    if ('bestTimeToVisit' in update) update.bestTimeToVisit = cleanSeason(update.bestTimeToVisit);
    if ('imageUrl' in update) {
      // A new image link is the team's own photo: it replaces the Wikipedia photo and its credit.
      update.imageUrl = String(update.imageUrl || '').trim() || null;
      const current: any = await this.destinationModel.findById(id).select('imageUrl images').lean().exec();
      if (current && (current.imageUrl || null) !== update.imageUrl) {
        update.imageCredit = null;
        if (!('images' in update) && current.imageUrl && (current.images || []).includes(current.imageUrl)) {
          update.images = (current.images || []).filter((u: string) => u !== current.imageUrl);
        }
      }
    }

    const updated = await this.destinationModel
      .findByIdAndUpdate(id, update, { new: true })
      .exec();
    if (!updated) {
      throw new NotFoundException('Destination not found');
    }
    return updated.toJSON();
  }

  async remove(id: string) {
    const dest = await this.destinationModel.findById(id).exec();
    if (!dest) {
      throw new NotFoundException('Destination not found');
    }

    // Avoid permanent deletion of content referenced by trips (Section 24)
    const referencedCount = await this.tripModel.countDocuments({
      destinationId: id,
      deletedAt: null,
    });
    if (referencedCount > 0) {
      dest.status = EntityStatus.INACTIVE;
      await dest.save();
      return {
        id: dest._id,
        status: dest.status,
        deactivatedInsteadOfDeleted: true,
      };
    }

    await this.destinationModel.deleteOne({ _id: id });
    return { id, deleted: true };
  }
}

/** Sorted months, empty parts dropped; null when nothing is left. Throws on a best month that is also a month to avoid. */
export function cleanSeason(input: SeasonDto | null | undefined): Record<string, any> | null {
  if (!input) return null;
  const out: Record<string, any> = {};
  for (const k of ['months', 'peakMonths', 'avoidMonths'] as const) {
    const list = cleanMonths(input[k]);
    if (list?.length) out[k] = list;
  }
  for (const k of ['avoidReason', 'note'] as const) {
    const text = input[k]?.trim();
    if (text) out[k] = text;
  }
  const errors = seasonErrors(out, 'bestTimeToVisit');
  if (errors.length) throw fieldErrors(errors);
  return Object.keys(out).length ? out : null;
}

/** What the app may see of a destination: no ids of who added or reviewed it, no work list. */
export function toPublicDestination(d: Record<string, any>) {
  const { addedByUserId, reviewedBy, autoFill, citiesFill, viewCount, lastViewedAt, providerPlaceId, photoCheckedAt, ...rest } = d;
  void citiesFill; void photoCheckedAt;
  void addedByUserId; void reviewedBy; void viewCount; void lastViewedAt; void providerPlaceId;
  return {
    ...rest,
    autoAdded: !!d.autoAdded,
    /** Curated by the team, or an auto-added one the team has checked. */
    verified: !d.autoAdded || !!d.reviewedAt,
    ...(d.autoAdded ? { placesStatus: { added: autoFill?.added || 0, done: isFillDone(autoFill) } } : {}),
  };
}
