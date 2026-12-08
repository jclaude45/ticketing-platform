'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { Field, RaceNav, SelectField, inputClass } from '@/components/races/race-ui';
import { apiError, racesApi, type RaceField, type RaceFieldType, type RaceSettings } from '@/lib/races';
import { DEFAULT_TIME_ZONE, isoToWall, wallToIso } from '@/lib/timezone';
import { useEvent } from '@/hooks/useEvents';
import { cn } from '@/lib/utils';

const FIELD_TYPES: Record<RaceFieldType, string> = {
  CHOICE: 'Liste de choix', TEXT: 'Texte libre', YESNO: 'Oui / Non', DATE: 'Date', FILE: 'Fichier (PDF, photo)',
};
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

/** Draft of the rules: dates as the event's wall clock, amounts as typed */
interface Draft {
  certificateRequired: boolean; certificateDeadline: string;
  transfer: boolean; transferDeadline: string; transferFee: string;
  deferral: boolean; deferralDeadline: string; deferralFee: string;
  refundPolicy: string; refundDeadline: string; rules: string;
  tshirtSizes: string; maxFreePerOrder: string; customFields: RaceField[];
}

const toDraft = (s: RaceSettings, tz: string): Draft => ({
  certificateRequired: s.certificateRequired, certificateDeadline: isoToWall(s.certificateDeadline, tz),
  transfer: !!s.transferDeadline, transferDeadline: isoToWall(s.transferDeadline, tz), transferFee: s.transferFee == null ? '' : String(s.transferFee),
  deferral: !!s.deferralDeadline, deferralDeadline: isoToWall(s.deferralDeadline, tz), deferralFee: s.deferralFee == null ? '' : String(s.deferralFee),
  refundPolicy: s.refundPolicy ?? '', refundDeadline: isoToWall(s.refundDeadline, tz), rules: s.rules ?? '',
  tshirtSizes: s.tshirtSizes.join(', '), maxFreePerOrder: String(s.maxFreePerOrder), customFields: s.customFields ?? [],
});

/** Rules of a « Course » shown before buying, and the organizer's questions */
export default function RaceSettingsPage() {
  const { id: eventId } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { data: event } = useEvent(eventId);
  const tz = event?.timeZone ?? DEFAULT_TIME_ZONE;
  const { data, isLoading } = useQuery({ queryKey: ['race-setup', eventId], queryFn: () => racesApi.setup(eventId) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (data && !dirty) setDraft(toDraft(data.settings, tz));
  }, [data, dirty, tz]);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const when = (v: string) => (v ? wallToIso(v, tz) : null);
      const amount = (v: string) => (v === '' ? null : Number(v));
      return racesApi.saveSettings(eventId, {
        certificateRequired: d.certificateRequired,
        certificateDeadline: d.certificateRequired ? when(d.certificateDeadline) : null,
        transferDeadline: d.transfer ? when(d.transferDeadline) : null,
        transferFee: d.transfer ? amount(d.transferFee) : null,
        deferralDeadline: d.deferral ? when(d.deferralDeadline) : null,
        deferralFee: d.deferral ? amount(d.deferralFee) : null,
        refundPolicy: d.refundPolicy.trim() || null,
        refundDeadline: when(d.refundDeadline),
        rules: d.rules.trim() || null,
        tshirtSizes: d.tshirtSizes.split(',').map(s => s.trim()).filter(Boolean),
        maxFreePerOrder: Number(d.maxFreePerOrder) || 10,
        customFields: d.customFields.map(f => ({
          ...f,
          help: f.help?.trim() || null,
          options: f.type === 'CHOICE' ? f.options?.map(o => ({ ...o, limit: o.limit || null })) : undefined,
        })),
      });
    },
    onSuccess: () => {
      toast.success('Réglages enregistrés');
      setDirty(false);
      qc.invalidateQueries({ queryKey: ['race-setup', eventId] });
    },
    onError: (err) => toast.error(apiError(err, 'Enregistrement impossible')),
  });

  if (isLoading || !draft) {
    return (
      <div className="space-y-6">
        <PageHeader title="Réglages de la course" description="Ce que les coureurs voient avant de s'inscrire" />
        <RaceNav eventId={eventId} />
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      </div>
    );
  }

  const update = (patch: Partial<Draft>) => { setDraft({ ...draft, ...patch }); setDirty(true); };
  const fields = draft.customFields;
  const setField = (i: number, patch: Partial<RaceField>) => update({ customFields: fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const move = (i: number, by: number) => {
    const next = [...fields];
    const [f] = next.splice(i, 1);
    next.splice(i + by, 0, f);
    update({ customFields: next });
  };
  const races = data?.races ?? [];
  const currency = data?.currency ?? 'USD';

  const toggle = (checked: boolean, onChange: (v: boolean) => void, label: string) => (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-black dark:text-white">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-4 w-4 accent-black" />
      {label}
    </label>
  );

  return (
    <form className="space-y-6 pb-24" onSubmit={e => { e.preventDefault(); save.mutate(draft); }}>
      <PageHeader title="Réglages de la course" description="Ce que les coureurs voient avant de s'inscrire, et les questions de votre formulaire" />
      <RaceNav eventId={eventId} />

      <section className="space-y-4 border-b border-gray-200 pb-6 dark:border-gray-800">
        <h2 className="text-lg font-bold text-black dark:text-white">Certificat médical</h2>
        {toggle(draft.certificateRequired, v => update({ certificateRequired: v }), 'Exiger un certificat médical')}
        {draft.certificateRequired && (
          <Field label="Date limite de dépôt" hint="Relances automatiques 14 et 7 jours avant. Sans certificat validé, le dossard n'est pas remis." className="max-w-xs">
            <input type="datetime-local" value={draft.certificateDeadline} onChange={e => update({ certificateDeadline: e.target.value })} className={inputClass} />
          </Field>
        )}
      </section>

      <section className="grid gap-6 border-b border-gray-200 pb-6 md:grid-cols-2 dark:border-gray-800">
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-black dark:text-white">Transfert de dossard</h2>
          {toggle(draft.transfer, v => update({ transfer: v }), 'Autoriser le transfert à un autre coureur')}
          {draft.transfer && (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Jusqu'au" required><input type="datetime-local" required value={draft.transferDeadline} onChange={e => update({ transferDeadline: e.target.value })} className={inputClass} /></Field>
              <Field label={`Frais (${currency})`} hint="Payés par le repreneur"><input type="number" min="0" step={currency === 'CDF' ? '1' : '0.01'} value={draft.transferFee} onChange={e => update({ transferFee: e.target.value })} placeholder="0" className={inputClass} /></Field>
            </div>
          )}
        </div>
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-black dark:text-white">Report</h2>
          {toggle(draft.deferral, v => update({ deferral: v }), 'Autoriser le report (blessure, raison médicale, grossesse)')}
          {draft.deferral && (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Jusqu'au" required><input type="datetime-local" required value={draft.deferralDeadline} onChange={e => update({ deferralDeadline: e.target.value })} className={inputClass} /></Field>
              <Field label={`Frais (${currency})`}><input type="number" min="0" step={currency === 'CDF' ? '1' : '0.01'} value={draft.deferralFee} onChange={e => update({ deferralFee: e.target.value })} placeholder="0" className={inputClass} /></Field>
            </div>
          )}
        </div>
      </section>

      <section className="grid gap-6 border-b border-gray-200 pb-6 md:grid-cols-2 dark:border-gray-800">
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-black dark:text-white">Remboursement</h2>
          <Field label="Règle affichée aux coureurs" hint="Vous déclenchez vous-même les remboursements, coureur par coureur, depuis sa fiche.">
            <textarea rows={3} value={draft.refundPolicy} onChange={e => update({ refundPolicy: e.target.value })} maxLength={2000} placeholder="Ex. : remboursement de 80 % jusqu'au 30 avril, aucun ensuite." className={cn(inputClass, 'resize-none')} />
          </Field>
          <Field label="Jusqu'au" className="max-w-xs"><input type="datetime-local" value={draft.refundDeadline} onChange={e => update({ refundDeadline: e.target.value })} className={inputClass} /></Field>
        </div>
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-black dark:text-white">Règlement</h2>
          <Field label="Texte ou lien que chaque coureur accepte">
            <textarea rows={5} value={draft.rules} onChange={e => update({ rules: e.target.value })} maxLength={5000} className={cn(inputClass, 'resize-none')} />
          </Field>
        </div>
      </section>

      <section className="grid gap-4 border-b border-gray-200 pb-6 sm:grid-cols-2 dark:border-gray-800">
        <Field label="Tailles de t-shirt" hint="Séparées par des virgules ; vide = pas de t-shirt">
          <input value={draft.tshirtSizes} onChange={e => update({ tshirtSizes: e.target.value })} placeholder="XS, S, M, L, XL, XXL" className={inputClass} />
        </Field>
        <Field label="Inscriptions gratuites par commande" hint="Pour un club ou une famille, sur les épreuves gratuites">
          <input type="number" min="1" max="500" value={draft.maxFreePerOrder} onChange={e => update({ maxFreePerOrder: e.target.value })} className={inputClass} />
        </Field>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-black dark:text-white">Questions du formulaire</h2>
          <p className="text-sm text-gray-500">
            En plus de la fiche coureur (nom, naissance, sexe, nationalité, contacts, contact d'urgence, club, t-shirt). Les fichiers sont déposés après l'inscription.
          </p>
        </div>
        {fields.map((f, i) => (
          <div key={f.id} className="space-y-3 rounded-xl border border-gray-200 p-4 dark:border-gray-800">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
              <Field label="Question"><input value={f.label} onChange={e => setField(i, { label: e.target.value })} required maxLength={120} className={inputClass} /></Field>
              <Field label="Type">
                <SelectField value={f.type} onChange={v => setField(i, { type: v as RaceFieldType, options: v === 'CHOICE' ? f.options ?? [{ id: newId(), label: 'Choix 1' }] : undefined })}>
                  {Object.entries(FIELD_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </SelectField>
              </Field>
              <div className="flex gap-1 pb-1">
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-full p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-30 dark:hover:bg-gray-800" aria-label="Monter"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" disabled={i === fields.length - 1} onClick={() => move(i, 1)} className="rounded-full p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-30 dark:hover:bg-gray-800" aria-label="Descendre"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => update({ customFields: fields.filter((_, j) => j !== i) })} className="rounded-full p-2 text-gray-500 hover:bg-gray-100 hover:text-red-600 dark:hover:bg-gray-800" aria-label="Supprimer la question"><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
            {f.type === 'CHOICE' && (
              <div className="space-y-2">
                {(f.options ?? []).map((o, j) => (
                  <div key={o.id} className="flex gap-2">
                    <input value={o.label} onChange={e => setField(i, { options: f.options!.map((x, k) => (k === j ? { ...x, label: e.target.value } : x)) })} required maxLength={80} className={inputClass} />
                    <input type="number" min="1" value={o.limit ?? ''} onChange={e => setField(i, { options: f.options!.map((x, k) => (k === j ? { ...x, limit: e.target.value ? Number(e.target.value) : null } : x)) })} placeholder="Places" title="Places de ce choix (vide = sans limite)" className={cn(inputClass, 'w-28')} />
                    <button type="button" disabled={(f.options ?? []).length === 1} onClick={() => setField(i, { options: f.options!.filter((_, k) => k !== j) })} className="rounded-full p-2 text-gray-400 hover:text-red-600 disabled:opacity-30" aria-label="Retirer ce choix"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setField(i, { options: [...(f.options ?? []), { id: newId(), label: `Choix ${(f.options?.length ?? 0) + 1}` }] })} className="text-sm font-medium underline-offset-4 hover:underline">+ Ajouter un choix</button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              {toggle(f.required, v => setField(i, { required: v }), 'Obligatoire')}
              {races.length > 1 && (
                <span className="flex flex-wrap items-center gap-2 text-gray-500">
                  Posée sur :
                  {races.map(r => {
                    const on = !f.templateIds?.length || f.templateIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          const current = f.templateIds?.length ? f.templateIds : races.map(x => x.id);
                          const next = on ? current.filter(x => x !== r.id) : [...current, r.id];
                          setField(i, { templateIds: next.length === races.length || next.length === 0 ? [] : next });
                        }}
                        className={cn('rounded-full px-3 py-1 text-xs font-medium', on ? 'bg-black text-white dark:bg-white dark:text-black' : 'border border-gray-200 dark:border-gray-700')}
                      >
                        {r.name}
                      </button>
                    );
                  })}
                </span>
              )}
            </div>
          </div>
        ))}
        {fields.length < 30 && (
          <button type="button" onClick={() => update({ customFields: [...fields, { id: newId(), type: 'TEXT', label: '', required: false }] })} className="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline">
            <Plus className="h-4 w-4" /> Ajouter une question
          </button>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
        <div className="mx-auto flex max-w-5xl items-center justify-end gap-3">
          <span className="text-sm text-gray-500">{dirty ? 'Modifications non enregistrées' : 'Tout est enregistré'}</span>
          <button type="submit" disabled={!dirty || save.isPending} className="btn-primary h-11 gap-2">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Enregistrer
          </button>
        </div>
      </div>
    </form>
  );
}
