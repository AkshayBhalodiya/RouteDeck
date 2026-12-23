import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EntityStatus, PUBLIC_PLACE_FILTER } from '../../common/enums';
import { escapeRegex } from '../../common/utils/validation.util';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { DestinationDiscoveryService } from '../destinations/destination-discovery.service';

/** Fewer of our own destinations than this → also offer matches from the map. */
const MAP_MATCHES_BELOW = 3;

@Injectable()
export class SearchService {
  constructor(
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    private readonly discovery: DestinationDiscoveryService,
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
      const placeFilter: Record<string, any> = { ...PUBLIC_PLACE_FILTER };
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

    // Destinations we don't have yet, so users aren't limited to ours.
    let newDestinations: any[] = [];
    if (type !== 'PLACE' && page === 1 && q.length >= 3 && destinations.length < MAP_MATCHES_BELOW) {
      newDestinations = await this.mapMatches(q, destinations.map((d) => String(d.id)));
    }

    return {
      destinations,
      places,
      newDestinations,
    };
  }

  /**
   * Map matches as search rows. One we already have (under another spelling) comes back
   * as a normal destination; the rest carry the placeId to pass to destinations/discover.
   */
  private async mapMatches(q: string, shownIds: string[]) {
    const matches = await this.discovery.suggest(q);
    const seen = new Set(shownIds);
    const out: any[] = [];
    for (const m of matches) {
      const key = m.existingId || m.placeId;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: m.existingId,
        placeId: m.existingId ? null : m.placeId,
        name: m.name,
        region: m.region,
        type: m.type,
        countryCode: m.countryCode,
      });
    }
    return out;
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
        .find({ ...PUBLIC_PLACE_FILTER, name: regex })
        .sort({ rating: -1 })
        .limit(5)
        .exec(),
    ]);

    const extra =
      trimmed.length >= 3 && dests.length < MAP_MATCHES_BELOW
        ? await this.mapMatches(trimmed, dests.map((d) => String(d._id)))
        : [];

    return {
      suggestions: [
        ...dests.map((d) => ({
          id: d._id,
          label: d.name,
          kind: 'DESTINATION',
          countryCode: d.countryCode,
        })),
        // From the map. NEW_DESTINATION: id is the placeId for destinations/discover (with q).
        ...extra.map((m) => ({
          id: m.id || m.placeId,
          label: m.name,
          kind: m.id ? 'DESTINATION' : 'NEW_DESTINATION',
          countryCode: m.countryCode,
          region: m.region || null,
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
