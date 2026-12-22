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
