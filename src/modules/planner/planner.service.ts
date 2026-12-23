import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PlaceStatus, PUBLIC_PLACE_FILTER, TravelPace, TripRole } from '../../common/enums';
import { Destination, DestinationDocument } from '../../database/schemas/destination.schema';
import { ItineraryDay, ItineraryDayDocument } from '../../database/schemas/itinerary-day.schema';
import { ItineraryItem, ItineraryItemDocument } from '../../database/schemas/itinerary-item.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { UserPreference, UserPreferenceDocument } from '../../database/schemas/user-preference.schema';
import { ItineraryService } from '../itinerary/itinerary.service';
import { TripAccessService } from '../trips/trip-access.service';
import { TripsService } from '../trips/trips.service';
import { PlannerPlace, PlanResult, planItinerary } from './auto-planner';
import { cleanTravel } from '../trips/trip-travel';
import { TripTravel } from '../../database/schemas/trip.schema';
import { AutoPlanDto, PlanPreferencesDto, PlanTripDto } from './dto/planner.dto';

/** Longest trip the planner fills. */
export const MAX_PLAN_DAYS = 30;
/** Most places considered for one destination. */
const MAX_PLACES = 500;

/** YYYY-MM-DD for each day from start to end (inclusive). */
export function tripDates(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    throw new BadRequestException('endDate must be on or after startDate');
  }
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  if (days > MAX_PLAN_DAYS) {
    throw new BadRequestException(`The planner fills trips of up to ${MAX_PLAN_DAYS} days`);
  }
  return Array.from({ length: days }, (_, i) => new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));
}

@Injectable()
export class PlannerService {
  constructor(
    @InjectModel(Destination.name) private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(UserPreference.name) private readonly prefModel: Model<UserPreferenceDocument>,
    @InjectModel(ItineraryDay.name) private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name) private readonly itemModel: Model<ItineraryItemDocument>,
    private readonly trips: TripsService,
    private readonly tripAccess: TripAccessService,
    private readonly itinerary: ItineraryService,
  ) {}

  /** Creates a trip and fills its itinerary from the traveller's preferences. */
  async planTrip(userId: string, dto: PlanTripDto) {
    const dates = tripDates(dto.startDate, dto.endDate);
    const destination = await this.destinationModel.findById(dto.destinationId).exec();
    if (!destination) throw new NotFoundException('Destination not found');

    const adults = dto.adults ?? dto.travelersCount ?? 1;
    const children = dto.children ?? 0;
    const travel = cleanTravel(dto.travel);
    const plan = await this.plan(userId, destination, dates, { ...dto, adults, children }, travel, dto.budget?.currency);

    const trip = await this.trips.create(userId, {
      name: dto.name?.trim() || `${destination.name} trip`,
      destinationId: dto.destinationId,
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      budget: dto.budget,
      travelersCount: adults + children,
      travel: dto.travel,
    });
    await this.write(trip.id, plan);
    return { trip, itinerary: await this.itinerary.getItinerary(userId, trip.id), plan: plan.summary };
  }

  /** Plans (or re-plans, with replace) the itinerary of an existing trip. */
  async autoPlan(userId: string, tripId: string, dto: AutoPlanDto) {
    const { trip } = await this.tripAccess.assertTripAccess(tripId, userId, [TripRole.OWNER, TripRole.EDITOR]);
    const hasStops = await this.itemModel.exists({ tripId });
    if (hasStops && !dto.replace) {
      throw new ConflictException({
        message: 'This itinerary already has stops. Send replace=true to plan it again; its days and stops will be replaced.',
        code: 'ITINERARY_NOT_EMPTY',
      });
    }
    const dates = tripDates(trip.startDate, trip.endDate);
    const destination = await this.destinationModel.findById(trip.destinationId).exec();
    if (!destination) throw new NotFoundException('Destination not found');

    const adults = dto.adults ?? Math.max(1, (trip.travelersCount || 1) - (dto.children ?? 0));
    // New travel details replace the saved ones; otherwise plan around what the trip has.
    const travel = dto.travel !== undefined ? cleanTravel(dto.travel) : trip.travel;
    const plan = await this.plan(userId, destination, dates, { ...dto, adults, children: dto.children ?? 0 }, travel, trip.budgetCurrency);

    if (dto.travel !== undefined) {
      trip.travel = travel;
      trip.markModified('travel');
      await trip.save();
    }
    await this.itemModel.deleteMany({ tripId }).exec();
    await this.dayModel.deleteMany({ tripId }).exec();
    await this.write(tripId, plan);
    return { tripId, itinerary: await this.itinerary.getItinerary(userId, tripId), plan: plan.summary };
  }

  private async plan(
    userId: string,
    destination: DestinationDocument,
    dates: string[],
    prefs: PlanPreferencesDto & { adults: number; children: number },
    travel: TripTravel | undefined,
    budgetCurrency?: string,
  ): Promise<PlanResult> {
    const [places, saved] = await Promise.all([
      this.placeModel
        .find({ ...PUBLIC_PLACE_FILTER, destinationId: destination._id, status: PlaceStatus.ACTIVE })
        .sort({ rating: -1, reviewCount: -1, name: 1 })
        .limit(MAX_PLACES)
        .exec(),
      this.prefModel.findOne({ userId }).exec(),
    ]);
    const interests = prefs.interests ?? [...(saved?.travelStyle ?? []), ...(saved?.preferredActivities ?? [])];
    return planItinerary({
      dates,
      interests,
      pace: prefs.pace ?? saved?.travelPace ?? TravelPace.BALANCED,
      adults: prefs.adults,
      children: prefs.children,
      currency: (destination.localCurrency || budgetCurrency || 'USD').toUpperCase(),
      base: { latitude: destination.latitude, longitude: destination.longitude },
      places: places.map((p) => toPlannerPlace(p)),
      travel,
    });
  }

  private async write(tripId: string, plan: PlanResult) {
    for (const day of plan.days) {
      const saved = await this.dayModel.create({
        tripId,
        dayNumber: day.dayNumber,
        date: day.date,
        title: day.title,
        description: '',
      });
      if (!day.items.length) continue;
      await this.itemModel.insertMany(
        day.items.map((item, i) => ({ ...item, tripId, itineraryDayId: saved._id, notes: '', displayOrder: i + 1 })),
      );
    }
  }
}

function toPlannerPlace(doc: PlaceDocument): PlannerPlace {
  const p: any = doc.toObject();
  return {
    id: p._id ?? doc._id,
    name: p.name,
    category: p.category,
    tags: p.tags,
    rating: p.rating,
    reviewCount: p.reviewCount,
    latitude: p.latitude,
    longitude: p.longitude,
    address: p.address,
    openingHours: p.openingHours,
    entryFee: p.entryFee,
    visitDuration: p.visitDuration,
    bestTimeToVisit: p.bestTimeToVisit,
  };
}
