import { ItineraryItemType, TravelPace } from '../../common/enums';
import { PlannerPlace } from './auto-planner';
import { planStateTrip } from './state-trip-planner';
import { RouteLeg } from './state-route';

const place = (id: string, name: string, latitude: number, longitude: number, extra: Partial<PlannerPlace> = {}): PlannerPlace => ({
  id,
  name,
  category: 'TOURIST_ATTRACTION',
  latitude,
  longitude,
  rating: 4.5,
  visitDuration: { minMinutes: 60, maxMinutes: 90 },
  ...extra,
});

const leg = (cityId: string, name: string, latitude: number, longitude: number, days: number): RouteLeg => ({ cityId, name, latitude, longitude, days, nearbyCityIds: [] });

describe('planStateTrip (Uttarakhand, 5 days)', () => {
  const legs = [leg('mus', 'Mussoorie', 30.4598, 78.0644, 2), leg('kan', 'Kanatal', 30.4108, 78.3489, 1), leg('ris', 'Rishikesh', 30.0869, 78.2676, 2)];
  const mussoorie = [
    place('mall', 'Mall Road', 30.4565, 78.0786),
    place('landour', 'Landour', 30.4627, 78.0985),
    place('kempty', 'Kempty Falls', 30.4865, 78.0362),
    place('everest', 'George Everest House', 30.4533, 78.0233),
    place('dalai', 'Dalai Hills', 30.4643, 78.0598),
  ];
  const surkanda = place('surkanda', 'Surkanda Devi', 30.4115, 78.2885, { tags: ['LANDMARK'] });
  const kanatal = [place('kodia', 'Kodia Forest', 30.4053, 78.3598)];
  // A place of the state itself (not of a city), on the road from Mussoorie.
  const rishikesh = [
    place('ram', 'Ram Jhula', 30.1243, 78.3142),
    place('lakshman', 'Lakshman Jhula', 30.1265, 78.3289),
    place('triveni', 'Triveni Ghat', 30.1032, 78.2967),
    place('beatles', 'Beatles Ashram', 30.1194, 78.3172),
  ];
  const result = planStateTrip({
    dates: ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05'],
    legs,
    interests: [],
    pace: TravelPace.BALANCED,
    adults: 2,
    children: 0,
    currency: 'INR',
    placesByCity: new Map([['mus', mussoorie], ['kan', kanatal], ['ris', rishikesh]]),
    allPlaces: [...mussoorie, ...kanatal, ...rishikesh, surkanda],
    drives: [null, null, { minutes: 150, km: 80, path: [{ latitude: 30.4108, longitude: 78.3489 }, { latitude: 30.38, longitude: 78.43 }, { latitude: 30.0869, longitude: 78.2676 }] }],
  });

  it("gives each city its days, in order", () => {
    if (process.env.SHOW) for (const d of result.days) console.log(d.title + "\n" + d.items.map((i) => `  ${i.startTime}-${i.endTime} ${i.type} ${i.name}`).join("\n"));
    expect(result.days.map((d) => d.dayNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(result.days[0].title).toMatch(/^Day 1: Mussoorie/);
    expect(result.days[2].title).toMatch(/^Day 3: Mussoorie to Kanatal/);
    expect(result.days[3].title).toMatch(/^Day 4: Kanatal to Rishikesh/);
    expect(result.cities.map((c) => [c.name, c.days])).toEqual([['Mussoorie', 2], ['Kanatal', 1], ['Rishikesh', 2]]);
  });

  it('starts the day in a new city with the drive and a stop on the way', () => {
    const day3 = result.days[2].items;
    expect(day3[0].type).toBe(ItineraryItemType.TRANSPORT);
    expect(day3[0].name).toBe('Drive to Surkanda Devi');
    expect(day3[1].placeId).toBe('surkanda');
    expect(day3[2].name).toBe('Drive to Kanatal');
    expect(result.cities[1].driveFromPrevious?.stops).toEqual(['Surkanda Devi']);
    expect(result.cities[1].driveFromPrevious?.estimated).toBe(true);
    expect(result.cities[2].driveFromPrevious).toMatchObject({ minutes: 150, km: 80, estimated: false, stops: [] });
    // Rishikesh's own sights are seen in Rishikesh, not as stops on the way.
    expect(result.days[3].items[0].name).toBe('Drive to Rishikesh');
  });

  it('never repeats a place and keeps times in order', () => {
    const ids = result.days.flatMap((d) => d.items.map((i) => i.placeId).filter(Boolean));
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of result.days) {
      for (let i = 1; i < d.items.length; i++) expect(d.items[i].startTime >= d.items[i - 1].endTime).toBe(true);
    }
    expect(ids).toEqual(expect.arrayContaining(['mall', 'landour', 'kempty', 'ram', 'triveni']));
  });
});
