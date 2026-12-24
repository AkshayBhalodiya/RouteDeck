import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Destination, DestinationDocument } from '../../database/schemas/destination.schema';
import { mediaToImages, normalizeMedia, PlaceMedia } from '../../database/schemas/place-normalize';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { PlaceLookupService, WikiPhoto } from '../../integrations/place-lookup/place-lookup.service';

/** Time one "Find free photos" request may take (Vercel functions stop at 10 s). */
const BUDGET_MS = 7000;
/** Wikimedia asks for no more than a few requests at a time. */
const PARALLEL = 2;
const COMMONS_LINK = /^https:\/\/upload\.wikimedia\.org\//;

export interface FreePhotosResult {
  destinationsAdded: number;
  placesAdded: number;
  creditsAdded: number;
  notFound: number;
  /** Destinations and places still to look at; call again while it is above 0. */
  remaining: number;
  done: boolean;
}

/** Credit stored on a destination for its Wikipedia photo. */
export function destinationCredit(photo: WikiPhoto) {
  return {
    text: photo.credit,
    source: 'wikipedia',
    ...(photo.sourceUrl ? { sourceUrl: photo.sourceUrl } : {}),
    ...(photo.licenseUrl ? { licenseUrl: photo.licenseUrl } : {}),
  };
}

/**
 * Free photos from Wikipedia / Wikimedia Commons for destinations and places that have
 * none, each with its author and licence. Also adds the missing credit to photos that
 * are already Commons links (for example from an import file).
 *
 * Each destination and place is looked at once (photoCheckedAt); a photo the team adds
 * later replaces the Wikipedia one (see preferOwnPhotos). Costs nothing: Wikipedia only.
 */
@Injectable()
export class FreePhotosService {
  private readonly logger = new Logger(FreePhotosService.name);

  constructor(
    @InjectModel(Destination.name) private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    private readonly lookup: PlaceLookupService,
  ) {}

  private destinationFilter(destinationId?: string | null) {
    return {
      ...(destinationId ? { _id: destinationId } : {}),
      photoCheckedAt: null,
      $or: [{ imageUrl: null }, { imageUrl: '' }],
    };
  }

  private placeFilter(destinationId?: string | null) {
    return {
      ...(destinationId ? { destinationId } : {}),
      photoCheckedAt: null,
      $or: [
        { 'media.0': { $exists: false }, 'images.0': { $exists: false } },
        { media: { $elemMatch: { url: COMMONS_LINK, $or: [{ credit: { $exists: false } }, { credit: null }, { credit: '' }] } } },
      ],
    };
  }

  async remaining(destinationId?: string | null) {
    const [d, p] = await Promise.all([
      this.destinationModel.countDocuments(this.destinationFilter(destinationId)).exec(),
      this.placeModel.countDocuments(this.placeFilter(destinationId)).exec(),
    ]);
    return d + p;
  }

  /**
   * Looks at destinations and places without photos for about 7 seconds. With a
   * destinationId, only that destination and its places. Call again until done.
   */
  async fill(destinationId?: string | null): Promise<FreePhotosResult> {
    if (destinationId && !(await this.destinationModel.exists({ _id: destinationId }))) {
      throw new NotFoundException('Destination not found');
    }
    const started = Date.now();
    const out = { destinationsAdded: 0, placesAdded: 0, creditsAdded: 0, notFound: 0 };
    const inTime = () => Date.now() - started < BUDGET_MS;

    const worker = async () => {
      while (inTime()) {
        // Claim one destination, then one place, so two requests never do the same one.
        const dest: any = await this.destinationModel
          .findOneAndUpdate(this.destinationFilter(destinationId), { $set: { photoCheckedAt: new Date() } })
          .select('name latitude longitude imageUrl images')
          .lean()
          .exec();
        if (dest) {
          (await this.destinationPhoto(dest)) ? out.destinationsAdded++ : out.notFound++;
          continue;
        }
        const place: any = await this.placeModel
          .findOneAndUpdate(this.placeFilter(destinationId), { $set: { photoCheckedAt: new Date() } })
          .select('name latitude longitude media images')
          .lean()
          .exec();
        if (!place) return;
        const r = await this.placePhoto(place);
        if (r === 'photo') out.placesAdded++;
        else if (r === 'credit') out.creditsAdded++;
        else out.notFound++;
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    const remaining = await this.remaining(destinationId);
    return { ...out, remaining, done: remaining === 0 };
  }

  /** Adds a Wikipedia photo to a destination that has none. True when one was added. */
  async destinationPhoto(dest: { _id: any; name: string; latitude?: number; longitude?: number; images?: string[] }) {
    const photo = await this.lookup.findPhoto({ name: dest.name, latitude: dest.latitude, longitude: dest.longitude, byName: true });
    if (!photo) return false;
    const res = await this.destinationModel.updateOne(
      { _id: dest._id, $or: [{ imageUrl: null }, { imageUrl: '' }] },
      {
        $set: {
          imageUrl: photo.url,
          images: [photo.url, ...(dest.images || []).filter((u) => u !== photo.url)],
          imageCredit: destinationCredit(photo),
          photoCheckedAt: new Date(),
        },
      },
    );
    return res.modifiedCount > 0;
  }

  /** A photo for a place without any, or credits for its Commons photos without one. */
  private async placePhoto(place: any): Promise<'photo' | 'credit' | null> {
    const media: PlaceMedia[] = normalizeMedia(place.media || []);
    if (!media.length && !(place.images || []).length) {
      const photo = await this.lookup.findPhoto({ name: place.name, latitude: place.latitude, longitude: place.longitude });
      if (!photo) return null;
      const list = normalizeMedia([{ ...photo, isCover: true, order: 1 }]);
      // Only if nobody added a photo in the meantime.
      const res = await this.placeModel.updateOne(
        { _id: place._id, 'media.0': { $exists: false }, 'images.0': { $exists: false } },
        { $set: { media: list, images: mediaToImages(list) } },
      );
      return res.modifiedCount > 0 ? 'photo' : null;
    }

    let changed = false;
    for (const m of media) {
      if (!COMMONS_LINK.test(m.url) || (m.credit || '').trim()) continue;
      const credit = await this.lookup.commonsCredit(m.url);
      if (!credit) continue;
      // Credit only: the team picked these photos, so they stay "own" photos (no source).
      m.credit = credit.credit;
      if (credit.sourceUrl) m.sourceUrl = credit.sourceUrl;
      if (credit.licenseUrl) m.licenseUrl = credit.licenseUrl;
      changed = true;
    }
    if (!changed) return null;
    await this.placeModel.updateOne({ _id: place._id }, { $set: { media, images: mediaToImages(media) } });
    return 'credit';
  }
}
