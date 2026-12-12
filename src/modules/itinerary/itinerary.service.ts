import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { TripRole } from '../../common/enums';
import {
  ItineraryDay,
  ItineraryDayDocument,
} from '../../database/schemas/itinerary-day.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import { TripAccessService } from '../trips/trip-access.service';
import {
  CreateItineraryDayDto,
  CreateItineraryItemDto,
  ReorderItineraryDto,
  UpdateItineraryDayDto,
  UpdateItineraryItemDto,
} from './dto/itinerary.dto';

@Injectable()
export class ItineraryService {
  constructor(
    @InjectModel(ItineraryDay.name)
    private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itemModel: Model<ItineraryItemDocument>,
    private readonly tripAccess: TripAccessService,
  ) {}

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

  async getItinerary(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);

    const [days, items] = await Promise.all([
      this.dayModel.find({ tripId }).sort({ dayNumber: 1 }).exec(),
      this.itemModel.find({ tripId }).sort({ displayOrder: 1 }).exec(),
    ]);

    const itemsByDay = new Map<string, any[]>();
    for (const item of items) {
      const list = itemsByDay.get(item.itineraryDayId) || [];
      list.push(this.formatItem(item));
      itemsByDay.set(item.itineraryDayId, list);
    }

    return {
      tripId,
      days: days.map((d) => ({
        id: d._id,
        dayNumber: d.dayNumber,
        date: d.date,
        title: d.title,
        description: d.description,
        items: itemsByDay.get(d._id) || [],
      })),
    };
  }

  async addDay(userId: string, tripId: string, dto: CreateItineraryDayDto) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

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
      date: dto.date || null,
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
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const day = await this.dayModel
      .findOneAndUpdate({ _id: dayId, tripId }, dto, { new: true })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found');
    }
    return day.toJSON();
  }

  async deleteDay(userId: string, tripId: string, dayId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const day = await this.dayModel
      .findOneAndDelete({ _id: dayId, tripId })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found');
    }
    await this.itemModel.deleteMany({ itineraryDayId: dayId, tripId });
    return null;
  }

  async addItem(userId: string, tripId: string, dto: CreateItineraryItemDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const day = await this.dayModel
      .findOne({ _id: dto.dayId, tripId })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found for this trip');
    }

    let displayOrder = dto.order;
    if (!displayOrder) {
      const count = await this.itemModel.countDocuments({
        itineraryDayId: dto.dayId,
      });
      displayOrder = count + 1;
    }

    const item = await this.itemModel.create({
      tripId,
      itineraryDayId: dto.dayId,
      placeId: dto.placeId || null,
      type: dto.type,
      name: dto.name.trim(),
      description: dto.description || '',
      startTime: dto.startTime || null,
      endTime: dto.endTime || null,
      durationMinutes: dto.durationMinutes ?? null,
      locationName: dto.locationName || null,
      latitude: dto.latitude ?? null,
      longitude: dto.longitude ?? null,
      notes: dto.notes || '',
      estimatedCost: dto.estimatedCost?.amount ?? 0,
      currency: (
        dto.estimatedCost?.currency ||
        trip.budgetCurrency ||
        'USD'
      ).toUpperCase(),
      displayOrder,
      externalBookingRef: dto.externalBookingRef || null,
    });

    return this.formatItem(item);
  }

  async updateItem(
    userId: string,
    tripId: string,
    itemId: string,
    dto: UpdateItineraryItemDto,
  ) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const item = await this.itemModel
      .findOne({ _id: itemId, tripId })
      .exec();
    if (!item) {
      throw new NotFoundException('Itinerary item not found');
    }

    if (dto.dayId && dto.dayId !== item.itineraryDayId) {
      const targetDay = await this.dayModel
        .findOne({ _id: dto.dayId, tripId })
        .exec();
      if (!targetDay) {
        throw new BadRequestException('Target day does not belong to this trip');
      }
      item.itineraryDayId = dto.dayId;
    }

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
    if (dto.order !== undefined) item.displayOrder = dto.order;
    if (dto.externalBookingRef !== undefined)
      item.externalBookingRef = dto.externalBookingRef;
    if (dto.estimatedCost !== undefined) {
      item.estimatedCost = dto.estimatedCost.amount;
      item.currency = dto.estimatedCost.currency.toUpperCase();
    }

    await item.save();
    return this.formatItem(item);
  }

  async deleteItem(userId: string, tripId: string, itemId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const deleted = await this.itemModel
      .findOneAndDelete({ _id: itemId, tripId })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Itinerary item not found');
    }
    return null;
  }

  async reorder(userId: string, tripId: string, dto: ReorderItineraryDto) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const day = await this.dayModel
      .findOne({ _id: dto.dayId, tripId })
      .exec();
    if (!day) {
      throw new NotFoundException('Itinerary day not found for this trip');
    }

    const dayItems = await this.itemModel
      .find({ _id: { $in: dto.itemIds }, tripId, itineraryDayId: dto.dayId })
      .exec();

    if (dayItems.length !== dto.itemIds.length) {
      throw new BadRequestException(
        'All supplied items must belong to the specified trip day',
      );
    }

    const bulkOps = dto.itemIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id, tripId, itineraryDayId: dto.dayId },
        update: { $set: { displayOrder: index + 1 } },
      },
    }));

    if (bulkOps.length > 0) {
      await this.itemModel.bulkWrite(bulkOps);
    }

    return { dayId: dto.dayId, itemIds: dto.itemIds };
  }
}
