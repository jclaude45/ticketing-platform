'use client';

import { Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { racesApi } from '@/lib/races';
import { wallToIso } from '@/lib/timezone';

/** A race typed in the event form: the essentials; tiers, ages, bibs and course come after */
export interface RaceRow {
  _key: string;
  name: string;
  distanceKm: string;
  /** Wall time of the start; empty = the event's start */
  startAt: string;
  capacity: string;
  price: string;
}

export const newRaceRow = (preset?: { name: string; km: string }): RaceRow => ({
  _key: Math.random().toString(36).slice(2),
  name: preset?.name ?? '',
  distanceKm: preset?.km ?? '',
  startAt: '',
  capacity: '500',
  price: '',
});

const PRESETS = [
  { name: '5 km', km: '5' },
  { name: '10 km', km: '10' },
  { name: 'Semi-marathon', km: '21.0975' },
  { name: 'Marathon', km: '42.195' },
];

export const raceSeats = (rows: RaceRow[]) => rows.reduce((s, r) => s + (Number(r.capacity) || 0), 0);

/** What is missing in the races before the event can be saved (null: all good) */
export function raceRowsProblem(rows: RaceRow[], eventStart: string, eventEnd: string): string | null {
  if (!rows.length) return 'Ajoutez au moins une épreuve';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = r.name.trim() || `l'épreuve ${i + 1}`;
    if (!r.name.trim()) return `Donnez un nom à l'épreuve ${i + 1}`;
    if (!(Number(r.distanceKm) > 0)) return `Distance de « ${n} » manquante`;
    if (!(Number(r.capacity) >= 1)) return `Nombre de places de « ${n} » manquant`;
    if (r.price === '' || Number(r.price) < 0) return `Prix de « ${n} » manquant (0 pour une épreuve gratuite)`;
    const start = r.startAt || eventStart;
    if (start && eventStart && (start < eventStart || (eventEnd && start > eventEnd))) return `Le départ de « ${n} » doit être pendant l'événement`;
  }
  return null;
}

/**
 * Creates the event's races: bibs from 1, each race from the next thousand (1, 1001, 2001…),
 * one tier from now until its start. Returns the names of the races that could not be made.
 */
export async function createRaces(eventId: string, rows: RaceRow[], eventStart: string, timeZone: string) {
  const failed: string[] = [];
  let next = 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const capacity = Number(r.capacity);
    const startAt = wallToIso(r.startAt || eventStart, timeZone);
    const bibStart = next;
    const bibEnd = bibStart + capacity - 1;
    next = Math.ceil((bibEnd + 1) / 1000) * 1000 + 1;
    try {
      await racesApi.createRace(eventId, {
        name: r.name.trim(), distanceKm: Number(r.distanceKm), surface: 'ROAD', startAt, capacity, minAge: null,
        bibStart, bibEnd, position: i,
        priceTiers: [{ label: 'Tarif normal', amount: Number(r.price), startsAt: new Date().toISOString(), endsAt: startAt }],
      } as any);
    } catch {
      failed.push(r.name.trim());
    }
  }
  return failed;
}

export function RaceRowsInput({ rows, onChange, currency, eventStart, inputClass }: {
  rows: RaceRow[];
  onChange: (rows: RaceRow[]) => void;
  currency: string;
  eventStart: string;
  inputClass: string;
}) {
  const update = (key: string, patch: Partial<RaceRow>) => onChange(rows.map(r => (r._key === key ? { ...r, ...patch } : r)));
  const empty = rows.length === 1 && !rows[0].name && !rows[0].distanceKm;

  return (
    <div>
      <p className="mb-2 text-sm font-medium text-black dark:text-gray-200">Épreuves</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">Ajouter :</span>
        {PRESETS.map(p => (
          <button
            key={p.name}
            type="button"
            onClick={() => onChange(empty ? [{ ...rows[0], name: p.name, distanceKm: p.km }] : [...rows, newRaceRow(p)])}
            className="rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-gray-700 hover:border-black dark:border-gray-700 dark:text-gray-300"
          >
            {p.name}
          </button>
        ))}
      </div>
      {rows.map((r, i) => (
        <div key={r._key} className="border-b border-gray-200 py-4 first:border-t dark:border-gray-800">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_110px_minmax(0,1.1fr)] sm:items-end">
            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-xs text-gray-500">Nom de l&apos;épreuve</label>
              <input value={r.name} onChange={e => update(r._key, { name: e.target.value })} maxLength={80} placeholder={i === 0 ? '10 km' : 'Semi-marathon'} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">Distance (km)</label>
              <input type="number" min={0.1} step={0.001} inputMode="decimal" value={r.distanceKm} onChange={e => update(r._key, { distanceKm: e.target.value })} placeholder="10" className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">Départ</label>
              <input type="datetime-local" value={r.startAt || eventStart} onChange={e => update(r._key, { startAt: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[140px_140px_auto] sm:items-end">
            <div>
              <label className="mb-1 block text-xs text-gray-500">Places</label>
              <input type="number" min={1} value={r.capacity} onChange={e => update(r._key, { capacity: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">Prix ({currency})</label>
              <input type="number" min={0} step={currency === 'CDF' ? 1 : 0.01} value={r.price} onChange={e => update(r._key, { price: e.target.value })} placeholder="0 = gratuit" className={inputClass} />
            </div>
            <button
              type="button"
              onClick={() => onChange(rows.filter(x => x._key !== r._key))}
              disabled={rows.length <= 1}
              aria-label="Retirer cette épreuve"
              className={cn('flex h-[50px] w-[50px] items-center justify-center rounded-xl text-gray-400 transition-colors hover:bg-gray-100 hover:text-red-600 disabled:pointer-events-none disabled:opacity-0 dark:hover:bg-gray-700')}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, newRaceRow()])}
        className="mt-3 flex items-center gap-2 rounded-full border border-dashed border-gray-300 px-5 py-2.5 text-sm font-medium text-black transition-colors hover:border-black dark:border-gray-600 dark:text-white"
      >
        <Plus className="h-4 w-4" /> Ajouter une épreuve
      </button>
      <p className="mt-2 text-xs text-gray-500">
        Prix à 0 pour une épreuve gratuite. Après la création, l&apos;onglet « Course » règle le reste : paliers de prix (early bird),
        âge minimum, numéros de dossards, parcours GPX, certificat médical et règlement.
      </p>
    </div>
  );
}

/** Edit form of a « Course »: its races are managed in the Course tab */
export function RaceSummary({ eventId, races, currency }: { eventId: string; races: { id: string; name: string; distanceKm: number; capacity: number }[]; currency: string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-black dark:text-gray-200">Épreuves</p>
      {races.length ? (
        <ul className="divide-y divide-gray-200 border-y border-gray-200 text-sm dark:divide-gray-800 dark:border-gray-800">
          {races.map(r => (
            <li key={r.id} className="flex justify-between py-2.5">
              <span className="font-medium text-black dark:text-white">{r.name}</span>
              <span className="text-gray-500">{r.distanceKm.toLocaleString('fr-FR')} km · {r.capacity.toLocaleString('fr-FR')} places</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-gray-500">Aucune épreuve pour l&apos;instant.</p>}
      <a href={`/dashboard/events/${eventId}/course/epreuves`} className="mt-3 inline-flex items-center gap-2 rounded-full border border-gray-300 px-5 py-2.5 text-sm font-medium text-black hover:border-black dark:border-gray-600 dark:text-white">
        Gérer les épreuves, leurs prix et leurs dossards
      </a>
      <p className="mt-2 text-xs text-gray-500">Les prix sont en {currency}. La capacité de l&apos;événement suit le nombre de places des épreuves.</p>
    </div>
  );
}
