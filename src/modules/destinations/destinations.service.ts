import { cleanMonths, seasonErrors, SeasonDto } from '../../common/dto/best-time.dto';
import { fieldErrors } from '../../common/utils/validation.util';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { EntityStatus, PUBLIC_PLACE_FILTER } from '../../common/enums';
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
      data: items.map((d) => d.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async featured(limit = 10) {
    const items = await this.destinationModel
      .find({ status: EntityStatus.ACTIVE, featured: true })
      .sort({ popularityScore: -1 })
      .limit(limit)
      .exec();
    return items.map((d) => d.toJSON());
  }

  async popular(limit = 10) {
    const items = await this.destinationModel
      .find({ status: EntityStatus.ACTIVE })
      .sort({ popularityScore: -1 })
      .limit(limit)
      .exec();
    return items.map((d) => d.toJSON());
  }

  async search(q: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const filter: Record<string, any> = { status: EntityStatus.ACTIVE };
    if (q) {
      filter.$or = [
        { name: { $regex: q, $options: 'i' } },
        { description: { $regex: q, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.destinationModel
        .find(filter)
        .sort({ popularityScore: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.destinationModel.countDocuments(filter),
    ]);

    return {
      data: items.map((d) => d.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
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

    return {
      ...destination.toJSON(),
      relatedPlaces: relatedPlaces.map((p) => p.toJSON()),
    };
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
