import { readFileSync } from 'fs';
import { join } from 'path';
import { communeOf, defaultCategory, normalizeName, normalizePhone, searchScore, similarity } from './places.core';
import { ExistingPlace, HIDDEN_BY_IMPORT, SourceRecord, planImport } from './places.import';

const AREA = { south: -4.75, west: 15.05, north: -4.2, east: 16.0 };
const NOW = new Date('2026-12-27T12:00:00Z');
const mapping = new Map<string, string | null>();

/** A point `meters` north of the reference point (Gombe) */
const north = (meters: number) => -4.305 + meters / 111320;
const rec = (o: Partial<SourceRecord>): SourceRecord => ({
  source: 'overture', sourceId: Math.random().toString(36).slice(2), name: 'Chez Ntemba', sourceCategory: 'night_club',
  latitude: north(0), longitude: 15.305, confidence: 0.9, updatedAt: '2026-12-01T00:00:00Z', license: 'CDLA-Permissive-2.0', raw: {},
  ...o,
});
const place = (o: Partial<ExistingPlace>): ExistingPlace => ({
  id: 'p1', name: 'Chez Ntemba', category: 'lounge', latitude: north(0), longitude: 15.305, address: null, commune: 'Gombe',
  phone: null, website: null, socials: null, status: 'ACTIVE', partner: false, lockedFields: [], hiddenById: null, hiddenReason: null,
  sources: [{ source: 'overture', sourceId: 'o1', missedImports: 0 }],
  ...o,
});
const plan = (records: SourceRecord[], existing: ExistingPlace[] = []) => planImport(records, existing, mapping, AREA, NOW);

describe('places: names, phones, communes', () => {
  it('normalizes accents and case', () => {
    expect(normalizeName('  Hôtel  MEMLING ! ')).toBe('hotel memling');
  });
  it('finds a place despite a typo or missing accents', () => {
    expect(searchScore('ntemva', 'Chez Ntemba')).toBeGreaterThanOrEqual(0.45);
    expect(searchScore('beatrice', 'Béatrice Hotel')).toBe(1);
    expect(searchScore('pullman', 'Stade des Martyrs')).toBeLessThan(0.45);
  });
  it('writes Congolese numbers +243', () => {
    expect(normalizePhone('081 234 5678')).toBe('+243812345678');
    expect(normalizePhone('00243 81 234 5678')).toBe('+243812345678');
    expect(normalizePhone('+33 6 12 34 56 78')).toBeNull();
  });
  it('takes the commune a source names, else the nearest centre', () => {
    expect(communeOf(-4.3, 15.3, 'Kinshasa - Gombe')).toBe('Gombe');
    expect(communeOf(-4.3, 15.3, 'Bandal')).toBe('Bandalungwa');
    expect(communeOf(-4.385, 15.41, 'Kinshasa')).toBe('Masina');
  });
  it('maps the sources\' categories to ZAYA ones', () => {
    expect(defaultCategory('overture', 'night_club')).toBe('lounge');
    expect(defaultCategory('fsq_os', 'Dining and Drinking > Bar > Cocktail Bar')).toBe('bar');
    expect(defaultCategory('overture', 'river')).toBeNull();
    expect(defaultCategory('overture', 'dentist')).toBeNull();
  });
});

describe('places import: duplicates (brief, section 12)', () => {
  it('merges the same name 30 m apart', () => {
    const r = plan([rec({ source: 'overture' }), rec({ source: 'fsq_os', sourceCategory: 'Nightlife Spot > Night Club', latitude: north(30) })]);
    expect(r.plan.creates).toHaveLength(1);
    expect(r.plan.sources).toHaveLength(2);
  });
  it('keeps the same name 200 m apart as two places', () => {
    const r = plan([rec({}), rec({ latitude: north(200) })]);
    expect(r.plan.creates).toHaveLength(2);
  });
  it('keeps two different names in the same building as two places', () => {
    const r = plan([rec({ name: 'Chez Ntemba' }), rec({ name: 'Mama Colonel', sourceCategory: 'restaurant', latitude: north(5) })]);
    expect(r.plan.creates).toHaveLength(2);
  });
  it('joins a new source to the place already in the base', () => {
    const r = plan([rec({ source: 'fsq_os', sourceId: 'f1', sourceCategory: 'Nightlife Spot > Night Club', latitude: north(20) })], [place({})]);
    expect(r.plan.creates).toHaveLength(0);
    expect(r.plan.sources[0]).toMatchObject({ placeId: 'p1', source: 'fsq_os' });
  });
});

describe('places import: rules', () => {
  it('leaves out closed places, low confidence and places outside ZAYA\'s categories', () => {
    const r = plan([rec({ closed: true }), rec({ confidence: 0.2 }), rec({ sourceCategory: 'dentist' }), rec({ name: '' })]);
    expect(r.plan.creates).toHaveLength(0);
    expect(r.report.leftOut).toMatchObject({ 'fermé': 1, 'confiance trop basse': 1, 'hors catégorie ZAYA': 1, 'sans nom': 1 });
  });
  it('keeps a record older than 24 months only when another source confirms the place', () => {
    const old = '2023-01-01T00:00:00Z';
    expect(plan([rec({ updatedAt: old })]).plan.creates).toHaveLength(0);
    const confirmed = plan([rec({ updatedAt: old }), rec({ source: 'fsq_os', sourceCategory: 'Nightlife Spot > Night Club' })]);
    expect(confirmed.plan.creates).toHaveLength(1);
    expect(confirmed.plan.sources).toHaveLength(2);
  });
  it('never overwrites a field the team corrected (préséance)', () => {
    const existing = place({ name: 'Chez Ntemba (Matonge)', phone: '+243810000000', lockedFields: ['name', 'phone'] });
    const r = plan([rec({ sourceId: 'o1', name: 'Ntemba', phone: '0820000000', address: 'Av. Kanda-Kanda' })], [existing]);
    expect(r.plan.updates).toHaveLength(1);
    expect(r.plan.updates[0].after).toEqual({ address: 'Av. Kanda-Kanda' });
  });
  it('never changes a partner place\'s fields', () => {
    const r = plan([rec({ sourceId: 'o1', name: 'Autre nom', address: 'x' })], [place({ partner: true })]);
    expect(r.plan.updates).toHaveLength(0);
  });
  it('hides a place absent from two imports in a row, not after one', () => {
    const other = rec({ sourceId: 'o9', name: 'Autre', latitude: north(5000) });
    expect(plan([other], [place({})]).plan.hides).toEqual([]);
    const twice = place({ sources: [{ source: 'overture', sourceId: 'o1', missedImports: 1 }] });
    expect(plan([other], [twice]).plan.hides).toEqual(['p1']);
    // A place the team hid by hand is not touched; one only hidden by imports comes back
    const back = place({ status: 'HIDDEN', hiddenReason: HIDDEN_BY_IMPORT, sources: [{ source: 'overture', sourceId: 'o1', missedImports: 2 }] });
    expect(plan([rec({ sourceId: 'o1' })], [back]).plan.unhides).toEqual(['p1']);
    const byTeam = place({ status: 'HIDDEN', hiddenById: 'u1', hiddenReason: 'Doublon' });
    expect(plan([rec({ sourceId: 'o1' })], [byTeam]).plan.unhides).toEqual([]);
  });
  it('does not count a miss for a source missing from the import', () => {
    const r = plan([rec({ source: 'fsq_os', sourceId: 'f9', name: 'Autre', sourceCategory: 'Bar', latitude: north(5000) })], [place({})]);
    expect(r.plan.missed).toEqual([]);
  });
  it('waits for validation on the first import and beyond 20 % of change', () => {
    expect(plan([rec({})]).needsReview).toBe(true);
    const many = Array.from({ length: 10 }, (_, i) => place({ id: `p${i}`, latitude: north(i * 1000), sources: [{ source: 'overture', sourceId: `o${i}`, missedImports: 0 }] }));
    const same = many.map((p, i) => rec({ sourceId: `o${i}`, latitude: p.latitude }));
    expect(plan(same, many).needsReview).toBe(false);
    const more = [...same, ...[1, 2, 3].map((i) => rec({ name: `Nouveau ${i}`, latitude: north(-20000 - i * 1000) }))];
    expect(plan(more, many).needsReview).toBe(true);
  });
});

describe('licences (brief, section 12)', () => {
  it('stores nothing from Google but the place_id', () => {
    const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');
    const googleFields = schema
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => !l.startsWith('//') && /^\w+\s/.test(l))
      .map((l) => l.split(/\s+/)[0])
      .filter((f) => /google/i.test(f));
    expect(googleFields).toEqual(['googlePlaceId']);
  });
  it('similarity is symmetric and 1 for the same name', () => {
    expect(similarity('Stade des Martyrs', 'stade des martyrs')).toBe(1);
    expect(similarity('a b', 'b a')).toBeCloseTo(similarity('b a', 'a b'));
  });
});
