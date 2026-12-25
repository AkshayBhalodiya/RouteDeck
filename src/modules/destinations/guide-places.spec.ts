import { PlaceCategory } from '../../common/enums';
import { GuideListing, NearbySuggestion, parseGuideListings } from '../../integrations/place-lookup/place-lookup.service';
import { chooseWithGuide, guessCategory, matchListing, PlaceChoice, sameName, trustPositions } from './guide-places';

const town = { latitude: 30.45, longitude: 78.07 };
const listing = (name: string, lat: number | null, lon: number | null, extra: Partial<GuideListing> = {}): GuideListing => ({
  name, alt: null, latitude: lat, longitude: lon, wikidata: null, section: 'see', ...extra,
});
const mapPlace = (name: string, lat: number, lon: number, wikidata: string | null = null): NearbySuggestion => ({
  placeId: `p-${name}`, name, address: '', latitude: lat, longitude: lon, category: null, distanceM: null, wellKnown: !!wikidata, wikidata,
});

describe('Wikivoyage guide places', () => {
  it('reads the See and Do lists, leaving out businesses and other sections', () => {
    const text = [
      "'''Hill Town''' is a hill station.",
      '== Get around ==',
      '* {{listing | name=Taxi Stand | lat=30.1 | long=78.1 }}',
      '== See ==',
      '* {{see',
      '| name=Camty Fall | alt=Kempty Falls | lat=30.488146 | long=78.037015',
      '| content=About 15 km away, [[Dehradun|on the road]] to {{km|15}}.',
      '}}',
      '=== Temples ===',
      '* {{listing | name=Surkanda Devi | lat= | long= | wikidata=q1234 }}',
      '* {{see | name=The Mall road | lat=30.4549 | long=78.0838 }}',
      '* {{see | name=The Mall road | lat=30.4549 | long=78.0838 }}',
      '== Do ==',
      '* {{do | name=Landour Language School | lat=30.46 | long=78.09 }}',
      '* {{do | name=River rafting at Shivpuri }}',
      '== Sleep ==',
      '* {{sleep | name=Hotel Emerald | lat=30.45 | long=78.07 }}',
    ].join('\n');
    expect(parseGuideListings(text)).toEqual([
      { name: 'Camty Fall', alt: 'Kempty Falls', latitude: 30.488146, longitude: 78.037015, wikidata: null, section: 'see' },
      { name: 'Surkanda Devi', alt: null, latitude: null, longitude: null, wikidata: 'Q1234', section: 'see' },
      { name: 'The Mall road', alt: null, latitude: 30.4549, longitude: 78.0838, wikidata: null, section: 'see' },
      { name: 'River rafting at Shivpuri', alt: null, latitude: null, longitude: null, wikidata: null, section: 'do' },
    ]);
  });

  it('drops positions that are far away or copied between listings', () => {
    const out = trustPositions(
      [listing('Near', 30.46, 78.08), listing('Copy A', 30.4585, 78.0737), listing('Copy B', 30.4585, 78.0737), listing('Delhi Gate', 28.6, 77.2), listing('No position', null, null)],
      town,
    );
    expect(out.map((l) => [l.name, l.latitude])).toEqual([['Near', 30.46], ['Copy A', null], ['Copy B', null], ['No position', null]]);
  });

  it('finds the map place by name or other name, nearby only', () => {
    const found = [mapPlace('Kempty Falls', 30.488, 78.037), mapPlace('Bhatta Falls', 30.439, 78.074), mapPlace('Gun Hill', 30.459, 78.073)];
    expect(matchListing(listing('Camty Fall', 30.4881, 78.037, { alt: 'Kempty Falls' }), found)?.name).toBe('Kempty Falls');
    expect(matchListing(listing('Gun Hill Point', 30.4592, 78.0733), found)?.name).toBe('Gun Hill');
    // Same name, but 5 km from where the guide puts it.
    expect(matchListing(listing('Gun Hill', 30.5, 78.07), found)).toBeNull();
    expect(matchListing(listing('Lal Tibba', 30.4667, 78.095), found)).toBeNull();
  });

  it('tells names of one place from names that only share a word', () => {
    expect(sameName('The Mall road', 'Mall Road')).toBe(true);
    expect(sameName("George Everest's House", 'George Everest House')).toBe(true);
    expect(sameName('Kempty Falls', 'Bhatta Falls')).toBe(false);
    expect(sameName('Falls', 'Kempty Falls')).toBe(false);
  });

  it('guesses a category from the name', () => {
    expect(guessCategory('Surkanda Devi', 'see')).toBe(PlaceCategory.RELIGIOUS_PLACE);
    expect(guessCategory('Lal Tibba', 'see')).toBe(PlaceCategory.NATURE_PARK);
    expect(guessCategory('George Everest House', 'see')).toBe(PlaceCategory.HISTORICAL_PLACE);
    expect(guessCategory('Jawahar Aquarium', 'see')).toBe(PlaceCategory.MUSEUM);
    expect(guessCategory('The Mall road', 'see')).toBe(PlaceCategory.TOURIST_ATTRACTION);
    expect(guessCategory('River rafting at Shivpuri', 'do')).toBe(PlaceCategory.ADVENTURE_ACTIVITY);
  });

  it('puts the guide places first, then popular map places the guide does not list', () => {
    const choice = (name: string, wikidata: string | null = null): PlaceChoice => ({ placeId: `p-${name}`, guide: null, name, latitude: 30.45, longitude: 78.07, wikidata });
    const guide = [choice('Company Garden'), choice('Gun Hill', 'Q2'), choice('Kempty Falls', 'Q1')];
    const popular = [mapPlace('Kempty Falls', 30.45, 78.07, 'Q1'), mapPlace('Landour', 30.46, 78.1, 'Q3'), mapPlace('Mussoorie Lake', 30.44, 78.03, 'Q4')];
    const scores = new Map([['Q1', 12], ['Q2', 3], ['Q3', 9], ['Q4', 4]]);
    expect(chooseWithGuide(guide, popular, scores, 20).map((c) => c.name)).toEqual(['Kempty Falls', 'Gun Hill', 'Company Garden', 'Landour', 'Mussoorie Lake']);
    expect(chooseWithGuide(guide, popular, scores, 4).map((c) => c.name)).toEqual(['Kempty Falls', 'Gun Hill', 'Company Garden', 'Landour']);
  });
});
