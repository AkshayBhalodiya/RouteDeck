import { parseOsmOpeningHours } from './osm-opening-hours';
import { normalizeMedia, preferOwnPhotos } from '../../database/schemas/place-normalize';
import { bestTitle, commonsFileName, mapCategory, stripHtml, toStateTownCandidates, WIKI_PHOTO_WIDTH } from './place-lookup.service';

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

describe('Wikimedia Commons photos', () => {
  it('reads the file name from full-size and thumbnail Commons links only', () => {
    expect(commonsFileName('https://upload.wikimedia.org/wikipedia/commons/a/ab/City_Palace%2C_Udaipur.jpg')).toBe('City Palace, Udaipur.jpg');
    expect(
      commonsFileName('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Lake_Pichola.jpg/1280px-Lake_Pichola.jpg'),
    ).toBe('Lake Pichola.jpg');
    expect(commonsFileName('https://upload.wikimedia.org/wikipedia/en/a/ab/Poster.jpg')).toBeNull();
    expect(commonsFileName('https://cdn.example.com/a/ab/x.jpg')).toBeNull();
    expect(commonsFileName('')).toBeNull();
  });

  it('asks for a standard thumbnail width', () => {
    expect([250, 330, 500, 960, 1280, 1920]).toContain(WIKI_PHOTO_WIDTH);
  });
});

describe('own photos replace Wikipedia photos', () => {
  const wiki = { url: 'https://upload.wikimedia.org/w.jpg', credit: 'A, CC BY-SA 4.0, via Wikimedia Commons', source: 'wikipedia' as const };
  const own = { url: 'https://cdn.example.com/own.jpg', credit: '© RouteDeck' };

  it('drops Wikipedia photos once there is an own photo', () => {
    expect(preferOwnPhotos([wiki, own])).toEqual([own]);
    expect(preferOwnPhotos([wiki])).toEqual([wiki]);
    expect(preferOwnPhotos([own])).toEqual([own]);
  });

  it('keeps the source and credit links in normalized media', () => {
    const [m] = normalizeMedia([{ ...wiki, sourceUrl: 'https://commons.wikimedia.org/wiki/File:W.jpg', licenseUrl: '' }]);
    expect(m).toEqual({ ...wiki, sourceUrl: 'https://commons.wikimedia.org/wiki/File:W.jpg', isCover: true, order: 1 });
  });
});

describe('toStateTownCandidates', () => {
  const r = (over: any) => ({ result_type: 'city', place_id: 'p', lat: 30.41, lon: 78.35, country_code: 'in', state: 'Uttarakhand', country: 'India', ...over });
  it('keeps towns and villages of the state as cities, one per name', () => {
    const out = toStateTownCandidates(
      [
        r({ place_id: 'k1', city: 'Kanatal' }),
        r({ place_id: 'k2', result_type: 'suburb', suburb: 'Kanatal' }),
        r({ place_id: 'd', result_type: 'suburb', village: 'Dhanaulti' }),
        r({ place_id: 'x', city: 'Kanatal Road', state: 'Himachal Pradesh' }),
        r({ place_id: 's', result_type: 'state', name: 'Uttarakhand' }),
        r({ place_id: 'st', result_type: 'street', name: 'Kanatal Marg' }),
      ],
      'Uttarakhand',
    );
    expect(out.map((c) => [c.placeId, c.name, c.type, c.state])).toEqual([
      ['k1', 'Kanatal', 'CITY', 'Uttarakhand'],
      ['d', 'Dhanaulti', 'CITY', 'Uttarakhand'],
    ]);
  });
});

import { PlaceLookupService } from './place-lookup.service';

describe('destination search countries', () => {
  const service = (countries: string) =>
    new PlaceLookupService({ get: (k: string) => ({ 'placeLookup.geoapifyApiKey': 'k', 'placeLookup.destinationCountries': countries } as any)[k] } as any);
  const urls: string[] = [];
  beforeEach(() => {
    urls.length = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async (u: any) => {
      urls.push(String(u));
      return { ok: true, status: 200, json: async () => ({ results: [] }) } as any;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('keeps search and suggestions to the app countries (India by default)', async () => {
    await service('in').searchDestinations('Goa');
    await service('in, np').autocompleteDestinations('Delhi');
    expect(new URL(urls[0]).searchParams.get('filter')).toBe('countrycode:in');
    expect(new URL(urls[1]).searchParams.get('filter')).toBe('countrycode:in,np');
  });

  it('searches anywhere when no country is set', async () => {
    await service('').autocompleteDestinations('Paris');
    expect(new URL(urls[0]).searchParams.get('filter')).toBeNull();
  });
});

import { isForVisitors } from './place-lookup.service';

describe('places for visitors', () => {
  it('leaves out jails, courts and stadiums', () => {
    for (const n of ['Chanchalguda Central Jail', 'High Court of Telangana', 'Telangana High Court', 'District Court Complex', 'Lal Bahadur Shastri Stadium', 'Duler Football Stadium', 'PCA Cricket Ground', 'Tihar Prison']) {
      expect(isForVisitors(n)).toBe(false);
    }
  });

  it('keeps sights with similar words', () => {
    for (const n of ['Cellular Jail', 'Bimbisara Jail', 'Old Jail Museum', 'Charminar', 'Courtyard of the Palace', 'Jagannath Temple', 'Supreme Court Museum']) {
      expect(isForVisitors(n)).toBe(true);
    }
  });
});
