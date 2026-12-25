import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DestinationType, EntityStatus, PlaceStatus, PUBLIC_PLACE_FILTER, TravelPace, TripRole } from '../../common/enums';
import { PlaceLookupService } from '../../integrations/place-lookup/place-lookup.service';
import { estimateDriveMinutes, legsFor, RouteCity, RouteLeg, SAME_BASE_KM, km, suggestRoute } from './state-route';
import { planStateTrip, StatePlanResult } from './state-trip-planner';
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
import { TripCity, TripTravel } from '../../database/schemas/trip.schema';
import { AutoPlanDto, PlanCityDto, PlanPreferencesDto, PlanTripDto, RouteSuggestDto } from './dto/planner.dto';

/** Longest trip the planner fills. */
export const MAX_PLAN_DAYS = 30;
/** Most places considered for one destination. */
const MAX_PLACES = 500;
/** Most places considered for a whole state trip. */
const MAX_STATE_PLACES = 2000;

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
    private readonly lookup: PlaceLookupService,
  ) {}

  /** Creates a trip and fills its itinerary from the traveller's preferences. */
  async planTrip(userId: string, dto: PlanTripDto) {
    const dates = tripDates(dto.startDate, dto.endDate);
    const destination = await this.destinationModel.findById(dto.destinationId).exec();
    if (!destination) throw new NotFoundException('Destination not found');

    const adults = dto.adults ?? dto.travelersCount ?? 1;
    const children = dto.children ?? 0;
    const travel = cleanTravel(dto.travel);
    const plan = await this.plan(userId, destination, dates, { ...dto, adults, children }, travel, dto.budget?.currency, dto.cities);

    const trip = await this.trips.create(userId, {
      name: dto.name?.trim() || `${destination.name} trip`,
      destinationId: dto.destinationId,
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      budget: dto.budget,
      travelersCount: adults + children,
      travel: dto.travel,
    });
    const cities = tripCities(plan);
    if (cities) {
      await this.trips.setCities(trip.id, cities);
      (trip as any).cities = cities;
    }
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
    // Re-planning a state trip keeps its cities, unless new ones are sent (days follow the trip's dates).
    const picked = dto.cities ?? trip.cities?.map((c) => ({ destinationId: c.destinationId, days: c.days }));
    const plan = await this.plan(userId, destination, dates, { ...dto, adults, children: dto.children ?? 0 }, travel, trip.budgetCurrency, picked, !dto.cities);

    const cities = tripCities(plan);
    if (dto.travel !== undefined || cities) {
      if (dto.travel !== undefined) {
        trip.travel = travel;
        trip.markModified('travel');
      }
      if (cities) {
        trip.cities = cities;
        trip.markModified('cities');
      }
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
    cities?: PlanCityDto[],
    /** Saved cities whose days may no longer fit the dates: re-split them instead of failing. */
    lenientDays = false,
  ): Promise<PlanResult | StatePlanResult> {
    if (destination.type === DestinationType.STATE) {
      const statePlan = await this.planState(userId, destination, dates, prefs, travel, budgetCurrency, cities, lenientDays);
      if (statePlan) return statePlan;
    }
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

  // ==================== STATE TRIPS (several cities) ====================

  /** The state's live cities with how many places each has, best known first. */
  private async stateCities(stateId: string): Promise<(RouteCity & { imageUrl: string | null })[]> {
    const docs: any[] = await this.destinationModel
      .find({ parentDestinationId: stateId, status: EntityStatus.ACTIVE })
      .select('name latitude longitude stateRank imageUrl')
      .lean()
      .exec();
    if (!docs.length) return [];
    const ids = docs.map((d) => String(d._id));
    const counts: any[] = await this.placeModel
      .aggregate([{ $match: { destinationId: { $in: ids }, ...PUBLIC_PLACE_FILTER, status: PlaceStatus.ACTIVE } }, { $group: { _id: '$destinationId', n: { $sum: 1 } } }])
      .exec();
    const n = new Map(counts.map((c) => [String(c._id), c.n]));
    return docs.map((d) => ({
      id: String(d._id),
      name: d.name,
      latitude: d.latitude,
      longitude: d.longitude,
      rank: d.stateRank ?? null,
      placesCount: n.get(String(d._id)) || 0,
      imageUrl: d.imageUrl || null,
    }));
  }

  /** The legs of a state trip: the traveller's cities, or picked by themselves. */
  private legs(all: RouteCity[], totalDays: number, picked?: PlanCityDto[], lenientDays = false): RouteLeg[] {
    if (!picked?.length) return suggestRoute(totalDays, all);
    const byId = new Map(all.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const chosen = picked.map((p) => {
      const city = byId.get(p.destinationId);
      if (!city) throw new BadRequestException(`cities: ${p.destinationId} is not a city of this state`);
      if (seen.has(city.id)) throw new BadRequestException(`cities: ${city.name} is in the list twice`);
      seen.add(city.id);
      return { city, days: p.days };
    });
    if (chosen.length > totalDays) throw new BadRequestException(`cities: ${chosen.length} cities need at least ${chosen.length} days`);
    const sum = chosen.reduce((s, c) => s + (c.days || 0), 0);
    const allGiven = chosen.every((c) => c.days);
    if (allGiven && sum !== totalDays) {
      if (!lenientDays) throw new BadRequestException(`cities: the days add up to ${sum}, but the trip has ${totalDays} days`);
      chosen.forEach((c) => (c.days = undefined));
    }
    const unset = chosen.filter((c) => !c.days).length;
    if (!allGiven && sum + unset > totalDays) chosen.forEach((c) => (c.days = undefined));
    const legs = legsFor(totalDays, chosen, all);
    // Cities without days share what is left.
    const fixed = legs.reduce((s, l, i) => s + (chosen[i].days ? l.days : 0), 0);
    const open = legs.filter((_, i) => !chosen[i].days);
    if (open.length) {
      let left = totalDays - fixed;
      open.forEach((l, i) => {
        l.days = i === open.length - 1 ? left : Math.max(1, Math.round(left / (open.length - i)));
        left -= l.days;
      });
    }
    return legs;
  }

  /** Suggested cities and days for a state trip (nothing is saved), with the drives between them. */
  async suggestRoute(dto: RouteSuggestDto) {
    const dates = tripDates(dto.startDate, dto.endDate);
    const state: any = await this.destinationModel.findById(dto.destinationId).select('name type').lean().exec();
    if (!state) throw new NotFoundException('Destination not found');
    if (state.type !== DestinationType.STATE) throw new BadRequestException('Only a state trip has several cities');
    const all = await this.stateCities(dto.destinationId);
    const legs = this.legs(all, dates.length, dto.cities);
    const drives = await Promise.all(legs.map((l, i) => (i ? this.lookup.drive(legs[i - 1], l) : Promise.resolve(null))));
    const info = new Map(all.map((c) => [c.id, c]));
    const chosen = new Set(legs.map((l) => l.cityId));
    const row = (c: RouteCity & { imageUrl: string | null }) => ({ destinationId: c.id, name: c.name, imageUrl: c.imageUrl, placesCount: c.placesCount });
    return {
      days: dates.length,
      cities: legs.map((l, i) => ({
        ...row(info.get(l.cityId)!),
        days: l.days,
        alsoSee: l.nearbyCityIds.map((id) => info.get(id)?.name).filter(Boolean),
        driveFromPrevious: i
          ? drives[i]
            ? { minutes: drives[i]!.minutes, km: drives[i]!.km, estimated: false }
            : { minutes: estimateDriveMinutes(legs[i - 1], l), km: Math.round(km(legs[i - 1].latitude, legs[i - 1].longitude, l.latitude, l.longitude) * 1.4), estimated: true }
          : null,
      })),
      /** Other cities that can be added, best known first. */
      otherCities: all
        .filter((c) => !chosen.has(c.id) && c.placesCount > 0)
        .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.placesCount - a.placesCount)
        .map(row),
    };
  }

  /** Null when the state has no cities with places yet: it is then planned as one destination. */
  private async planState(
    userId: string,
    state: DestinationDocument,
    dates: string[],
    prefs: PlanPreferencesDto & { adults: number; children: number },
    travel: TripTravel | undefined,
    budgetCurrency?: string,
    picked?: PlanCityDto[],
    lenientDays = false,
  ): Promise<StatePlanResult | null> {
    const all = await this.stateCities(String(state._id));
    const legs = this.legs(all, dates.length, picked, lenientDays);
    if (!legs.length) return null;
    const ids = [String(state._id), ...all.map((c) => c.id)];
    const [docs, saved, drives] = await Promise.all([
      this.placeModel
        .find({ ...PUBLIC_PLACE_FILTER, destinationId: { $in: ids }, status: PlaceStatus.ACTIVE })
        .sort({ rating: -1, reviewCount: -1, name: 1 })
        .limit(MAX_STATE_PLACES)
        .exec(),
      this.prefModel.findOne({ userId }).exec(),
      Promise.all(legs.map((l, i) => (i ? this.lookup.drive(legs[i - 1], l) : Promise.resolve(null)))),
    ]);
    const places = docs.map((d) => ({ ...toPlannerPlace(d), destinationId: String((d as any).destinationId) }));
    const placesByCity = new Map<string, any[]>();
    for (const leg of legs) {
      const from = new Set([leg.cityId, ...leg.nearbyCityIds]);
      // The state's own places count for the city they are next to.
      placesByCity.set(
        leg.cityId,
        places.filter((p) => from.has(p.destinationId) || (p.destinationId === String(state._id) && km(p.latitude, p.longitude, leg.latitude, leg.longitude) < SAME_BASE_KM)),
      );
    }
    const interests = prefs.interests ?? [...(saved?.travelStyle ?? []), ...(saved?.preferredActivities ?? [])];
    return planStateTrip({
      dates,
      legs,
      interests,
      pace: prefs.pace ?? saved?.travelPace ?? TravelPace.BALANCED,
      adults: prefs.adults,
      children: prefs.children,
      currency: (state.localCurrency || budgetCurrency || 'USD').toUpperCase(),
      placesByCity,
      allPlaces: places,
      drives,
      travel,
    });
  }

  private async write(tripId: string, plan: PlanResult) {
    const cityOf = dayCities(plan);
    for (const day of plan.days) {
      const saved = await this.dayModel.create({
        tripId,
        dayNumber: day.dayNumber,
        date: day.date,
        title: day.title,
        description: '',
        ...(cityOf.get(day.dayNumber) || {}),
      });
      if (!day.items.length) continue;
      await this.itemModel.insertMany(
        day.items.map((item, i) => ({ ...item, tripId, itineraryDayId: saved._id, notes: '', displayOrder: i + 1 })),
      );
    }
  }
}

/** A state plan's cities, to save on the trip; null for a one-city plan. */
function tripCities(plan: PlanResult | StatePlanResult): TripCity[] | null {
  const cities = (plan as StatePlanResult).cities;
  return cities?.length ? cities.map((c) => ({ destinationId: c.destinationId, name: c.name, days: c.days })) : null;
}

/** Day number → its city, for a state plan. */
function dayCities(plan: PlanResult | StatePlanResult): Map<number, { destinationId: string; cityName: string }> {
  const out = new Map<number, { destinationId: string; cityName: string }>();
  let day = 1;
  for (const c of (plan as StatePlanResult).cities || []) {
    for (let i = 0; i < c.days; i++) out.set(day++, { destinationId: c.destinationId, cityName: c.name });
  }
  return out;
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
