import { cityCountFor, legsFor, shortestOrder, splitDays, stopsOnTheWay, suggestRoute, RouteCity } from './state-route';

// Real positions in Uttarakhand.
const C = (id: string, name: string, latitude: number, longitude: number, rank: number, placesCount = 10): RouteCity => ({ id, name, latitude, longitude, rank, placesCount });
const mussoorie = C('mus', 'Mussoorie', 30.4598, 78.0644, 3, 12);
const kanatal = C('kan', 'Kanatal', 30.4108, 78.3489, 9, 5);
const rishikesh = C('ris', 'Rishikesh', 30.0869, 78.2676, 1, 15);
const haridwar = C('har', 'Haridwar', 29.9457, 78.1642, 2, 12);
const nainital = C('nai', 'Nainital', 29.3919, 79.4542, 4, 14);
const dehradun = C('deh', 'Dehradun', 30.3165, 78.0322, 5, 8);

describe('state route', () => {
  it('visits about two days per city', () => {
    expect([1, 2, 3, 4, 5, 7, 8, 12].map(cityCountFor)).toEqual([1, 1, 2, 2, 3, 3, 4, 5]);
  });

  it('picks nearby well-known cities, never two a short ride apart, and orders them as a route', () => {
    const legs = suggestRoute(5, [rishikesh, haridwar, mussoorie, nainital, dehradun, kanatal]);
    const ids = legs.map((l) => l.cityId);
    expect(ids).toHaveLength(3);
    expect(ids).toContain('ris');
    // Haridwar is 20 km from Rishikesh: seen from there, not a stop of its own.
    expect(ids).not.toContain('har');
    expect(legs.find((l) => l.cityId === 'ris')?.nearbyCityIds).toContain('har');
    // Nainital is far away in Kumaon: not on a 5-day Garhwal route.
    expect(ids).not.toContain('nai');
    expect(legs.reduce((s, l) => s + l.days, 0)).toBe(5);
    expect(legs.every((l) => l.days >= 1)).toBe(true);
  });

  it('skips cities with almost no places', () => {
    const legs = suggestRoute(4, [rishikesh, { ...mussoorie, placesCount: 1 }, kanatal]);
    expect(legs.map((l) => l.cityId).sort()).toEqual(['kan', 'ris']);
  });

  it('keeps the traveller\'s cities, order and days', () => {
    const legs = legsFor(5, [{ city: mussoorie, days: 2 }, { city: kanatal, days: 1 }, { city: rishikesh, days: 2 }], [mussoorie, kanatal, rishikesh, haridwar]);
    expect(legs.map((l) => [l.name, l.days])).toEqual([['Mussoorie', 2], ['Kanatal', 1], ['Rishikesh', 2]]);
    expect(legs[2].nearbyCityIds).toEqual(['har']);
  });

  it('splits leftover days by places', () => {
    expect(splitDays(5, [{ placesCount: 12 }, { placesCount: 4 }, { placesCount: 15 }])).toEqual([2, 1, 2]);
  });

  it('orders cities for the shortest drive', () => {
    expect(shortestOrder([kanatal, rishikesh, mussoorie]).map((c) => c.name)).toEqual(['Rishikesh', 'Kanatal', 'Mussoorie']);
  });

  it('finds stops on the drive, best first, in driving order', () => {
    const surkanda = { id: 'surkanda', latitude: 30.4115, longitude: 78.2885, score: 5 }; // Surkanda Devi
    const dhanaulti = { id: 'dhanaulti', latitude: 30.4268, longitude: 78.2467, score: 4 };
    const inTown = { id: 'mall', latitude: 30.4565, longitude: 78.0786, score: 9 }; // Mall Road, Mussoorie
    const farAway = { id: 'far', latitude: 30.7, longitude: 78.2, score: 9 };
    const stops = stopsOnTheWay(mussoorie, kanatal, [farAway, inTown, surkanda, dhanaulti]);
    expect(stops.map((s) => s.id)).toEqual(['dhanaulti', 'surkanda']);
  });
});
