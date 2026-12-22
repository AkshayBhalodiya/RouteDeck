import { ItineraryItemType, TravelPace } from '../../common/enums';
import { entryCost, planItinerary, PlannerInput, PlannerPlace, travelMinutes } from './auto-planner';
import { MAX_PLAN_DAYS, tripDates } from './planner.service';

const hours = (open: string, close: string, closedOn: string[] = []) => ({
  weekly: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) =>
    closedOn.includes(day) ? { day, closed: true } : { day, periods: [{ open, close }] },
  ),
});

// Around one city centre (~0.01° ≈ 1 km).
let n = 0;
const place = (over: Partial<PlannerPlace>): PlannerPlace => {
  n++;
  return {
    id: over.id ?? `p${n}`,
    name: over.name ?? `Place ${n}`,
    category: 'TOURIST_ATTRACTION',
    latitude: 24.58 + (n % 5) * 0.005,
    longitude: 73.68 + (n % 3) * 0.005,
    ...over,
  };
};

const base = (over: Partial<PlannerInput>): PlannerInput => ({
  dates: ['2027-01-11'], // a Monday
  interests: [],
  pace: TravelPace.BALANCED,
  adults: 2,
  children: 0,
  currency: 'INR',
  places: [],
  base: { latitude: 24.58, longitude: 73.68 },
  ...over,
});

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const placeItems = (r: ReturnType<typeof planItinerary>) =>
  r.days.flatMap((d) => d.items.filter((i) => i.type === ItineraryItemType.PLACE));

describe('planItinerary', () => {
  it('puts places that match the interests first', () => {
    const places = [
      place({ id: 'mall', name: 'Mall', category: 'SHOPPING', rating: 4.8 }),
      place({ id: 'fort', name: 'Fort', category: 'HISTORICAL_PLACE', rating: 3.5 }),
      place({ id: 'museum', name: 'Museum', category: 'MUSEUM', rating: 3.9 }),
    ];
    const r = planItinerary(base({ interests: ['history'], pace: TravelPace.RELAXED, places }));
    const ids = placeItems(r).map((i) => i.placeId);
    expect(ids.slice(0, 2).sort()).toEqual(['fort', 'museum']);
    expect(placeItems(r)[0].description).toMatch(/interest in history/);
  });

  it('skips a place on its closed day and keeps every visit inside opening hours', () => {
    const places = [
      place({ id: 'closed-mon', rating: 5, openingHours: hours('09:00', '17:00', ['MON']) }),
      place({ id: 'late', rating: 4, openingHours: hours('11:00', '15:00') }),
      place({ id: 'any', rating: 3 }),
    ];
    const r = planItinerary(base({ places }));
    const items = placeItems(r);
    expect(items.map((i) => i.placeId)).not.toContain('closed-mon');
    const late = items.find((i) => i.placeId === 'late')!;
    expect(toMin(late.startTime)).toBeGreaterThanOrEqual(11 * 60);
    expect(toMin(late.endTime)).toBeLessThanOrEqual(15 * 60);
    // Tuesday: the place closed on Mondays is used.
    const tue = planItinerary(base({ dates: ['2027-01-12'], places }));
    expect(placeItems(tue).map((i) => i.placeId)).toContain('closed-mon');
  });

  it('keeps stops in time order without overlaps, within the pace\'s day', () => {
    const places = Array.from({ length: 20 }, () => place({ visitDuration: { minMinutes: 30, maxMinutes: 90 } }));
    for (const pace of [TravelPace.RELAXED, TravelPace.BALANCED, TravelPace.PACKED]) {
      const r = planItinerary(base({ pace, places, dates: ['2027-01-11', '2027-01-12'] }));
      for (const day of r.days) {
        let prevEnd = 0;
        for (const item of day.items) {
          expect(toMin(item.startTime)).toBeGreaterThanOrEqual(prevEnd);
          expect(toMin(item.endTime) - toMin(item.startTime)).toBe(item.durationMinutes);
          prevEnd = toMin(item.endTime);
        }
      }
    }
    const count = (pace: TravelPace) => planItinerary(base({ pace, places })).days[0].items.filter((i) => i.placeId).length;
    expect(count(TravelPace.RELAXED)).toBe(3);
    expect(count(TravelPace.BALANCED)).toBe(4);
    expect(count(TravelPace.PACKED)).toBe(6);
    // Relaxed visits take the longest time on file, packed the shortest.
    expect(planItinerary(base({ pace: TravelPace.RELAXED, places })).days[0].items[0].durationMinutes).toBe(90);
    expect(planItinerary(base({ pace: TravelPace.PACKED, places })).days[0].items[0].durationMinutes).toBe(30);
  });

  it('never repeats a place and leaves days free when places run out', () => {
    const places = Array.from({ length: 5 }, () => place({}));
    const r = planItinerary(base({ places, dates: ['2027-01-11', '2027-01-12', '2027-01-13'] }));
    const ids = placeItems(r).map((i) => i.placeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(5);
    expect(r.summary.freeDays).toEqual([3]);
    expect(r.days[2].title).toBe('Day 3: Free day');
    expect(r.summary.notes.join(' ')).toMatch(/day 3 is left free/);
  });

  it('plans empty days when the destination has no places', () => {
    const r = planItinerary(base({ dates: ['2027-01-11', '2027-01-12'] }));
    expect(r.days.map((d) => d.items.length)).toEqual([0, 0]);
    expect(r.summary.notes[0]).toMatch(/no places/);
  });

  it('keeps sunset spots for the evening', () => {
    const places = [
      place({ id: 'sunset', rating: 5, tags: ['SUNSET'] }),
      ...Array.from({ length: 6 }, () => place({ rating: 3 })),
    ];
    const r = planItinerary(base({ places }));
    const sunset = placeItems(r).find((i) => i.placeId === 'sunset')!;
    expect(sunset).toBeDefined();
    expect(toMin(sunset.startTime)).toBeGreaterThanOrEqual(16 * 60);
  });

  it('adds lunch at a nearby restaurant, or a lunch break', () => {
    const sights = Array.from({ length: 8 }, () => place({ visitDuration: { minMinutes: 90, maxMinutes: 90 } }));
    const withFood = planItinerary(base({ places: [...sights, place({ id: 'cafe', category: 'CAFE', latitude: 24.585, longitude: 73.685 })] }));
    const lunch = withFood.days[0].items.find((i) => i.type === ItineraryItemType.RESTAURANT)!;
    expect(lunch.placeId).toBe('cafe');
    expect(toMin(lunch.startTime)).toBeGreaterThanOrEqual(11 * 60 + 30);
    expect(lunch.estimatedCost).toBe(0);

    const noFood = planItinerary(base({ places: sights }));
    const brk = noFood.days[0].items.find((i) => i.type === ItineraryItemType.CUSTOM)!;
    expect(brk.name).toBe('Lunch break');
    expect(brk.placeId).toBeNull();
  });

  it('prefers kid-friendly places for families', () => {
    const places = [place({ id: 'bar', rating: 4.5 }), place({ id: 'zoo', rating: 4, tags: ['KIDS'] })];
    const r = planItinerary(base({ places, children: 2, pace: TravelPace.RELAXED }));
    expect(placeItems(r)[0].placeId).toBe('zoo');
  });

  it('keeps a day near where it is: a far place waits until the nearby ones are seen', () => {
    const near = Array.from({ length: 3 }, () => place({ rating: 4 }));
    const far = place({ id: 'far', rating: 4.5, latitude: 25.3, longitude: 73.9 }); // ~80 km away
    const r = planItinerary(base({ places: [...near, far], dates: ['2027-01-11', '2027-01-12'] }));
    const ids = placeItems(r).map((i) => i.placeId);
    expect(ids.slice(0, 3).sort()).toEqual(near.map((p) => p.id).sort());
    expect(ids).toContain('far');
  });

  it('is deterministic', () => {
    const places = Array.from({ length: 12 }, () => place({ rating: 4 }));
    const a = planItinerary(base({ places, dates: ['2027-01-11', '2027-01-12'] }));
    const b = planItinerary(base({ places, dates: ['2027-01-11', '2027-01-12'] }));
    expect(a).toEqual(b);
  });
});

describe('entryCost', () => {
  it('counts adults and children, using the child price when listed', () => {
    const p = place({
      entryFee: { isFree: false, prices: [{ label: 'Indian adult', amount: 300, currency: 'INR' }, { label: 'Child (5-18)', amount: 100, currency: 'INR' }] },
    });
    expect(entryCost(p, 2, 1)).toEqual({ amount: 700, currency: 'INR', known: true });
    expect(entryCost(place({ entryFee: { isFree: true } }), 2, 0)).toEqual({ amount: 0, known: true });
    expect(entryCost(place({}), 2, 0).known).toBe(false);
  });
});

describe('travelMinutes', () => {
  it('is a short walk nearby and slower per km in town than on the highway', () => {
    expect(travelMinutes(0.2)).toBe(5);
    expect(travelMinutes(5)).toBe(30);
    expect(travelMinutes(80)).toBeLessThan(180);
  });
});

describe('tripDates', () => {
  it('lists every day and rejects bad ranges', () => {
    expect(tripDates('2027-01-30', '2027-02-01')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01']);
    expect(() => tripDates('2027-01-02', '2027-01-01')).toThrow();
    expect(() => tripDates('2027-01-01', '2027-03-01')).toThrow(String(MAX_PLAN_DAYS));
  });
});

describe('travel: start time and booked tickets', () => {
  const sights = () => Array.from({ length: 12 }, (_, i) => place({ name: `Sight ${i}`, rating: 4.5, openingHours: hours('06:00', '22:00') }));
  const threeDays = ['2027-01-11', '2027-01-12', '2027-01-13'];

  it('starts day 1 at the start time when nothing is booked', () => {
    const r = planItinerary(base({ dates: threeDays, places: sights(), travel: { startTime: '13:10' } }));
    const day1 = r.days[0].items;
    expect(day1.every((i) => toMin(i.startTime) >= toMin('13:15'))).toBe(true);
    expect(day1.some((i) => i.type === ItineraryItemType.TRANSPORT)).toBe(false);
    // Starting after noon: lunch first.
    expect(day1[0].type).toBe(ItineraryItemType.CUSTOM);
    expect(toMin(r.days[1].items[0].startTime)).toBeLessThan(10 * 60);
  });

  it('plans day 1 after a booked arrival and the last day before a booked departure', () => {
    const r = planItinerary(base({
      dates: threeDays,
      places: sights(),
      travel: { arrival: { mode: 'TRAIN', time: '10:20', reference: 'PNR 123' }, departure: { mode: 'FLIGHT', time: '17:00' } },
    }));
    const [first, , last] = r.days;
    expect(first.items[0]).toMatchObject({ type: ItineraryItemType.TRANSPORT, name: 'Arrive by train', startTime: '10:20', endTime: '11:20' });
    expect(first.items[0].description).toContain('PNR 123');
    expect(first.items.slice(1).every((i) => toMin(i.startTime) >= toMin('11:30'))).toBe(true);
    const leave = last.items[last.items.length - 1];
    expect(leave).toMatchObject({ type: ItineraryItemType.TRANSPORT, name: 'Leave by flight', startTime: '14:00', endTime: '17:00' });
    expect(last.items.slice(0, -1).every((i) => toMin(i.endTime) <= toMin('14:00'))).toBe(true);
    expect(last.items.some((i) => i.type === ItineraryItemType.PLACE)).toBe(true);
  });

  it('keeps day 1 for arriving when the ticket gets in late, without calling it a free day', () => {
    const r = planItinerary(base({ dates: threeDays, places: sights(), travel: { arrival: { mode: 'FLIGHT', time: '18:30' } } }));
    expect(r.days[0].items.map((i) => i.name)).toEqual(['Arrive by flight']);
    expect(r.days[0].title).toBe('Day 1: Arrival');
    expect(r.summary.freeDays).toEqual([1]);
    expect(r.summary.notes).toContain('Your flight gets in at 18:30, so day 1 is kept for arriving and settling in.');
    expect(r.summary.notes.some((n) => n.startsWith('There are not enough places'))).toBe(false);
  });

  it('does not start before the pace allows after an early arrival', () => {
    const r = planItinerary(base({ dates: threeDays, places: sights(), travel: { arrival: { mode: 'BUS', time: '05:30' } } }));
    const firstSight = r.days[0].items.find((i) => i.type === ItineraryItemType.PLACE)!;
    expect(toMin(firstSight.startTime)).toBeGreaterThanOrEqual(9 * 60);
  });

  it('keeps the last day for leaving when the departure is early', () => {
    const r = planItinerary(base({ dates: threeDays, places: sights(), travel: { departure: { mode: 'TRAIN', time: '08:15' } } }));
    expect(r.days[2].items.map((i) => i.name)).toEqual(['Leave by train']);
    expect(r.days[2].title).toBe('Day 3: Departure');
    expect(r.summary.notes).toContain('Your train leaves at 08:15, so the last day is kept for getting there.');
  });

  it('fits arrival and departure on a one-day trip', () => {
    const r = planItinerary(base({
      places: sights(),
      travel: { arrival: { mode: 'CAR', time: '09:00' }, departure: { mode: 'CAR', time: '18:00' } },
    }));
    const items = r.days[0].items;
    expect(items[0].name).toBe('Arrive by car');
    expect(items[items.length - 1].name).toBe('Leave by car');
    const sightsOnly = items.filter((i) => i.type === ItineraryItemType.PLACE);
    expect(sightsOnly.length).toBeGreaterThan(0);
    expect(sightsOnly.every((i) => toMin(i.startTime) >= toMin('09:30') && toMin(i.endTime) <= toMin('17:30'))).toBe(true);
  });

  it('ignores times that are not HH:mm', () => {
    const places = sights();
    const plain = planItinerary(base({ places }));
    const bad = planItinerary(base({ places, travel: { startTime: '25:00', arrival: { mode: 'TRAIN', time: 'soon' } } }));
    expect(bad.days).toEqual(plain.days);
  });
});
