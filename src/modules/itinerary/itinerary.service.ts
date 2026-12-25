import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { isPlacePublic, ItineraryItemType, TripRole } from '../../common/enums';
import {
  fieldError,
  minutesToTime,
  timeToMinutes,
} from '../../common/utils/validation.util';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import {
  ItineraryDay,
  ItineraryDayDocument,
} from '../../database/schemas/itinerary-day.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import { TripAccessService } from '../trips/trip-access.service';
import {
  CreateItineraryDayDto,
  CreateItineraryItemDto,
  ReorderItineraryDto,
  UpdateItineraryDayDto,
  UpdateItineraryItemDto,
} from './dto/itinerary.dto';
import { computeDayWarnings, ItineraryWarning } from './itinerary-warnings';

const EDIT_ROLES = [TripRole.OWNER, TripRole.EDITOR];

@Injectable()
export class ItineraryService {
  constructor(
    @InjectModel(ItineraryDay.name)
    private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itemModel: Model<ItineraryItemDocument>,
    @InjectModel(Place.name)
    private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Trip.name)
    private readonly tripModel: Model<TripDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    private readonly tripAccess: TripAccessService,
    private readonly config: ConfigService,
  ) {}

  // ==================== FORMATTING ====================

  private formatItem(item: ItineraryItemDocument) {
    return {
      id: item._id,
      dayId: item.itineraryDayId,
      type: item.type,
      placeId: item.placeId,
      name: item.name,
      description: item.description,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes,
      locationName: item.locationName,
      latitude: item.latitude,
      longitude: item.longitude,
      notes: item.notes,
      estimatedCost: {
        amount: item.estimatedCost,
        currency: item.currency,
      },
      order: item.displayOrder,
      externalBookingRef: item.externalBookingRef,
    };
  }

  private formatDay(day: ItineraryDayDocument, items: ItineraryItemDocument[]) {
    return {
      id: day._id,
      dayNumber: day.dayNumber,
      date: day.date,
      title: day.title,
      description: day.description,
      destinationId: day.destinationId ?? null,
      cityName: day.cityName ?? null,
      items: items.map((i) => this.formatItem(i)),
    };
  }

  // ==================== HELPERS ====================

  private async findDay(tripId: string, dayId: string, field = 'dayId') {
    const day = await this.dayModel.findOne({ _id: dayId, tripId }).exec();
    if (!day) throw fieldError(field, `${field} does not match a day of this trip`);
    return day;
  }

  private async dayItems(dayId: string) {
    return this.itemModel
      .find({ itineraryDayId: dayId })
      .sort({ displayOrder: 1, createdAt: 1 })
      .exec();
  }

  /** Saves displayOrder 1..n for the given ids (and moves them to dayId). */
  private async writeOrder(dayId: string, ids: string[]) {
    if (!ids.length) return;
    await this.itemModel.bulkWrite(
      ids.map((id, i) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: { itineraryDayId: dayId, displayOrder: i + 1 } },
        },
      })),
    );
  }

  /** Inserts itemId into a day at `order` (1-based, clamped; default last) and renumbers. */
  private async placeInDay(dayId: string, itemId: string, order?: number) {
    const ids = (await this.dayItems(dayId)).map((i) => i._id).filter((id) => id !== itemId);
    const index = order ? Math.min(Math.max(order - 1, 0), ids.length) : ids.length;
    ids.splice(index, 0, itemId);
    await this.writeOrder(dayId, ids);
  }

  private async renumberDay(dayId: string) {
    await this.writeOrder(dayId, (await this.dayItems(dayId)).map((i) => i._id));
  }

  private normalizeDate(date?: string | null) {
    return date ? date.slice(0, 10) : date;
  }

  private assertDateInTrip(date: string | null | undefined, trip: TripDocument) {
    if (!date) return;
    if (date < trip.startDate || date > trip.endDate) {
      throw fieldError('date', `date must be between ${trip.startDate} and ${trip.endDate} (the trip dates)`);
    }
  }

  private assertTimes(startTime?: string | null, endTime?: string | null) {
    if (startTime && endTime && timeToMinutes(startTime) >= timeToMinutes(endTime)) {
      throw fieldError('endTime', 'endTime must be later than startTime');
    }
  }

  private async findUsablePlace(placeId: string) {
    const place = await this.placeModel.findById(placeId).exec();
    if (!isPlacePublic(place)) {
      throw fieldError('placeId', 'placeId does not match an available place');
    }
    return place;
  }

  private async placesFor(items: ItineraryItemDocument[]) {
    const ids = [...new Set(items.map((i) => i.placeId).filter(Boolean))] as string[];
    const places = ids.length ? await this.placeModel.find({ _id: { $in: ids } }).exec() : [];
    return new Map(places.map((p) => [p._id, p.toJSON() as any]));
  }

  private async warningsForItem(item: ItineraryItemDocument): Promise<ItineraryWarning[]> {
    const [day, items] = await Promise.all([
      this.dayModel.findById(item.itineraryDayId).exec(),
      this.dayItems(item.itineraryDayId),
    ]);
    const places = await this.placesFor(items);
    return computeDayWarnings(
      day?.date ?? null,
      items.map((i) => this.formatItem(i)),
      places,
      item._id,
    );
  }

  private async itemResponse(itemId: string) {
    const item = await this.itemModel.findById(itemId).exec();
    return { ...this.formatItem(item!), warnings: await this.warningsForItem(item!) };
  }

  // ==================== READ ====================

  private async buildItinerary(tripId: string) {
    const [days, items] = await Promise.all([
      this.dayModel.find({ tripId }).sort({ dayNumber: 1 }).exec(),
      this.itemModel.find({ tripId }).sort({ displayOrder: 1, createdAt: 1 }).exec(),
    ]);
    const places = await this.placesFor(items);

    const itemsByDay = new Map<string, ItineraryItemDocument[]>();
    for (const item of items) {
      const list = itemsByDay.get(item.itineraryDayId) || [];
      list.push(item);
      itemsByDay.set(item.itineraryDayId, list);
    }

    const warnings: ItineraryWarning[] = [];
    const formattedDays = days.map((d) => {
      const dayItems = itemsByDay.get(d._id) || [];
      warnings.push(...computeDayWarnings(d.date, dayItems.map((i) => this.formatItem(i)), places));
      return this.formatDay(d, dayItems);
    });
    return { tripId, days: formattedDays, warnings };
  }

  async getItinerary(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);
    return this.buildItinerary(tripId);
  }

  // ==================== DAYS ====================

  async addDay(userId: string, tripId: string, dto: CreateItineraryDayDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    const date = this.normalizeDate(dto.date);
    this.assertDateInTrip(date, trip);

    const existing = await this.dayModel
      .findOne({ tripId, dayNumber: dto.dayNumber })
      .exec();
    if (existing) {
      throw new ConflictException(
        `Day ${dto.dayNumber} already exists in this trip`,
      );
    }

    const day = await this.dayModel.create({
      tripId,
      dayNumber: dto.dayNumber,
      date: date || null,
      title: dto.title.trim(),
      description: dto.description || '',
    });

    return day.toJSON();
  }

  async updateDay(
    userId: string,
    tripId: string,
    dayId: string,
    dto: UpdateItineraryDayDto,
  ) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    const update: Record<string, any> = { ...dto };
    if (dto.date !== undefined) {
      update.date = this.normalizeDate(dto.date) || null;
      this.assertDateInTrip(update.date, trip);
    }
    if (dto.dayNumber !== undefined) {
      const clash = await this.dayModel
        .findOne({ tripId, dayNumber: dto.dayNumber, _id: { $ne: dayId } })
        .exec();
      if (clash) throw new ConflictException(`Day ${dto.dayNumber} already exists in this trip`);
    }

    const day = await this.dayModel
      .findOneAndUpdate({ _id: dayId, tripId }, update, { new: true })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found');
    }
    return day.toJSON();
  }

  /** Shifts dayNumber of later days down by one so there are no gaps (Day 1, Day 3). */
  private async closeDayGap(tripId: string, removedNumber: number) {
    const later = await this.dayModel
      .find({ tripId, dayNumber: { $gt: removedNumber } })
      .sort({ dayNumber: 1 })
      .exec();
    for (const d of later) {
      await this.dayModel.updateOne({ _id: d._id }, { $set: { dayNumber: d.dayNumber - 1 } });
    }
  }

  async deleteDay(userId: string, tripId: string, dayId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    const day = await this.dayModel
      .findOneAndDelete({ _id: dayId, tripId })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found');
    }
    await this.itemModel.deleteMany({ itineraryDayId: dayId, tripId });
    await this.closeDayGap(tripId, day.dayNumber);

    const days = await this.dayModel.find({ tripId }).sort({ dayNumber: 1 }).select('dayNumber').exec();
    return { deletedDayId: dayId, days: days.map((d) => ({ id: d._id, dayNumber: d.dayNumber })) };
  }

  async duplicateDay(userId: string, tripId: string, dayId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);
    const source = await this.dayModel.findOne({ _id: dayId, tripId }).exec();
    if (!source) throw new NotFoundException('Itinerary day not found');

    // Make room right after the source day (shift later days up, highest first).
    const later = await this.dayModel
      .find({ tripId, dayNumber: { $gt: source.dayNumber } })
      .sort({ dayNumber: -1 })
      .exec();
    for (const d of later) {
      await this.dayModel.updateOne({ _id: d._id }, { $set: { dayNumber: d.dayNumber + 1 } });
    }

    const copy = await this.dayModel.create({
      tripId,
      dayNumber: source.dayNumber + 1,
      date: null,
      title: `${source.title} (copy)`,
      description: source.description,
    });
    const items = await this.dayItems(source._id);
    if (items.length) {
      await this.itemModel.insertMany(
        items.map((i) => {
          const { _id, createdAt, updatedAt, itineraryDayId, ...rest } = i.toObject() as any;
          delete rest.id;
          return { ...rest, itineraryDayId: copy._id };
        }),
      );
    }
    return this.formatDay(copy, await this.dayItems(copy._id));
  }

  // ==================== ITEMS ====================

  async addItem(userId: string, tripId: string, dto: CreateItineraryItemDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);
    await this.findDay(tripId, dto.dayId);

    let name = dto.name?.trim();
    let latitude = dto.latitude;
    let longitude = dto.longitude;
    let locationName = dto.locationName;
    let durationMinutes = dto.durationMinutes;
    let type = dto.type;

    if (dto.placeId) {
      const place = await this.findUsablePlace(dto.placeId);
      name = name || place.name;
      latitude = latitude ?? place.latitude;
      longitude = longitude ?? place.longitude;
      locationName = locationName || place.address || place.name;
      const vd = place.visitDuration as any;
      durationMinutes = durationMinutes ?? vd?.maxMinutes ?? vd?.minMinutes ?? undefined;
      type = type || ItineraryItemType.PLACE;
    }
    if (!name) throw fieldError('name', 'name is required unless placeId is given');

    let endTime = dto.endTime;
    if (dto.startTime && !endTime && durationMinutes) {
      const end = timeToMinutes(dto.startTime) + durationMinutes;
      if (end < 1440) endTime = minutesToTime(end);
    }
    this.assertTimes(dto.startTime, endTime);

    const item = await this.itemModel.create({
      tripId,
      itineraryDayId: dto.dayId,
      placeId: dto.placeId || null,
      type: type || ItineraryItemType.CUSTOM,
      name,
      description: dto.description || '',
      startTime: dto.startTime || null,
      endTime: endTime || null,
      durationMinutes: durationMinutes ?? null,
      locationName: locationName || null,
      latitude: latitude ?? null,
      longitude: longitude ?? null,
      notes: dto.notes || '',
      estimatedCost: dto.estimatedCost?.amount ?? 0,
      currency: (
        dto.estimatedCost?.currency ||
        trip.budgetCurrency ||
        'USD'
      ).toUpperCase(),
      displayOrder: Number.MAX_SAFE_INTEGER,
      externalBookingRef: dto.externalBookingRef || null,
    });
    await this.placeInDay(dto.dayId, item._id, dto.order);

    return this.itemResponse(item._id);
  }

  async updateItem(
    userId: string,
    tripId: string,
    itemId: string,
    dto: UpdateItineraryItemDto,
  ) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    const item = await this.itemModel
      .findOne({ _id: itemId, tripId })
      .exec();
    if (!item) {
      throw new NotFoundException('Itinerary item not found');
    }

    const sourceDayId = item.itineraryDayId;
    const targetDayId = dto.dayId ?? sourceDayId;
    if (targetDayId !== sourceDayId) await this.findDay(tripId, targetDayId);
    if (dto.placeId) await this.findUsablePlace(dto.placeId);

    this.assertTimes(
      dto.startTime !== undefined ? dto.startTime : item.startTime,
      dto.endTime !== undefined ? dto.endTime : item.endTime,
    );

    if (dto.type !== undefined) item.type = dto.type;
    if (dto.placeId !== undefined) item.placeId = dto.placeId;
    if (dto.name !== undefined) item.name = dto.name.trim();
    if (dto.description !== undefined) item.description = dto.description;
    if (dto.startTime !== undefined) item.startTime = dto.startTime;
    if (dto.endTime !== undefined) item.endTime = dto.endTime;
    if (dto.durationMinutes !== undefined)
      item.durationMinutes = dto.durationMinutes;
    if (dto.locationName !== undefined) item.locationName = dto.locationName;
    if (dto.latitude !== undefined) item.latitude = dto.latitude;
    if (dto.longitude !== undefined) item.longitude = dto.longitude;
    if (dto.notes !== undefined) item.notes = dto.notes;
    if (dto.externalBookingRef !== undefined)
      item.externalBookingRef = dto.externalBookingRef;
    if (dto.estimatedCost !== undefined) {
      item.estimatedCost = dto.estimatedCost.amount;
      item.currency = dto.estimatedCost.currency.toUpperCase();
    }
    await item.save();

    // Move to another day and/or position, keeping both days numbered 1..n.
    if (targetDayId !== sourceDayId || dto.order !== undefined) {
      await this.placeInDay(targetDayId, item._id, dto.order ?? undefined);
      if (targetDayId !== sourceDayId) await this.renumberDay(sourceDayId);
    }

    return this.itemResponse(item._id);
  }

  async duplicateItem(userId: string, tripId: string, itemId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);
    const source = await this.itemModel.findOne({ _id: itemId, tripId }).exec();
    if (!source) throw new NotFoundException('Itinerary item not found');

    const { _id, createdAt, updatedAt, ...rest } = source.toObject() as any;
    delete rest.id;
    const copy = await this.itemModel.create({ ...rest, displayOrder: Number.MAX_SAFE_INTEGER });
    await this.placeInDay(source.itineraryDayId, copy._id, source.displayOrder + 1);
    return this.itemResponse(copy._id);
  }

  async deleteItem(userId: string, tripId: string, itemId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    const deleted = await this.itemModel
      .findOneAndDelete({ _id: itemId, tripId })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Itinerary item not found');
    }
    await this.renumberDay(deleted.itineraryDayId);
    return null;
  }

  async reorder(userId: string, tripId: string, dto: ReorderItineraryDto) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);

    if (dto.moves?.length) return this.applyMoves(tripId, dto.moves);

    if (!dto.dayId || !dto.itemIds) {
      throw fieldError('moves', 'Send either { moves: [...] } or { dayId, itemIds }');
    }

    await this.findDay(tripId, dto.dayId);
    const dayItems = await this.itemModel
      .find({ _id: { $in: dto.itemIds }, tripId, itineraryDayId: dto.dayId })
      .exec();
    if (dayItems.length !== dto.itemIds.length) {
      throw fieldError('itemIds', 'All supplied items must belong to the specified trip day');
    }

    // Listed items first in the given order; any others keep their relative order after them.
    const others = (await this.dayItems(dto.dayId))
      .map((i) => i._id)
      .filter((id) => !dto.itemIds!.includes(id));
    await this.writeOrder(dto.dayId, [...dto.itemIds, ...others]);

    return { dayId: dto.dayId, itemIds: dto.itemIds };
  }

  private async applyMoves(tripId: string, moves: { itemId: string; dayId: string; order: number }[]) {
    const itemIds = [...new Set(moves.map((m) => m.itemId))];
    const items = await this.itemModel.find({ _id: { $in: itemIds }, tripId }).exec();
    if (items.length !== itemIds.length) {
      const found = new Set(items.map((i) => i._id));
      const index = moves.findIndex((m) => !found.has(m.itemId));
      throw fieldError(`moves.${index}.itemId`, 'itemId does not match an item of this trip');
    }
    const dayIds = [...new Set([...moves.map((m) => m.dayId), ...items.map((i) => i.itineraryDayId)])];
    const days = await this.dayModel.find({ _id: { $in: dayIds }, tripId }).exec();
    if (days.length !== dayIds.length) {
      const found = new Set(days.map((d) => d._id));
      const index = moves.findIndex((m) => !found.has(m.dayId));
      throw fieldError(`moves.${index}.dayId`, 'dayId does not match a day of this trip');
    }

    // Work on in-memory ordered lists, then write every affected day once.
    const lists = new Map<string, string[]>();
    for (const dayId of dayIds) lists.set(dayId, (await this.dayItems(dayId)).map((i) => i._id));
    for (const move of moves) {
      for (const list of lists.values()) {
        const at = list.indexOf(move.itemId);
        if (at >= 0) list.splice(at, 1);
      }
      const target = lists.get(move.dayId)!;
      target.splice(Math.min(move.order - 1, target.length), 0, move.itemId);
    }
    for (const [dayId, ids] of lists) await this.writeOrder(dayId, ids);

    return this.buildItinerary(tripId);
  }

  // ==================== SHARING ====================

  private shareUrl(token: string) {
    const base = (this.config.get<string>('appUrl') || '').replace(/\/+$/, '');
    return `${base}/api/v1/shared/itineraries/${token}`;
  }

  async getShareLink(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);
    if (!trip.shareToken) {
      trip.shareToken = randomBytes(18).toString('base64url');
      trip.shareTokenCreatedAt = new Date();
      await trip.save();
    }
    return {
      token: trip.shareToken,
      url: this.shareUrl(trip.shareToken),
      createdAt: trip.shareTokenCreatedAt,
    };
  }

  async revokeShareLink(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, EDIT_ROLES);
    await this.tripModel.updateOne(
      { _id: tripId },
      { $unset: { shareToken: '', shareTokenCreatedAt: '' } },
    );
    return { revoked: true };
  }

  /** Public, read-only view: trip basics and itinerary only (no members, notes or expenses). */
  async getSharedItinerary(token: string) {
    const trip = token
      ? await this.tripModel.findOne({ shareToken: token, deletedAt: null }).exec()
      : null;
    if (!trip) throw new NotFoundException('This shared itinerary link is invalid or has been turned off');

    const [destination, itinerary] = await Promise.all([
      this.destinationModel.findById(trip.destinationId).select('name countryCode timezone imageUrl').exec(),
      this.buildItinerary(trip._id),
    ]);
    return {
      trip: {
        name: trip.name,
        description: trip.description,
        startDate: trip.startDate,
        endDate: trip.endDate,
        travelersCount: trip.travelersCount,
        destination: destination
          ? {
              id: destination._id,
              name: destination.name,
              countryCode: destination.countryCode,
              timezone: destination.timezone,
              imageUrl: destination.imageUrl,
            }
          : null,
      },
      days: itinerary.days,
      warnings: itinerary.warnings,
    };
  }
}
