import { chooseCities } from './state-cities';

const town = (name: string, q: string) => ({ placeId: `p-${q}`, name, latitude: 30, longitude: 78, wikidata: q });

describe('chooseCities', () => {
  it('puts travel-guide towns first, best known first, and leaves out the rest when there are enough', () => {
    const towns = [
      town('Rudrapur', 'Q1'),
      town('Mussoorie', 'Q2'),
      town('Rishikesh', 'Q3'),
      town('Nainital', 'Q4'),
      town('Haridwar', 'Q5'),
      town('Kanatal', 'Q6'),
      town('Unknown', 'Q7'),
    ];
    const signals = new Map([
      ['Q1', { languages: 30, wikivoyage: false }],
      ['Q2', { languages: 40, wikivoyage: true }],
      ['Q3', { languages: 60, wikivoyage: true }],
      ['Q4', { languages: 50, wikivoyage: true }],
      ['Q5', { languages: 70, wikivoyage: true }],
      ['Q6', { languages: 5, wikivoyage: true }],
    ]);
    expect(chooseCities(towns, signals).map((t) => t.name)).toEqual(['Haridwar', 'Rishikesh', 'Nainital', 'Mussoorie', 'Kanatal']);
  });

  it('tops up with well-known towns when few have a travel guide', () => {
    const towns = [town('A', 'Q1'), town('B', 'Q2'), town('C', 'Q3'), town('D', 'Q4')];
    const signals = new Map([
      ['Q1', { languages: 3, wikivoyage: true }],
      ['Q2', { languages: 20, wikivoyage: false }],
      ['Q3', { languages: 4, wikivoyage: false }],
      ['Q4', { languages: 9, wikivoyage: false }],
    ]);
    expect(chooseCities(towns, signals).map((t) => t.name)).toEqual(['A', 'B', 'D']);
  });

  it('keeps at most the limit', () => {
    const towns = Array.from({ length: 20 }, (_, i) => town(`T${i}`, `Q${i}`));
    const signals = new Map(towns.map((t, i) => [t.wikidata, { languages: i, wikivoyage: true }]));
    const out = chooseCities(towns, signals, 12);
    expect(out).toHaveLength(12);
    expect(out[0].name).toBe('T19');
  });
});

import { parseGuideCities } from '../../integrations/place-lookup/place-lookup.service';
import { townKey, withGuideCities } from './state-cities';

describe('state travel-guide cities', () => {
  // Shaped like Wikivoyage's Uttarakhand and Rajasthan pages.
  const wikitext = `==Regions==
* [[Garhwal]]
==Cities==
[[Image:Rishikesh.jpg|right|thumb|The Ganges flowing through Rishikesh]]
Here are nine of the most notable cities.
* {{marker|type=city|zoom=15
| name=[[Dehradun]]
 |lat=30.32295 | long=78.03168
| image=
|wikidata=Q199528}} &mdash; the winter capital
<!-- capital top, the rest in alphabetic order -->

* {{marker|type=city|zoom=15
| name=[[Mussoorie]] | alt=The Queen of Hills
| lat=30.45| long=78.08
|wikidata=Q668395}} &mdash; famous hill station
* [[Udaipur (Rajasthan)|Udaipur]] — city of lakes
* {{marker|type=city|name=Mount Abu|lat=24.59|long=72.71}} — the state's only hill station
* [[Dehradun]] — listed twice
==Other destinations ==
* {{marker|type=other|name=[[Corbett National Park]]}} — oldest national park
`;

  it('reads the Cities list in the guide order, with point and Wikidata when given', () => {
    expect(parseGuideCities(wikitext)).toEqual([
      { name: 'Dehradun', latitude: 30.32295, longitude: 78.03168, wikidata: 'Q199528' },
      { name: 'Mussoorie', latitude: 30.45, longitude: 78.08, wikidata: 'Q668395' },
      { name: 'Udaipur', latitude: null, longitude: null, wikidata: null },
      { name: 'Mount Abu', latitude: 24.59, longitude: 72.71, wikidata: null },
    ]);
  });

  it('finds nothing without a Cities heading', () => {
    expect(parseGuideCities('==See==\n* [[Fort]]')).toEqual([]);
  });

  it('puts the guide cities first, then fills with the ranked towns, each once', () => {
    const t = (name: string, wikidata: string | null) => ({ placeId: `p-${name}`, name, latitude: 0, longitude: 0, wikidata });
    const guide = [t('Udaipur', 'Q1'), t('Jaisalmer', 'Q2')];
    const ranked = [t('Jaipur', 'Q3'), t('Udaipur', 'Q1'), t('Tonk', 'Q4'), t('Nagaur', 'Q5')];
    expect(withGuideCities(guide, ranked, 4).map((x) => x.name)).toEqual(['Udaipur', 'Jaisalmer', 'Jaipur', 'Tonk']);
  });

  it('compares town names loosely', () => {
    expect(townKey('Udaipur (Rajasthan)')).toBe('udaipur');
    expect(townKey('  Mount-Abu ')).toBe('mount abu');
    expect(townKey('Bhubaneśvar')).toBe('bhubanesvar');
  });
});
