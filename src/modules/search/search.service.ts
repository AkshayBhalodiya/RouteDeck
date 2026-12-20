import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EntityStatus, PUBLIC_PLACE_STATUSES } from '../../common/enums';
import { escapeRegex } from '../../common/utils/validation.util';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';

@Injectable()
export class SearchService {
  constructor(
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
  ) {}

  async unifiedSearch(params: {
    q?: string;
    type?: 'ALL' | 'DESTINATION' | 'PLACE';
    country?: string;
    category?: string;
    page?: number;
    limit?: number;
  }) {
    const q = (params.q || '').trim();
    const type = params.type || 'ALL';
    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const regex = q ? { $regex: escapeRegex(q), $options: 'i' } : null;

    let destinations: any[] = [];
    let places: any[] = [];

    if (type === 'ALL' || type === 'DESTINATION') {
      const destFilter: Record<string, any> = { status: EntityStatus.ACTIVE };
      if (regex) {
        destFilter.$or = [{ name: regex }, { description: regex }];
      }
      if (params.country) {
        destFilter.countryCode = params.country.toUpperCase();
      }
      const docs = await this.destinationModel
        .find(destFilter)
        .sort({ popularityScore: -1 })
        .skip(skip)
        .limit(limit)
        .exec();
      destinations = docs.map((d) => ({
        id: d._id,
        name: d.name,
        slug: d.slug,
        type: d.type,
        countryCode: d.countryCode,
        imageUrl: d.imageUrl,
      }));
    }

    if (type === 'ALL' || type === 'PLACE') {
      const placeFilter: Record<string, any> = { status: { $in: PUBLIC_PLACE_STATUSES } };
      if (regex) {
        placeFilter.$or = [{ name: regex }, { description: regex }];
      }
      if (params.category) {
        placeFilter.category = params.category;
      }
      const docs = await this.placeModel
        .find(placeFilter)
        .sort({ rating: -1 })
        .skip(skip)
        .limit(limit)
        .exec();
      places = docs.map((p) => ({
        id: p._id,
        name: p.name,
        category: p.category,
        destinationId: p.destinationId,
        rating: p.rating,
        images: p.images,
      }));
    }

    return {
      destinations,
      places,
    };
  }

  async suggestions(q: string) {
    const trimmed = (q || '').trim();
    if (!trimmed) {
      return { suggestions: [] };
    }
    const regex = { $regex: escapeRegex(trimmed), $options: 'i' };

    const [dests, places] = await Promise.all([
      this.destinationModel
        .find({ status: EntityStatus.ACTIVE, name: regex })
        .sort({ popularityScore: -1 })
        .limit(5)
        .exec(),
      this.placeModel
        .find({ status: { $in: PUBLIC_PLACE_STATUSES }, name: regex })
        .sort({ rating: -1 })
        .limit(5)
        .exec(),
    ]);

    return {
      suggestions: [
        ...dests.map((d) => ({
          id: d._id,
          label: d.name,
          kind: 'DESTINATION',
          countryCode: d.countryCode,
        })),
        ...places.map((p) => ({
          id: p._id,
          label: p.name,
          kind: 'PLACE',
          category: p.category,
        })),
      ],
    };
  }
}
