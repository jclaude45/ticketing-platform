/**
 * The « Courses » section: upcoming races filtered by distance, surface, month and city,
 * sorted by date. A race event matches when one of its races has both the distance and the
 * surface asked; the month is the event's start month, in its own time zone.
 */

export const DISTANCE_BANDS = {
  /** 5 km and shorter runs (fun runs, kids) */
  '5': { label: '5 km et moins', min: 0, max: 7.5 },
  '10': { label: '10 km', min: 7.5, max: 15 },
  '21': { label: 'Semi-marathon', min: 15, max: 30 },
  '42': { label: 'Marathon', min: 30, max: 43.5 },
  ultra: { label: 'Ultra', min: 43.5, max: Infinity },
} as const;

export type DistanceBand = keyof typeof DISTANCE_BANDS;

export interface RaceSearch {
  distance?: string;
  surface?: string;
  /** YYYY-MM */
  month?: string;
  city?: string;
  /** Only these events (the visitor's favourites) */
  ids?: string[];
}

export interface SearchableEvent {
  id: string;
  city: string;
  startDate: Date;
  timeZone: string;
  races: { distanceKm: number; surface: string }[];
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** The event's start month where it takes place: 'YYYY-MM' */
export function eventMonth(e: { startDate: Date; timeZone: string }) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: e.timeZone, year: 'numeric', month: '2-digit' }).format(e.startDate).slice(0, 7);
}

export function inBand(km: number, band: string | undefined) {
  const b = band ? DISTANCE_BANDS[band as DistanceBand] : undefined;
  if (!b) return true;
  // Bands are (min, max]: 7.5 km is in « 5 km et moins », 15 km in « 10 km »
  return km <= b.max && (b.min === 0 || km > b.min);
}

export function matchRace(e: SearchableEvent, f: RaceSearch) {
  if (f.ids && !f.ids.includes(e.id)) return false;
  if (f.city && norm(e.city) !== norm(f.city)) return false;
  if (f.month && eventMonth(e) !== f.month) return false;
  return e.races.some((r) => inBand(r.distanceKm, f.distance) && (!f.surface || r.surface === f.surface));
}

/** The matching events, by date; plus the cities and months there are races in (the filters' choices) */
export function searchRaces<T extends SearchableEvent>(events: T[], f: RaceSearch) {
  const results = events.filter((e) => matchRace(e, f)).sort((a, b) => +a.startDate - +b.startDate);
  const cities = [...new Map(events.map((e) => [norm(e.city), e.city.trim()])).values()].sort((a, b) => a.localeCompare(b, 'fr'));
  const months = [...new Set(events.map(eventMonth))].sort();
  return { results, cities, months };
}
