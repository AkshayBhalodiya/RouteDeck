import { TripTravel } from '../../database/schemas/trip.schema';
import { TravelTicketDto, TripTravelDto } from './dto/trips.dto';

/** Plain object with only the fields that are set; undefined when nothing is. */
export function cleanTravel(travel?: TripTravelDto | null): TripTravel | undefined {
  if (!travel) return undefined;
  const ticket = (t?: TravelTicketDto) =>
    t ? { mode: t.mode, time: t.time, ...(t.reference?.trim() ? { reference: t.reference.trim() } : {}) } : undefined;
  const out: TripTravel = {};
  if (travel.startTime) out.startTime = travel.startTime;
  const arrival = ticket(travel.arrival);
  const departure = ticket(travel.departure);
  if (arrival) out.arrival = arrival;
  if (departure) out.departure = departure;
  return Object.keys(out).length ? out : undefined;
}
