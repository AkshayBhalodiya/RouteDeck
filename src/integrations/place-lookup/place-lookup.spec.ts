import { parseOsmOpeningHours } from './osm-opening-hours';
import { bestTitle, mapCategory, stripHtml } from './place-lookup.service';

describe('parseOsmOpeningHours', () => {
  it('reads simple weekly rules', () => {
    expect(parseOsmOpeningHours('Mo-Su 09:30-17:30')).toHaveLength(7);
    const r = parseOsmOpeningHours('Mo-Fr 09:00-13:00,14:00-18:00; Sa 10:00-14:00; Su off')!;
    expect(r.find((d) => d.day === 'MON')).toEqual({
      day: 'MON',
      periods: [
        { open: '09:00', close: '13:00' },
        { open: '14:00', close: '18:00' },
      ],
    });
    expect(r.find((d) => d.day === 'SAT')!.periods).toEqual([{ open: '10:00', close: '14:00' }]);
    expect(r.find((d) => d.day === 'SUN')).toEqual({ day: 'SUN', closed: true });
  });

  it('handles every-day times, 24/7, wrap-around ranges and later overrides', () => {
    expect(parseOsmOpeningHours('08:00-20:00')).toHaveLength(7);
    expect(parseOsmOpeningHours('24/7')![0].periods).toEqual([{ open: '00:00', close: '00:00' }]);
    const wrap = parseOsmOpeningHours('Sa-Mo 10:00-24:00')!;
    expect(wrap.map((d) => d.day)).toEqual(['MON', 'SAT', 'SUN']);
    expect(wrap[0].periods).toEqual([{ open: '10:00', close: '00:00' }]);
    const over = parseOsmOpeningHours('Mo-Su 09:00-17:00; We off')!;
    expect(over.find((d) => d.day === 'WED')).toEqual({ day: 'WED', closed: true });
  });

  it('returns null for rules it cannot read', () => {
    ['Mo-Su sunrise-sunset', 'Apr-Sep Mo-Su 09:00-18:00', 'PH off', 'Mo 09:00+', '', 'Mo 25:00-26:00'].forEach((v) =>
      expect(parseOsmOpeningHours(v)).toBeNull(),
    );
  });
});

describe('place lookup helpers', () => {
  it('maps Geoapify categories, most specific first', () => {
    expect(mapCategory(['tourism', 'tourism.sights', 'entertainment.museum'])).toBe('MUSEUM');
    expect(mapCategory(['tourism.sights.castle', 'tourism'])).toBe('HISTORICAL_PLACE');
    expect(mapCategory(['religion.place_of_worship.hinduism'])).toBe('RELIGIOUS_PLACE');
    expect(mapCategory(['catering.cafe'])).toBe('CAFE');
    expect(mapCategory(['tourism.attraction'])).toBe('TOURIST_ATTRACTION');
    expect(mapCategory(['building.residential'])).toBeUndefined();
    expect(mapCategory(undefined)).toBeUndefined();
  });

  it('matches nearby Wikipedia titles by shared words', () => {
    const titles = ['Jagdish Temple', 'City Palace, Udaipur', 'Lake Pichola'];
    expect(bestTitle('City Palace', titles)).toBe('City Palace, Udaipur');
    expect(bestTitle('Pichola Lake', titles)).toBe('Lake Pichola');
    expect(bestTitle('Bagore Ki Haveli', titles)).toBeNull();
  });

  it('strips HTML from Commons credits', () => {
    expect(stripHtml('<a href="//x">Jane &amp; Co</a>\n')).toBe('Jane & Co');
  });
});
