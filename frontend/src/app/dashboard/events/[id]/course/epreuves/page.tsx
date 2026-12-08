'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { money } from '@/components/billing/payout-format';
import { Field, Pill, RaceNav, SelectField, dateFr, inputClass } from '@/components/races/race-ui';
import { apiError, racesApi, SURFACE_LABELS, type Race, type Surface } from '@/lib/races';
import { DEFAULT_TIME_ZONE, isoToWall, wallToIso } from '@/lib/timezone';
import { useEvent } from '@/hooks/useEvents';
import { cn } from '@/lib/utils';

interface TierDraft { label: string; amount: string; startsAt: string; endsAt: string }
interface RaceDraft {
  name: string; distanceKm: string; surface: Surface; startAt: string; capacity: string; minAge: string;
  bibStart: string; bibEnd: string; tiers: TierDraft[];
}

/** The races of a « Course »: places, minimum age, bib range and dated prices */
export default function RacesPage() {
  const { id: eventId } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { data: event } = useEvent(eventId);
  const tz: string = event?.timeZone ?? DEFAULT_TIME_ZONE;
  const { data, isLoading } = useQuery({ queryKey: ['race-setup', eventId], queryFn: () => racesApi.setup(eventId) });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<RaceDraft | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // The form opens below the races: brought into view
  useEffect(() => { if (editing) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [editing]);
  const currency = data?.currency ?? event?.currency ?? 'USD';

  const open = (race: Race | null) => {
    const nextBib = Math.max(0, ...(data?.races ?? []).map(r => r.bibEnd)) + 1;
    const start = race?.startAt ?? event?.startDate ?? new Date().toISOString();
    setEditing(race?.id ?? 'new');
    setDraft(race
      ? {
          name: race.name, distanceKm: String(race.distanceKm), surface: race.surface, startAt: isoToWall(race.startAt, tz),
          capacity: String(race.capacity), minAge: race.minAge == null ? '' : String(race.minAge),
          bibStart: String(race.bibStart), bibEnd: String(race.bibEnd),
          tiers: race.priceTiers.map(t => ({ label: t.label, amount: String(t.amount), startsAt: isoToWall(t.startsAt, tz), endsAt: isoToWall(t.endsAt, tz) })),
        }
      : {
          name: '', distanceKm: '', surface: 'ROAD', startAt: isoToWall(start, tz), capacity: '500', minAge: '',
          bibStart: String(nextBib), bibEnd: String(nextBib + 499),
          tiers: [{ label: 'Tarif normal', amount: '', startsAt: isoToWall(new Date().toISOString(), tz), endsAt: isoToWall(start, tz) }],
        });
  };
  const close = () => { setEditing(null); setDraft(null); };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['race-setup', eventId] });
    qc.invalidateQueries({ queryKey: ['race-dashboard', eventId] });
  };

  const save = useMutation({
    mutationFn: async (d: RaceDraft) => {
      const fields = {
        name: d.name.trim(), distanceKm: Number(d.distanceKm), surface: d.surface, startAt: wallToIso(d.startAt, tz),
        capacity: Number(d.capacity), minAge: d.minAge === '' ? null : Number(d.minAge), bibStart: Number(d.bibStart), bibEnd: Number(d.bibEnd),
      };
      const priceTiers = d.tiers.map(t => ({ label: t.label.trim(), amount: Number(t.amount || 0), startsAt: wallToIso(t.startsAt, tz), endsAt: wallToIso(t.endsAt, tz) }));
      if (editing === 'new') return racesApi.createRace(eventId, { ...fields, priceTiers });
      // Tiers first when the start moves earlier would fail its check: the race goes first, then its tiers
      await racesApi.updateRace(eventId, editing!, fields);
      return racesApi.replaceTiers(eventId, editing!, priceTiers);
    },
    onSuccess: () => { toast.success(editing === 'new' ? 'Épreuve ajoutée' : 'Épreuve enregistrée'); close(); refresh(); },
    onError: (err) => toast.error(apiError(err, 'Enregistrement impossible')),
  });

  const remove = useMutation({
    mutationFn: (raceId: string) => racesApi.deleteRace(eventId, raceId),
    onSuccess: () => { toast.success('Épreuve supprimée'); refresh(); },
    onError: (err) => toast.error(apiError(err, 'Suppression impossible')),
  });

  const set = (patch: Partial<RaceDraft>) => setDraft(d => (d ? { ...d, ...patch } : d));
  const setTier = (i: number, patch: Partial<TierDraft>) => setDraft(d => (d ? { ...d, tiers: d.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) } : d));
  const now = Date.now();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Épreuves"
        description="Distances, places, âge minimum, dossards et tarifs datés de chaque épreuve"
        actions={editing === null ? (
          <button type="button" onClick={() => open(null)} className="btn-primary gap-2"><Plus className="h-4 w-4" /> Ajouter une épreuve</button>
        ) : undefined}
      />
      <RaceNav eventId={eventId} />

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      ) : (
        <div className="space-y-4">
          {(data?.races ?? []).map(r => (editing === r.id ? null : (
            <div key={r.id} className="rounded-[18px] border border-gray-200 p-5 dark:border-gray-800">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lg font-bold text-black dark:text-white">{r.name}</p>
                  <p className="text-sm text-gray-500">
                    {r.distanceKm.toLocaleString('fr-FR')} km · {SURFACE_LABELS[r.surface]} · départ {dateFr(r.startAt, tz)}
                    {r.minAge != null && ` · dès ${r.minAge} ans`}
                  </p>
                  <p className="mt-1 text-sm text-gray-500">
                    <strong className="text-black dark:text-white">{r.taken}</strong> / {r.capacity} places prises · dossards {r.bibStart}–{r.bibEnd}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => open(r)} disabled={editing !== null} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 px-3 text-sm font-medium hover:border-black disabled:opacity-40 dark:border-gray-700">
                    <Pencil className="h-3.5 w-3.5" /> Modifier
                  </button>
                  {r.taken === 0 && (
                    <button
                      type="button"
                      onClick={() => confirm(`Supprimer « ${r.name} » ?`) && remove.mutate(r.id)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-500 hover:border-red-400 hover:text-red-600 dark:border-gray-700"
                      aria-label={`Supprimer ${r.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {r.priceTiers.map(t => {
                  const active = new Date(t.startsAt).getTime() <= now && now < new Date(t.endsAt).getTime();
                  return (
                    <span key={t.id ?? t.label} className={cn('rounded-xl border px-3 py-2 text-sm', active ? 'border-black dark:border-white' : 'border-gray-200 text-gray-500 dark:border-gray-700')}>
                      <span className="font-semibold">{t.label}</span> · {t.amount === 0 ? 'Gratuit' : money(t.amount, currency)}
                      <span className="block text-xs text-gray-500">du {dateFr(t.startsAt, tz, false)} au {dateFr(t.endsAt, tz, false)}</span>
                      {active && <span className="mt-1 block"><Pill cls="bg-black text-white dark:bg-white dark:text-black">En cours</Pill></span>}
                    </span>
                  );
                })}
              </div>
            </div>
          )))}

          {(data?.races ?? []).length === 0 && editing === null && (
            <p className="border-y border-gray-200 py-10 text-center text-sm text-gray-500 dark:border-gray-800">
              Aucune épreuve pour l'instant. Ajoutez par exemple un marathon, un 10 km et un 5 km.
            </p>
          )}

          {draft && (
            <form
              ref={formRef}
              onSubmit={e => { e.preventDefault(); save.mutate(draft); }}
              className="space-y-5 rounded-[18px] border-2 border-black p-5 dark:border-white"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-black dark:text-white">{editing === 'new' ? 'Nouvelle épreuve' : `Modifier « ${draft.name} »`}</h2>
                <button type="button" onClick={close} className="rounded-full p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Fermer"><X className="h-4 w-4" /></button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Nom" required><input value={draft.name} onChange={e => set({ name: e.target.value })} required maxLength={80} placeholder="Marathon" className={inputClass} /></Field>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Distance (km)" required><input value={draft.distanceKm} onChange={e => set({ distanceKm: e.target.value })} required inputMode="decimal" type="number" step="0.001" min="0.1" placeholder="42.195" className={inputClass} /></Field>
                  <Field label="Surface">
                    <SelectField value={draft.surface} onChange={v => set({ surface: v as Surface })}>
                      {Object.entries(SURFACE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </SelectField>
                  </Field>
                </div>
                <Field label="Départ" required hint="Heure locale de l'événement">
                  <input type="datetime-local" value={draft.startAt} onChange={e => set({ startAt: e.target.value })} required className={inputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Places" required><input type="number" min="1" value={draft.capacity} onChange={e => set({ capacity: e.target.value })} required className={inputClass} /></Field>
                  <Field label="Âge minimum" hint="Le jour de la course"><input type="number" min="0" max="100" value={draft.minAge} onChange={e => set({ minAge: e.target.value })} placeholder="Aucun" className={inputClass} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:col-span-2 sm:max-w-md">
                  <Field label="Premier dossard" required><input type="number" min="1" value={draft.bibStart} onChange={e => set({ bibStart: e.target.value })} required className={inputClass} /></Field>
                  <Field label="Dernier dossard" required><input type="number" min="1" value={draft.bibEnd} onChange={e => set({ bibEnd: e.target.value })} required className={inputClass} /></Field>
                </div>
              </div>

              <div>
                <p className="mb-1 text-sm font-medium text-black dark:text-gray-200">Tarifs</p>
                <p className="mb-3 text-xs text-gray-500">
                  Un seul tarif à la fois : le prix change tout seul à la fin d'un tarif. Montant 0 = gratuit. Le dernier tarif finit au plus tard au départ.
                </p>
                <div className="space-y-3">
                  {draft.tiers.map((t, i) => (
                    <div key={i} className="grid gap-3 rounded-xl bg-gray-50 p-3 sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end dark:bg-gray-800/50">
                      <Field label="Libellé"><input value={t.label} onChange={e => setTier(i, { label: e.target.value })} required maxLength={40} placeholder="Early bird" className={inputClass} /></Field>
                      <Field label={`Prix (${currency})`}><input type="number" min="0" step={currency === 'CDF' ? '1' : '0.01'} value={t.amount} onChange={e => setTier(i, { amount: e.target.value })} required placeholder="0" className={inputClass} /></Field>
                      <Field label="Du"><input type="datetime-local" value={t.startsAt} onChange={e => setTier(i, { startsAt: e.target.value })} required className={inputClass} /></Field>
                      <Field label="Au"><input type="datetime-local" value={t.endsAt} onChange={e => setTier(i, { endsAt: e.target.value })} required className={inputClass} /></Field>
                      <button
                        type="button"
                        disabled={draft.tiers.length === 1}
                        onClick={() => set({ tiers: draft.tiers.filter((_, j) => j !== i) })}
                        className="mb-1 inline-flex h-10 w-10 items-center justify-center justify-self-end rounded-full text-gray-400 hover:bg-gray-200 hover:text-red-600 disabled:opacity-30 dark:hover:bg-gray-700"
                        aria-label="Retirer ce tarif"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
                {draft.tiers.length < 10 && (
                  <button
                    type="button"
                    onClick={() => {
                      const last = draft.tiers[draft.tiers.length - 1];
                      set({ tiers: [...draft.tiers, { label: 'Tarif normal', amount: last?.amount ?? '', startsAt: last?.endsAt ?? '', endsAt: draft.startAt }] });
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-black underline-offset-4 hover:underline dark:text-white"
                  >
                    <Plus className="h-4 w-4" /> Ajouter un tarif
                  </button>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={close} className="h-11 rounded-full border border-gray-200 px-5 text-sm font-medium dark:border-gray-700">Annuler</button>
                <button type="submit" disabled={save.isPending} className="btn-primary h-11 gap-2">
                  {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  {editing === 'new' ? "Ajouter l'épreuve" : 'Enregistrer'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
