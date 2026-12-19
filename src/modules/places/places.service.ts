import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { EntityStatus } from '../../common/enums';
import { haversineDistanceKm } from '../../common/utils/geo.util';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  CreatePlaceDto,
  ListPlacesQueryDto,
  NearbyPlacesQueryDto,
  UpdatePlaceDto,
} from './dto/places.dto';

@Injectable()
export class PlacesService {
  constructor(
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itineraryItemModel: Model<ItineraryItemDocument>,
  ) {}

  async list(query: ListPlacesQueryDto, includeInactive = false) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const filter: Record<string, any> = {};
    if (!includeInactive) {
      filter.status = EntityStatus.ACTIVE;
    }
    if (query.destinationId) {
      filter.destinationId = query.destinationId;
    }
    if (query.category) {
      filter.category = query.category;
    }
    if (query.q) {
      filter.$or = [
        { name: { $regex: query.q, $options: 'i' } },
        { description: { $regex: query.q, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.placeModel
        .find(filter)
        .sort({ rating: -1, name: 1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.placeModel.countDocuments(filter),
    ]);

    return {
      data: items.map((p) => p.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async listByDestination(destinationId: string, query: ListPlacesQueryDto) {
    return this.list({ ...query, destinationId }, false);
  }

  async search(query: ListPlacesQueryDto) {
    return this.list(query, false);
  }

  async nearby(query: NearbyPlacesQueryDto) {
    const radiusKm = query.radiusKm || 10;
    const filter: Record<string, any> = { status: EntityStatus.ACTIVE };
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

  async getById(id: string) {
    const place = await this.placeModel.findById(id).exec();
    if (!place) {
      throw new NotFoundException('Place not found');
    }
    return place.toJSON();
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

    const created = await this.placeModel.create({
      ...dto,
      slug: dto.slug.toLowerCase(),
      localCurrency: (dto.localCurrency || dest.localCurrency).toUpperCase(),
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

    const update: Record<string, any> = { ...dto };
    if (update.slug) update.slug = update.slug.toLowerCase();
    if (update.localCurrency)
      update.localCurrency = update.localCurrency.toUpperCase();

    const lat = dto.latitude ?? existing.latitude;
    const lon = dto.longitude ?? existing.longitude;
    update.location = {
      type: 'Point',
      coordinates: [lon, lat],
    };

    const updated = await this.placeModel
      .findByIdAndUpdate(id, update, { new: true })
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
      place.status = EntityStatus.INACTIVE;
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
        { status: EntityStatus.INACTIVE },
      );
    }
    if (toDelete.length) {
      await this.placeModel.deleteMany({ _id: { $in: toDelete } });
    }
    return result;
  }
}
