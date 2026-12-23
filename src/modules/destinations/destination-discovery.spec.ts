import { toDestinationCandidates } from '../../integrations/place-lookup/place-lookup.service';
import { currencyForCountry } from '../../common/utils/country-currency';
import { isSameDestination, pickPlaces } from './destination-discovery.service';

describe('destination discovery helpers', () => {
  it('keeps towns, districts, states and countries and names them by their level', () => {
    const out = toDestinationCandidates([
      { result_type: 'city', place_id: 'a', city: 'Manali', state: 'Himachal Pradesh', country: 'India', country_code: 'in', lat: 32.2, lon: 77.1, timezone: { name: 'Asia/Kolkata' } },
      { result_type: 'street', place_id: 'b', name: 'Manali Road', lat: 1, lon: 1, country_code: 'in' },
      { result_type: 'state', place_id: 'c', state: 'Goa', country: 'India', country_code: 'in', lat: 15.3, lon: 74.1 },
      { result_type: 'country', place_id: 'd', country: 'Bhutan', country_code: 'bt', lat: 27.5, lon: 90.4 },
      { result_type: 'city', place_id: 'e', city: 'Manali', state: 'Himachal Pradesh', country: 'India', country_code: 'in', lat: 32.2, lon: 77.1 },
    ]);
    expect(out.map((c) => [c.name, c.region, c.type, c.countryCode])).toEqual([
      ['Manali', 'Himachal Pradesh, India', 'CITY', 'IN'],
      ['Goa', 'India', 'STATE', 'IN'],
      ['Bhutan', '', 'COUNTRY', 'BT'],
    ]);
    expect(out[0].timezone).toBe('Asia/Kolkata');
    expect(out[1].timezone).toBeNull();
  });

  it('picks well-known sights first and tops up to a minimum with others', () => {
    const s = (id: string, wellKnown: boolean) => ({ placeId: id, wellKnown } as any);
    expect(pickPlaces([s('k1', true), s('k2', true), s('o1', false), s('o2', false), s('o3', false)], 12, 4)).toEqual(['k1', 'k2', 'o1', 'o2']);
    expect(pickPlaces([s('k1', true), s('k2', true), s('k3', true), s('o1', false)], 2, 2)).toEqual(['k1', 'k2']);
  });

  it('treats the same name close by in the same country as the same destination', () => {
    const c = { name: 'Udaipur', countryCode: 'IN', latitude: 24.58, longitude: 73.71, type: 'CITY' as any };
    expect(isSameDestination({ name: 'udaipur', countryCode: 'IN', latitude: 24.6, longitude: 73.7 }, c)).toBe(true);
    expect(isSameDestination({ name: 'Udaipur', countryCode: 'IN', latitude: 23.5, longitude: 91.5 }, c)).toBe(false);
    expect(isSameDestination({ name: 'Udaipur', countryCode: 'NP', latitude: 24.6, longitude: 73.7 }, c)).toBe(false);
  });

  it('knows local currencies and falls back to USD', () => {
    expect(currencyForCountry('in')).toBe('INR');
    expect(currencyForCountry('TH')).toBe('THB');
    expect(currencyForCountry('ZZ')).toBe('USD');
  });
});
