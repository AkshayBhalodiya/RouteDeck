import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import {
  InvitationStatus,
  TripRole,
  TripStatus,
} from '../../common/enums';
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
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import {
  CreateTripDto,
  ListTripsQueryDto,
  UpdateTripDto,
  UpdateTripStatusDto,
} from './dto/trips.dto';
import { TripAccessService } from './trip-access.service';
import { cleanTravel } from './trip-travel';
import {
  advanceTripStatuses,
  dateStatus,
  isFullyPlanned,
  plannedDaysByTrip,
  statusAfterDateChange,
  syncTripStatus,
} from './trip-date-status';

@Injectable()
export class TripsService {
  private readonly logger = new Logger(TripsService.name);

  constructor(
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly tripMemberModel: Model<TripMemberDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(ItineraryDay.name)
    private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itemModel: Model<ItineraryItemDocument>,
    private readonly tripAccess: TripAccessService,
  ) {}

  private validateDates(startDate: string, endDate: string) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid trip dates');
    }
    if (end.getTime() < start.getTime()) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
  }

  /** Number of itinerary days with at least one stop, per trip id. */
  private plannedDaysByTrip(tripIds: string[]): Promise<Map<string, number>> {
    return plannedDaysByTrip(this.itemModel, tripIds);
  }

  private async fullyPlanned(trip: TripDocument, startDate: string, endDate: string) {
    const planned = await this.plannedDaysByTrip([trip._id]);
    return isFullyPlanned(planned.get(trip._id) ?? 0, startDate, endDate);
  }

  private formatTrip(trip: TripDocument, plannedDays?: number) {
    return {
      id: trip._id,
      name: trip.name,
      destinationId: trip.destinationId,
      startDate: trip.startDate,
      endDate: trip.endDate,
      status: trip.status,
      budget: {
        amount: trip.budgetAmount,
        currency: trip.budgetCurrency,
      },
      travelersCount: trip.travelersCount,
      travel: trip.travel ?? null,
      cities: trip.cities?.length ? trip.cities : null,
      // Itinerary days that have at least one stop; only list and get fill it.
      plannedDays: plannedDays ?? null,
      description: trip.description,
      ownerId: trip.ownerId,
      createdAt: trip.createdAt,
      updatedAt: trip.updatedAt,
    };
  }

  async create(userId: string, dto: CreateTripDto) {
    this.validateDates(dto.startDate, dto.endDate);
    const dest = await this.destinationModel.findById(dto.destinationId).exec();
    if (!dest) {
      throw new NotFoundException('Destination not found');
    }

    const trip = await this.tripModel.create({
      ownerId: userId,
      destinationId: dto.destinationId,
      name: dto.name.trim(),
      description: dto.description || '',
      startDate: dto.startDate,
      endDate: dto.endDate,
      budgetAmount: dto.budget?.amount ?? 0,
      budgetCurrency: (dto.budget?.currency || dest.localCurrency || 'INR').toUpperCase(),
      travelersCount: dto.travelersCount || 1,
      status: dateStatus(TripStatus.PLANNING, dto.startDate, dto.endDate),
      travel: cleanTravel(dto.travel),
    });

    await this.tripMemberModel.create({
      tripId: trip._id,
      userId,
      role: TripRole.OWNER,
      invitationStatus: InvitationStatus.ACCEPTED,
      canInvite: true,
    });

    return this.formatTrip(trip);
  }

  /** Saves a state trip's cities (the planner sets them). */
  async setCities(tripId: string, cities: { destinationId: string; name: string; days: number }[]) {
    await this.tripModel.updateOne({ _id: tripId }, { $set: { cities } }).exec();
  }

  async list(userId: string, query: ListTripsQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const memberships = await this.tripMemberModel
      .find({ userId, invitationStatus: InvitationStatus.ACCEPTED })
      .exec();
    const tripIds = memberships.map((m) => m.tripId);
    await advanceTripStatuses(this.tripModel, { _id: { $in: tripIds } });

    const filter: Record<string, any> = {
      _id: { $in: tripIds },
      deletedAt: null,
    };
    if (query.status) {
      filter.status = query.status;
    }

    const [trips, total] = await Promise.all([
      this.tripModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.tripModel.countDocuments(filter),
    ]);

    const planned = await this.plannedDaysByTrip(trips.map((t) => t._id));
    return {
      data: trips.map((t) => this.formatTrip(t, planned.get(t._id) ?? 0)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getById(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId);
    const planned = await this.plannedDaysByTrip([trip._id]);
    const plannedDays = planned.get(trip._id) ?? 0;
    await syncTripStatus(trip, {
      fullyPlanned: isFullyPlanned(plannedDays, trip.startDate, trip.endDate),
    });
    return this.formatTrip(trip, plannedDays);
  }

  async update(userId: string, tripId: string, dto: UpdateTripDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const newStart = dto.startDate ?? trip.startDate;
    const newEnd = dto.endDate ?? trip.endDate;
    this.validateDates(newStart, newEnd);

    if (dto.name !== undefined) trip.name = dto.name.trim();
    if (dto.description !== undefined) trip.description = dto.description;
    if (dto.travelersCount !== undefined)
      trip.travelersCount = dto.travelersCount;
    if (dto.travel !== undefined) {
      trip.travel = cleanTravel(dto.travel);
      trip.markModified('travel');
    }
    const datesChanged = newStart !== trip.startDate || newEnd !== trip.endDate;
    trip.startDate = newStart;
    trip.endDate = newEnd;
    // New dates can expire a planning trip, bring an expired one back, or move
    // Upcoming / Ongoing / Completed to match the calendar. A fully planned
    // trip on its start day (or later in the trip) becomes Ongoing.
    const opts = { fullyPlanned: await this.fullyPlanned(trip, newStart, newEnd) };
    trip.status = datesChanged
      ? statusAfterDateChange(trip.status, newStart, newEnd, undefined, opts)
      : dateStatus(trip.status, newStart, newEnd, undefined, opts);

    await trip.save();
    return this.formatTrip(trip);
  }

  async updateStatus(
    userId: string,
    tripId: string,
    dto: UpdateTripStatusDto,
  ) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);
    trip.status = dateStatus(dto.status, trip.startDate, trip.endDate, undefined, {
      fullyPlanned:
        dto.status === TripStatus.PLANNING &&
        (await this.fullyPlanned(trip, trip.startDate, trip.endDate)),
    });
    await trip.save();
    return this.formatTrip(trip);
  }

  async archive(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
    ]);
    trip.status = TripStatus.ARCHIVED;
    await trip.save();
    return this.formatTrip(trip);
  }

  async remove(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
    ]);
    trip.deletedAt = new Date();
    await trip.save();
    return null;
  }

  async duplicate(userId: string, tripId: string) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId);

    const duplicated = await this.tripModel.create({
      ownerId: userId,
      destinationId: trip.destinationId,
      name: `${trip.name} (Copy)`,
      description: trip.description,
      startDate: trip.startDate,
      endDate: trip.endDate,
      budgetAmount: trip.budgetAmount,
      budgetCurrency: trip.budgetCurrency,
      travelersCount: trip.travelersCount,
      cities: trip.cities,
      status: TripStatus.DRAFT,
    });

    await this.tripMemberModel.create({
      tripId: duplicated._id,
      userId,
      role: TripRole.OWNER,
      invitationStatus: InvitationStatus.ACCEPTED,
      canInvite: true,
    });

    const days = await this.dayModel
      .find({ tripId: trip._id })
      .sort({ dayNumber: 1 })
      .exec();

    for (const day of days) {
      const newDay = await this.dayModel.create({
        tripId: duplicated._id,
        dayNumber: day.dayNumber,
        date: day.date,
        title: day.title,
        description: day.description,
      });

      const items = await this.itemModel
        .find({ itineraryDayId: day._id })
        .sort({ displayOrder: 1 })
        .exec();

      for (const item of items) {
        await this.itemModel.create({
          tripId: duplicated._id,
          itineraryDayId: newDay._id,
          placeId: item.placeId,
          type: item.type,
          name: item.name,
          description: item.description,
          startTime: item.startTime,
          endTime: item.endTime,
          durationMinutes: item.durationMinutes,
          locationName: item.locationName,
          latitude: item.latitude,
          longitude: item.longitude,
          notes: item.notes,
          estimatedCost: item.estimatedCost,
          currency: item.currency,
          displayOrder: item.displayOrder,
          externalBookingRef: null,
        });
      }
    }

    return this.formatTrip(duplicated);
  }

  /** Hourly sweep; trips are also updated when they are read, for hosts where cron does not run. */
  @Cron(CronExpression.EVERY_HOUR)
  async advanceStatusesByDate() {
    const n = await advanceTripStatuses(this.tripModel);
    if (n) this.logger.log(`Moved ${n} trip(s) to their date-based status`);
  }
}

