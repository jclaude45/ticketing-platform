import { BadRequestException } from '@nestjs/common';

/**
 * Rules of a « Course » event that do not need the database: the price tier active at a
 * moment, the checks on a race's tiers and on the bib ranges of an event's races.
 */

export interface TierLike {
  label: string;
  amount: number;
  startsAt: Date;
  endsAt: Date;
}

/** The tier whose dates hold `at` (start included, end excluded); none = registrations closed */
export function activeTier<T extends TierLike>(tiers: T[], at: Date): T | null {
  return tiers.find((t) => t.startsAt <= at && at < t.endsAt) ?? null;
}

/** The next tier to start after `at` (shown as « tarif suivant » or « ouverture le ») */
export function nextTier<T extends TierLike>(tiers: T[], at: Date): T | null {
  return [...tiers].filter((t) => t.startsAt > at).sort((a, b) => +a.startsAt - +b.startsAt)[0] ?? null;
}

/**
 * Checks a race's tiers: dated, in order, never overlapping (so one price at a time), ending
 * by the start of the race, with amounts the currency can hold (whole francs for CDF).
 * Returns them sorted by start.
 */
export function checkTiers<T extends TierLike>(tiers: T[], raceStart: Date, currency: string, timeZone = 'Africa/Kinshasa'): T[] {
  const at = (d: Date) => d.toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone });
  if (!tiers.length) throw new BadRequestException('Ajoutez au moins un tarif');
  if (tiers.length > 10) throw new BadRequestException('10 tarifs au plus par épreuve');
  const sorted = [...tiers].sort((a, b) => +a.startsAt - +b.startsAt);
  sorted.forEach((t, i) => {
    const name = `Tarif « ${t.label} »`;
    if (!(t.startsAt < t.endsAt)) throw new BadRequestException(`${name} : la fin doit venir après le début`);
    if (t.endsAt > raceStart) {
      throw new BadRequestException(`${name} : il se termine le ${at(t.endsAt)}, après le départ de l'épreuve (le ${at(raceStart)}). Avancez sa date de fin au départ au plus tard.`);
    }
    if (!Number.isFinite(t.amount) || t.amount < 0) throw new BadRequestException(`${name} : montant invalide`);
    const cents = t.amount * 100;
    if (currency === 'CDF' ? !Number.isInteger(t.amount) : Math.abs(Math.round(cents) - cents) > 1e-6) {
      throw new BadRequestException(`${name} : ${currency === 'CDF' ? 'montant en francs entiers' : '2 décimales au plus'}`);
    }
    const prev = sorted[i - 1];
    if (prev && t.startsAt < prev.endsAt) {
      throw new BadRequestException(`Les tarifs « ${prev.label} » et « ${t.label} » se chevauchent : un seul prix à la fois`);
    }
  });
  return sorted;
}

export interface BibRange {
  id?: string;
  name: string;
  bibStart: number;
  bibEnd: number;
}

/**
 * A race's bib range: wide enough for its places, and apart from the other races of the
 * event (a number is read on the runner's chest, whatever their race).
 */
export function checkBibRange(range: BibRange, capacity: number, others: BibRange[]) {
  if (!Number.isInteger(range.bibStart) || !Number.isInteger(range.bibEnd) || range.bibStart < 1 || range.bibEnd < range.bibStart) {
    throw new BadRequestException('Plage de dossards invalide : du plus petit au plus grand numéro, à partir de 1');
  }
  const size = range.bibEnd - range.bibStart + 1;
  if (size < capacity) {
    throw new BadRequestException(`La plage ${range.bibStart}–${range.bibEnd} donne ${size} dossards pour ${capacity} places : élargissez-la`);
  }
  const clash = others.find((o) => o.id !== range.id && range.bibStart <= o.bibEnd && o.bibStart <= range.bibEnd);
  if (clash) {
    throw new BadRequestException(`Dossards ${range.bibStart}–${range.bibEnd} : ils croisent ceux de « ${clash.name} » (${clash.bibStart}–${clash.bibEnd})`);
  }
}
