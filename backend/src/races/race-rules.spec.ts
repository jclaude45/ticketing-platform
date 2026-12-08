import { BadRequestException } from '@nestjs/common';
import { activeTier, checkBibRange, checkTiers, nextTier } from './race-rules';

const d = (s: string) => new Date(s);
const earlyBird = { label: 'Early bird', amount: 20, startsAt: d('2027-01-01T00:00:00Z'), endsAt: d('2027-02-01T00:00:00Z') };
const normal = { label: 'Normal', amount: 30, startsAt: d('2027-02-01T00:00:00Z'), endsAt: d('2027-03-14T06:00:00Z') };
const raceStart = d('2027-03-14T06:00:00Z');

describe('race price tiers', () => {
  it('changes the price by itself at the end of a tier', () => {
    const tiers = [normal, earlyBird];
    expect(activeTier(tiers, d('2027-01-31T23:59:59Z'))?.label).toBe('Early bird');
    expect(activeTier(tiers, d('2027-02-01T00:00:00Z'))?.label).toBe('Normal');
    expect(nextTier(tiers, d('2027-01-15T00:00:00Z'))?.label).toBe('Normal');
  });

  it('has no price before the first tier nor once the last one is over', () => {
    expect(activeTier([earlyBird, normal], d('2026-12-31T23:59:59Z'))).toBeNull();
    expect(activeTier([earlyBird, normal], raceStart)).toBeNull();
  });

  it('accepts a free tier', () => {
    expect(checkTiers([{ ...earlyBird, amount: 0 }], raceStart, 'USD')[0].amount).toBe(0);
  });

  it('refuses overlapping tiers, a tier ending after the start, and bad amounts', () => {
    expect(() => checkTiers([earlyBird, { ...normal, startsAt: d('2027-01-20T00:00:00Z') }], raceStart, 'USD')).toThrow(/chevauchent/);
    expect(() => checkTiers([{ ...normal, endsAt: d('2027-03-15T00:00:00Z') }], raceStart, 'USD')).toThrow(/départ/);
    expect(() => checkTiers([{ ...normal, endsAt: normal.startsAt }], raceStart, 'USD')).toThrow(/après le début/);
    expect(() => checkTiers([{ ...normal, amount: 12.5 }], raceStart, 'CDF')).toThrow(/francs entiers/);
    expect(checkTiers([{ ...normal, amount: 0.1 }], raceStart, 'USD')[0].amount).toBe(0.1);
    expect(() => checkTiers([], raceStart, 'USD')).toThrow(BadRequestException);
  });
});

describe('bib ranges', () => {
  const marathon = { id: 'm', name: 'Marathon', bibStart: 1, bibEnd: 999 };

  it('needs as many bibs as places', () => {
    expect(() => checkBibRange({ name: '10 km', bibStart: 1000, bibEnd: 1099 }, 200, [marathon])).toThrow(/100 dossards pour 200 places/);
    expect(() => checkBibRange({ name: '10 km', bibStart: 1000, bibEnd: 1199 }, 200, [marathon])).not.toThrow();
  });

  it('keeps the races of an event apart, a race may keep its own range', () => {
    expect(() => checkBibRange({ name: '10 km', bibStart: 900, bibEnd: 1200 }, 200, [marathon])).toThrow(/Marathon/);
    expect(() => checkBibRange({ ...marathon }, 500, [marathon])).not.toThrow();
  });
});
