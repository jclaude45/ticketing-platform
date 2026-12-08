import { eventMonth, inBand, searchRaces } from './race-search';

// Example data: the marathon of the seed (4 races), a 10 km trail, a Lubumbashi semi, a night race
const kin = 'Africa/Kinshasa';
const events = [
  { id: 'marathon', city: 'Kinshasa', startDate: new Date('2027-06-13T04:00:00Z'), timeZone: kin,
    races: [{ distanceKm: 42.195, surface: 'ROAD' }, { distanceKm: 21.1, surface: 'ROAD' }, { distanceKm: 10, surface: 'ROAD' }, { distanceKm: 5, surface: 'ROAD' }] },
  { id: 'trail', city: 'kinshasa ', startDate: new Date('2027-05-02T05:00:00Z'), timeZone: kin, races: [{ distanceKm: 12, surface: 'TRAIL' }] },
  { id: 'semi-lubum', city: 'Lubumbashi', startDate: new Date('2027-06-20T05:00:00Z'), timeZone: 'Africa/Lubumbashi', races: [{ distanceKm: 21.0975, surface: 'MIXED' }] },
  // 00:30 in Kinshasa on 1 June is still 31 May in UTC: the race is in June where it is run
  { id: 'nocturne', city: 'Kinshasa', startDate: new Date('2027-05-31T23:30:00Z'), timeZone: kin, races: [{ distanceKm: 50, surface: 'ROAD' }] },
];
const ids = (f: any) => searchRaces(events, f).results.map((e) => e.id);

describe('« Courses » filters on the example data', () => {
  it('distance: an event matches through any of its races', () => {
    expect(ids({ distance: '42' })).toEqual(['marathon']);
    expect(ids({ distance: '21' })).toEqual(['marathon', 'semi-lubum']);
    expect(ids({ distance: '10' })).toEqual(['trail', 'marathon']);
    expect(ids({ distance: '5' })).toEqual(['marathon']);
    expect(ids({ distance: 'ultra' })).toEqual(['nocturne']);
  });

  it('distance and surface hold on the same race', () => {
    expect(ids({ surface: 'TRAIL' })).toEqual(['trail']);
    expect(ids({ distance: '10', surface: 'ROAD' })).toEqual(['marathon']);
    expect(ids({ distance: '42', surface: 'TRAIL' })).toEqual([]);
  });

  it('month in the race\'s own time zone, city whatever its case and spaces, sorted by date', () => {
    expect(ids({ month: '2027-05' })).toEqual(['trail']);
    expect(ids({ month: '2027-06' })).toEqual(['nocturne', 'marathon', 'semi-lubum']);
    expect(eventMonth(events[3])).toBe('2027-06');
    expect(ids({ city: 'KINSHASA' })).toEqual(['trail', 'nocturne', 'marathon']);
    expect(ids({ city: 'Kinshasa', distance: '10' })).toEqual(['trail', 'marathon']);
  });

  it('favourites only, and the choices of the filters', () => {
    expect(ids({ ids: ['semi-lubum', 'trail'] })).toEqual(['trail', 'semi-lubum']);
    const { cities, months } = searchRaces(events, {});
    expect(cities).toEqual(['Kinshasa', 'Lubumbashi']);
    expect(months).toEqual(['2027-05', '2027-06']);
  });

  it('bands meet without gap nor overlap', () => {
    expect([inBand(7.5, '5'), inBand(7.5, '10'), inBand(15, '10'), inBand(15.01, '21'), inBand(43.5, '42'), inBand(43.6, 'ultra')])
      .toEqual([true, false, true, true, true, true]);
  });
});

import { priceSummary } from './races.service';

describe('price on the race cards', () => {
  it('shows the cheapest paid race, says when one is free, and « free » only when all are', () => {
    expect(priceSummary([40, 25, 15, 0])).toEqual({ minPrice: 15, freeRace: true });
    expect(priceSummary([0, 0])).toEqual({ minPrice: 0, freeRace: true });
    expect(priceSummary([])).toEqual({ minPrice: null, freeRace: false });
  });
});
