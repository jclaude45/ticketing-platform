'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Check, ChevronDown, Save, Loader2, Plus, Trash2, Ticket, ImageIcon } from 'lucide-react';
import { createEventSchema, type CreateEventFormData, type CreateEventFormInput, EVENT_TYPES, EVENT_CURRENCIES } from '@/lib/validations';
import { eventsApi, ticketsApi, eventDraftsApi, type EventDraftData } from '@/lib/api';
import { FileUpload } from '@/components/common/FileUpload';
import { UpgradePlanModal } from '@/components/subscription/UpgradePlanModal';
import type { Event } from '@/types';
import { cn } from '@/lib/utils';
import { daysBetween, shortDay } from '@/components/site/format';
import { SearchSelect, type SearchOption } from '@/components/common/SearchSelect';
import { CountryFlag } from '@/components/common/CountryFlag';
import { PerformersInput, splitNames } from './PerformersInput';
import { RaceRowsInput, RaceSummary, createRaces, newRaceRow, raceRowsProblem, raceSeats, type RaceRow } from './RaceRowsInput';
import { racesApi } from '@/lib/races';
import { useCountries, useCities, countryCodeOf, FREQUENT_COUNTRIES } from '@/hooks/useGeo';
import { useCityTimeZone } from '@/hooks/useCityTimeZone';
import { DEFAULT_TIME_ZONE, isoToWall, utcOffsetLabel, wallToIso, zoneCity } from '@/lib/timezone';
import toast from 'react-hot-toast';

interface TariffInput {
  _key: string;
  id?: string;
  name: string;
  price: number;
  quantity: number;
  color: string;
  /** Days ticked ('YYYY-MM-DD'); none = valid once over the whole event */
  validDays: string[];
}

interface EventFormProps {
  event?: Event;
  isEdit?: boolean;
  /** Draft being resumed (creation only) */
  draft?: { id: string; data: EventDraftData };
}

/** Autosave delay after the last keystroke */
const DRAFT_DELAY_MS = 2500;

function Field({ label, error, children, required, hint }: {
  label: string; error?: string; children: React.ReactNode; required?: boolean; hint?: string;
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-medium text-black dark:text-gray-200">
        {label} {required && <span className="text-gray-400">*</span>}
      </label>
      {children}
      {hint && !error && <p className="mt-1.5 text-xs text-gray-500">{hint}</p>}
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** Numbered block of the form, in the zaya.live style */
function Section({ n, title, desc, children }: { n: string; title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-gray-200 py-8 dark:border-gray-800">
      <div className="mb-6 flex items-start gap-4">
        <span className="text-3xl font-black leading-none tracking-tight text-black dark:text-white">{n}</span>
        <div>
          <h2 className="text-lg font-bold uppercase tracking-tight text-black dark:text-white">{title}</h2>
          <p className="text-sm text-gray-500">{desc}</p>
        </div>
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

const inputClass =
  'w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] text-black placeholder:text-gray-400 transition-colors focus:border-black focus:outline-none focus:ring-1 focus:ring-black dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:border-white dark:focus:ring-white';

/** Native drop-down in the same style as the fields */
function SelectField({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <div className="relative">
      <select value={value} onChange={e => onChange(e.target.value)} className={cn(inputClass, 'appearance-none pr-10')}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
    </div>
  );
}

const COLORS = ['#181818', '#707070', '#db2777', '#dc2626', '#d97706', '#16a34a', '#0891b2', '#374151'];

function newTariff(): TariffInput {
  return { _key: crypto.randomUUID(), name: '', price: 0, quantity: 100, color: '#181818', validDays: [] };
}

/** The ZAYA app is in the stores: « Billets uniquement dans l'app » can be offered */
const APP_ONLY_AVAILABLE = process.env.NEXT_PUBLIC_ZAYA_APP_AVAILABLE === 'true';

export function EventForm({ event, isEdit, draft }: EventFormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tariffs, setTariffs] = useState<TariffInput[]>(() => {
    // Tariffs only: the invitation seats taken from the capacity are managed automatically
    const tpls = ((event as any)?.ticketTemplates as any[] | undefined)?.filter((t: any) => !t.capacityPool);
    if (tpls && tpls.length > 0) {
      return tpls.map((t: any) => ({
        _key: t.id,
        id: t.id,
        name: t.name,
        price: Number(t.price),
        quantity: t.quantity,
        color: t.color ?? '#181818',
        validDays: t.validDays ?? [],
      }));
    }
    if (draft?.data?.tariffs?.length) {
      return draft.data.tariffs.map(t => ({ ...newTariff(), ...t, validDays: t.validDays ?? [] }));
    }
    return [newTariff()];
  });

  const { register, handleSubmit, setValue, watch, getValues, formState: { errors } } = useForm<CreateEventFormInput, unknown, CreateEventFormData>({
    resolver: zodResolver(createEventSchema),
    defaultValues: event
      ? {
          name: event.name,
          // null from the API for empty fields: the schema expects text
          description: event.description ?? '',
          performers: ((event as any).performers ?? []).join(', '),
          type: event.type ?? 'OTHER',
          currency: (event as any).currency ?? 'USD',
          feePayer: (event as any).feePayer ?? 'ORGANIZER',
          showAfterEnd: (event as any).showAfterEnd ?? true,
          appOnlyTickets: (event as any).appOnlyTickets ?? false,
          venue: event.venue,
          address: event.address ?? '',
          city: event.city,
          country: event.country,
          // As the clock reads in the event's city, not in the browser's zone
          startDate: isoToWall(event.startDate, (event as any).timeZone ?? DEFAULT_TIME_ZONE),
          endDate: isoToWall(event.endDate, (event as any).timeZone ?? DEFAULT_TIME_ZONE),
          totalCapacity: event.totalCapacity,
          bannerUrl: event.bannerUrl ?? '',
        }
      : { totalCapacity: 100, type: 'OTHER', currency: 'USD', feePayer: 'ORGANIZER', showAfterEnd: true, appOnlyTickets: false, ...(draft?.data?.values ?? {}) },
  });

  // ── Draft (creation only): saved on the server a moment after each change ──
  // A « Course »: its races instead of ticket tariffs
  const [races, setRaces] = useState<RaceRow[]>(() =>
    (draft?.data as any)?.races?.length ? (draft!.data as any).races.map((r: RaceRow) => ({ ...newRaceRow(), ...r })) : [newRaceRow()]);
  const draftIdRef = useRef<string | undefined>(draft?.id);
  const tariffsRef = useRef(tariffs);
  tariffsRef.current = tariffs;
  const racesRef = useRef(races);
  racesRef.current = races;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  // Set once the event is created (or the draft deleted): nothing more to save
  const doneRef = useRef(false);
  const [draftState, setDraftState] = useState<'idle' | 'saving' | 'saved' | 'error'>(draft ? 'saved' : 'idle');
  const [draftSavedAt, setDraftSavedAt] = useState<Date | null>(null);

  const saveDraft = useCallback(() => {
    if (isEdit || doneRef.current) return Promise.resolve();
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    const data: EventDraftData = {
      values: getValues() as Record<string, any>,
      tariffs: tariffsRef.current.map(({ _key, id, ...t }) => t),
      races: racesRef.current.map(({ _key, ...r }) => r),
    };
    setDraftState('saving');
    // One save at a time: the first one creates the draft, the next ones update it
    const run = chainRef.current.then(async () => {
      if (doneRef.current) return;
      try {
        if (draftIdRef.current) {
          await eventDraftsApi.update(draftIdRef.current, data);
        } else {
          const created = await eventDraftsApi.create(data);
          draftIdRef.current = created.id;
          // A reload of the page resumes this draft
          window.history.replaceState(window.history.state, '', `/dashboard/events/new?draft=${created.id}`);
        }
        setDraftSavedAt(new Date());
        setDraftState('saved');
      } catch (err: any) {
        setDraftState('error');
        throw err;
      }
    });
    chainRef.current = run.catch(() => {});
    return run;
  }, [isEdit, getValues]);

  const scheduleDraft = useCallback(() => {
    if (isEdit || doneRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { saveDraft().catch(() => {}); }, DRAFT_DELAY_MS);
  }, [isEdit, saveDraft]);

  // A start typed while the end is empty or before it: the end is put on the same day, 6 hours
  // later (23:59 at most), so a one-day event only needs its end time changed
  const startValue = watch('startDate');
  useEffect(() => {
    if (!startValue || startValue.length < 16) return;
    const end = getValues('endDate');
    if (end && end > startValue) return;
    const [day, time] = startValue.split('T');
    const minutes = Math.min(23 * 60 + 59, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + 6 * 60);
    const next = `${day}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    if (next > startValue) setValue('endDate', next, { shouldDirty: true });
  }, [startValue, getValues, setValue]);

  // Any change of a field or of the tariffs (not the first render)
  useEffect(() => {
    if (isEdit) return;
    const sub = watch(() => scheduleDraft());
    return () => sub.unsubscribe();
  }, [isEdit, watch, scheduleDraft]);
  const firstTariffs = useRef(true);
  useEffect(() => {
    if (firstTariffs.current) { firstTariffs.current = false; return; }
    scheduleDraft();
  }, [tariffs, races, scheduleDraft]);
  // Leaving the page with a change not yet saved: save it now
  useEffect(() => () => { if (timerRef.current) saveDraft().catch(() => {}); }, [saveDraft]);

  const saveDraftAndLeave = async () => {
    try {
      await saveDraft();
      queryClient.invalidateQueries({ queryKey: ['event-drafts'] });
      toast.success('Brouillon enregistré. Reprenez-le depuis la page Événements.');
      router.push('/dashboard/events');
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? "Le brouillon n'a pas pu être enregistré");
    }
  };

  const bannerUrl = watch('bannerUrl');
  const eventType = watch('type');
  const isRace = eventType === 'RACE';
  // The event holds as many runners as its races
  useEffect(() => {
    if (isRace && !isEdit) setValue('totalCapacity', Math.max(1, raceSeats(races)), { shouldValidate: false });
  }, [isRace, isEdit, races, setValue]);
  const { data: raceSetup } = useQuery({
    queryKey: ['race-setup', event?.id],
    queryFn: () => racesApi.setup(event!.id),
    enabled: isEdit && !!event?.id && isRace,
  });
  const currency = watch('currency') ?? 'USD';
  const feePayer = (watch('feePayer' as any) as 'ORGANIZER' | 'BUYER' | undefined) ?? 'ORGANIZER';

  // Country → its cities, both as drop-down lists
  const countryValue = watch('country') ?? '';
  const cityValue = watch('city') ?? '';
  const { data: countries, isLoading: countriesLoading } = useCountries();
  const countryCode = countryCodeOf(countryValue, countries);
  const { data: cities, isFetching: citiesLoading } = useCities(countryCode);
  const countryOptions = useMemo<SearchOption[]>(() => {
    if (!countries) return [];
    const opt = (c: { code: string; name: string }, group: string): SearchOption =>
      ({ value: c.name, label: c.name, prefix: <CountryFlag code={c.code} />, group });
    const frequent = FREQUENT_COUNTRIES.map(code => countries.find(c => c.code === code)).filter(Boolean) as typeof countries;
    return [...frequent.map(c => opt(c, 'Fréquents')), ...countries.filter(c => !FREQUENT_COUNTRIES.includes(c.code)).map(c => opt(c, 'Tous les pays'))];
  }, [countries]);
  const cityOptions = useMemo<SearchOption[]>(() => (cities ?? []).map(n => ({ value: n, label: n })), [cities]);
  // The stored country may be a name the list does not know (older events): keep it selectable
  const countrySelectValue = countryCode ? (countries?.find(c => c.code === countryCode)?.name ?? countryValue) : countryValue;
  // The event's zone: its city's (Lubumbashi UTC+2...), else its country's main one. The times
  // typed in the form are read in it, whatever the browser's zone
  const cityTimeZone = useCityTimeZone(countryCode, cityValue);
  const timeZone: string = cityTimeZone ?? (event as any)?.timeZone ?? DEFAULT_TIME_ZONE;
  const previewName = watch('name');
  const previewStart = watch('startDate');
  const previewVenue = watch('venue');
  const previewCity = watch('city');
  const namedTariffs = tariffs.filter(t => t.name.trim());
  const racePrices = races.filter(r => r.name.trim() && r.price !== '').map(r => Number(r.price) || 0);
  const minPrice = isRace
    ? (racePrices.length ? Math.min(...racePrices) : null)
    : namedTariffs.length > 0 ? Math.min(...namedTariffs.map(t => Number(t.price) || 0)) : null;
  // Days of the event (from the dates being typed): tariffs can be limited to some of them
  const eventDayList = daysBetween(watch('startDate'), watch('endDate'));
  const multiDay = eventDayList.length > 1;
  // Seats are counted per day: the busiest day is what must fit in the capacity
  const seatsOn = (day: string) => tariffs
    .filter(t => t.validDays.length === 0 || t.validDays.includes(day))
    .reduce((s, t) => s + (Number(t.quantity) || 0), 0);
  const totalSeats = multiDay
    ? Math.max(0, ...eventDayList.map(seatsOn))
    : tariffs.reduce((s, t) => s + (Number(t.quantity) || 0), 0);
  const toggleDay = (key: string, day: string) =>
    setTariffs(prev => prev.map(t => t._key !== key ? t : {
      ...t,
      validDays: t.validDays.includes(day) ? t.validDays.filter(d => d !== day) : [...t.validDays, day].sort(),
    }));

  const updateTariff = (key: string, field: keyof TariffInput, value: any) =>
    setTariffs(prev => prev.map(t => t._key === key ? { ...t, [field]: value } : t));

  const removeTariff = (key: string) =>
    setTariffs(prev => (prev.length > 1 ? prev.filter(t => t._key !== key) : prev));

  const syncTariffs = async (eventId: string) => {
    const valid = tariffs.filter(t => t.name.trim());
    for (const t of valid) {
      // Only days still within the event (its dates may have changed)
      const validDays = multiDay ? t.validDays.filter(d => eventDayList.includes(d)) : [];
      const meta = { name: t.name, price: t.price, currency, quantity: t.quantity, color: t.color, validDays };
      if (t.id) {
        await ticketsApi.updateTemplate(eventId, t.id, { meta, customFields: null as any });
      } else {
        await ticketsApi.createTemplate(eventId, { meta, customFields: null as any });
      }
    }
  };

  const onSubmit = async (data: CreateEventFormData) => {
    // A new « Course » is created with its races: checked before anything is saved
    if (isRace && !isEdit) {
      const problem = raceRowsProblem(races, data.startDate, data.endDate);
      if (problem) { toast.error(problem); return; }
    }
    setSaving(true);
    const payload = {
      ...data,
      // "Fally Ipupa, Ferre Gola" → ['Fally Ipupa', 'Ferre Gola'] (an empty list clears them)
      performers: splitNames(data.performers).slice(0, 20),
      startDate: wallToIso(data.startDate, timeZone),
      endDate: wallToIso(data.endDate, timeZone),
      timeZone,
    };

    try {
      if (isEdit && event) {
        await eventsApi.update(event.id, payload);
        if (!isRace) await syncTariffs(event.id);
        queryClient.invalidateQueries({ queryKey: ['events'] });
        queryClient.invalidateQueries({ queryKey: ['ticket-templates', event.id] });
        toast.success('Événement mis à jour !');
      } else {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        const res = await eventsApi.create(payload);
        const created = (res.data as any)?.data ?? res.data;
        const eventId = created.id;
        // The event exists: its draft is no longer needed
        doneRef.current = true;
        await chainRef.current;
        if (draftIdRef.current) await eventDraftsApi.remove(draftIdRef.current).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['event-drafts'] });
        if (isRace) {
          const failed = await createRaces(eventId, races, data.startDate, timeZone);
          queryClient.invalidateQueries({ queryKey: ['events'], refetchType: 'all' });
          if (failed.length) {
            toast.error(`Course créée, mais ${failed.length > 1 ? 'ces épreuves n’ont' : 'cette épreuve n’a'} pas pu être ajoutée${failed.length > 1 ? 's' : ''} : ${failed.join(', ')}. Ajoutez-la ici.`);
            router.push(`/dashboard/events/${eventId}/course/epreuves`);
          } else {
            toast.success('Course créée avec ses épreuves ! Vérifiez les réglages puis publiez-la.');
            router.push(`/dashboard/events/${eventId}/course`);
          }
          return;
        }
        await syncTariffs(eventId);
        queryClient.invalidateQueries({ queryKey: ['events'], refetchType: 'all' });
        queryClient.invalidateQueries({ queryKey: ['ticket-templates', eventId] });
        toast.success("Événement créé ! Publiez-le pour qu'il apparaisse sur la billetterie.");
        router.push(`/dashboard/events/${eventId}`);
      }
    } catch (err: any) {
      if (err?.response?.status === 403) {
        setUpgradeOpen(true);
      } else {
        toast.error(err?.response?.data?.message ?? 'Erreur lors de la sauvegarde');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <UpgradePlanModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} featureName="La création d'événements" />

      <motion.form
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        onSubmit={handleSubmit(onSubmit)}
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start"
      >
        <div>
          <Section n="01" title="L'essentiel" desc="Le nom et le type de votre événement.">
            <Field label="Nom de l'événement" error={errors.name?.message} required>
              <input {...register('name')} placeholder="Ex : Fally Ipupu en concert" className={cn(inputClass, 'text-lg font-semibold')} />
            </Field>

            <Field label="Type d'événement" error={errors.type?.message} required>
              <SelectField value={eventType ?? 'OTHER'} onChange={v => setValue('type', v as any, { shouldValidate: true })}>
                {EVENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </SelectField>
              <input type="hidden" {...register('type')} />
            </Field>

            <Field label="Description" error={errors.description?.message} hint="Elle apparaît dans la rubrique « À propos » de la page de vente.">
              <textarea {...register('description')} rows={4} placeholder="Décrivez votre événement…" className={cn(inputClass, 'resize-y')} />
            </Field>

            <Field
              label="Artistes / intervenants"
              error={errors.performers?.message}
              hint="Facultatif. Ajoutez autant d'artistes que nécessaire (Entrée ou « Ajouter » après chaque nom). Ils apparaissent sur la page de vente et aident Google à proposer votre événement à qui cherche ces noms."
            >
              <PerformersInput
                value={watch('performers')}
                onChange={v => setValue('performers', v, { shouldDirty: true, shouldValidate: true })}
                inputClass={inputClass}
              />
              <input type="hidden" {...register('performers')} />
            </Field>
          </Section>

          <Section n="02" title="Date et lieu" desc="Quand et où se déroule l'événement.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Début" error={errors.startDate?.message} required>
                <input {...register('startDate')} type="datetime-local" className={inputClass} />
              </Field>
              <Field label="Fin" error={errors.endDate?.message} required hint="Le même jour si l'événement dure une journée">
                <input {...register('endDate')} type="datetime-local" className={inputClass} />
              </Field>
            </div>
            <p className="-mt-2 text-xs text-gray-500">
              Heure locale de l&apos;événement : <strong>{cityValue || zoneCity(timeZone)}</strong> ({utcOffsetLabel(timeZone, previewStart ? new Date(wallToIso(previewStart, timeZone) || Date.now()) : new Date())}),
              d&apos;après la ville choisie ci-dessous.
            </p>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
              <input type="checkbox" {...register('showAfterEnd' as any)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-black" />
              <span>
                <span className="block text-sm font-semibold text-black dark:text-white">Garder l&apos;événement sur le site une fois terminé</span>
                <span className="mt-1 block text-xs text-gray-500">
                  Il reste visible dans « Événements passés », marqué « Terminé », et ses billets ne sont plus vendus.
                  Décochez pour le retirer du site dès sa fin.
                </span>
              </span>
            </label>
            {(APP_ONLY_AVAILABLE || (event as any)?.appOnlyTickets) && (
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                <input type="checkbox" {...register('appOnlyTickets' as any)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-black" />
                <span>
                  <span className="block text-sm font-semibold text-black dark:text-white">Billets uniquement dans l&apos;app ZAYA</span>
                  <span className="mt-1 block text-xs text-gray-500">
                    Contre la revente de captures d&apos;écran : les billets achetés s&apos;affichent dans l&apos;app ZAYA avec un QR code qui change
                    toutes les 30 secondes, et l&apos;e-mail de commande n&apos;a plus de PDF. Vos contrôleurs ont besoin de ZControle 1.2.2 ou plus récent.
                    Les invitations gardent leur QR habituel.
                  </span>
                </span>
              </label>
            )}
            <Field label="Lieu" error={errors.venue?.message} required>
              <input {...register('venue')} placeholder="Ex : Show Buzz" className={inputClass} />
            </Field>
            <Field label="Adresse" error={errors.address?.message} hint="Facultatif — utilisée pour le bouton « Ouvrir dans Maps ».">
              <input {...register('address')} placeholder="Ex : 12 avenue de la Justice" className={inputClass} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Pays" error={errors.country?.message} required>
                <SearchSelect
                  options={countryOptions}
                  value={countrySelectValue}
                  loading={countriesLoading}
                  placeholder="Choisir un pays"
                  searchPlaceholder="Rechercher un pays…"
                  onChange={v => {
                    if (v !== countrySelectValue) setValue('city', '', { shouldValidate: false });
                    setValue('country', v, { shouldValidate: true });
                  }}
                />
                <input type="hidden" {...register('country')} />
              </Field>
              <Field
                label="Ville"
                error={errors.city?.message}
                required
                hint={countryCode && !citiesLoading && cityOptions.length === 0 ? 'Aucune ville connue : tapez son nom dans la recherche.' : undefined}
              >
                <SearchSelect
                  options={cityOptions}
                  value={cityValue}
                  disabled={!countryValue}
                  loading={citiesLoading}
                  allowCustom
                  placeholder={countryValue ? 'Choisir une ville' : "Choisissez d'abord le pays"}
                  searchPlaceholder="Rechercher une ville…"
                  emptyText="Tapez le nom de la ville"
                  onChange={v => setValue('city', v, { shouldValidate: true })}
                />
                <input type="hidden" {...register('city')} />
              </Field>
            </div>
            <p className="-mt-2 text-[11px] text-gray-400">Villes et pays : GeoNames (CC BY 4.0).</p>
          </Section>

          <Section n="03" title={isRace ? 'Inscriptions' : 'Billetterie'} desc={isRace ? 'Devise et épreuves proposées aux coureurs.' : 'Devise, capacité et tarifs proposés au public.'}>
            <Field label="Devise" error={(errors as any).currency?.message} required>
              <SelectField value={currency} onChange={v => setValue('currency' as any, v, { shouldValidate: true })}>
                {EVENT_CURRENCIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </SelectField>
              <input type="hidden" {...register('currency' as any)} />
            </Field>

            {/* ZAYA's 9 % on paid tickets: taken from the price or added to it */}
            <Field
              label={isRace ? 'Les 9 % sur les inscriptions en ligne' : 'Les 9 % sur les ventes en ligne (billets et boutique)'}
              hint={isRace
                ? 'Sur le prix de chaque inscription payante. Frais de paiement Mobile Money et carte inclus. Rien sur les épreuves gratuites.'
                : 'Sur la totalité du paiement, livraison comprise. Frais de paiement Mobile Money et carte inclus. Rien sur les billets gratuits ni sur les billets que vous imprimez.'}
            >
              {(() => {
                const sample = (isRace ? races.map(r => Number(r.price) || 0) : tariffs.map(t => Number(t.price) || 0)).find(p => p > 0) ?? 100;
                const fmt = (v: number) => `${(Math.round(v * 100) / 100).toLocaleString('fr-FR')} ${currency}`;
                const options = [
                  { id: 'ORGANIZER' as const, title: 'Je les prends à ma charge', desc: `L’acheteur paie ${fmt(sample)}, vous recevez ${fmt(sample * 0.91)}.` },
                  { id: 'BUYER' as const, title: 'L’acheteur les paie', desc: `L’acheteur paie ${fmt(sample * 1.09)}, vous recevez ${fmt(sample)}.` },
                ];
                return (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {options.map(o => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setValue('feePayer' as any, o.id, { shouldDirty: true })}
                        className={cn('rounded-xl border p-4 text-left transition-colors',
                          feePayer === o.id ? 'border-black ring-1 ring-black dark:border-white dark:ring-white' : 'border-gray-200 hover:border-black dark:border-gray-700')}
                      >
                        <p className="text-sm font-semibold text-black dark:text-white">{o.title}</p>
                        <p className="mt-1 text-xs text-gray-500">{o.desc}</p>
                      </button>
                    ))}
                  </div>
                );
              })()}
              <input type="hidden" {...register('feePayer' as any)} />
            </Field>

            {isRace ? (
              isEdit && event ? (
                <RaceSummary eventId={event.id} races={raceSetup?.races ?? []} currency={currency} />
              ) : (
                <RaceRowsInput rows={races} onChange={setRaces} currency={currency} eventStart={watch('startDate') ?? ''} inputClass={inputClass} />
              )
            ) : (
            <>
            <Field
              label="Capacité totale"
              error={errors.totalCapacity?.message}
              required
              hint={totalSeats > 0
                ? multiDay
                  ? `Jour le plus chargé : ${totalSeats.toLocaleString('fr-FR')} places (les places sont comptées par jour).`
                  : `Vos tarifs totalisent ${totalSeats.toLocaleString('fr-FR')} places.`
                : undefined}
            >
              <input {...register('totalCapacity', { valueAsNumber: true })} type="number" min={1} placeholder="500" className={cn(inputClass, 'sm:max-w-[220px]')} />
            </Field>

            <div>
              <p className="mb-2 text-sm font-medium text-black dark:text-gray-200">Tarifs</p>
              <div>
                {tariffs.map((t, i) => (
                  <div key={t._key} className="border-b border-gray-200 py-4 first:border-t dark:border-gray-800">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px_120px_auto] sm:items-end">
                      <div>
                        <label className="mb-1 block text-xs text-gray-500">Nom du tarif</label>
                        <input
                          type="text"
                          placeholder={i === 0 ? 'Standard' : 'VIP'}
                          value={t.name}
                          onChange={e => updateTariff(t._key, 'name', e.target.value)}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-gray-500">Prix ({currency})</label>
                        <input type="number" min={0} step={0.01} value={t.price} onChange={e => updateTariff(t._key, 'price', Number(e.target.value))} className={inputClass} />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-gray-500">Places</label>
                        <input type="number" min={1} value={t.quantity} onChange={e => updateTariff(t._key, 'quantity', Number(e.target.value))} className={inputClass} />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeTariff(t._key)}
                        disabled={tariffs.length <= 1}
                        aria-label="Supprimer ce tarif"
                        className="flex h-[50px] w-[50px] items-center justify-center rounded-xl text-gray-400 transition-colors hover:bg-gray-100 hover:text-red-600 disabled:pointer-events-none disabled:opacity-0 dark:hover:bg-gray-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    {multiDay && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-gray-500">Jours</span>
                        <button
                          type="button"
                          onClick={() => updateTariff(t._key, 'validDays', [])}
                          className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                            t.validDays.length === 0 ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
                        >
                          Tout l&apos;événement
                        </button>
                        {eventDayList.map(day => (
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleDay(t._key, day)}
                            className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                              t.validDays.includes(day) ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
                          >
                            {shortDay(day)}
                          </button>
                        ))}
                        <span className="w-full text-[11px] text-gray-400">
                          {t.validDays.length === 0
                            ? 'Une seule entrée, n’importe quel jour de l’événement.'
                            : t.validDays.length === 1
                              ? 'Valable uniquement ce jour-là.'
                              : 'Pass : une entrée par jour coché.'}
                        </span>
                      </div>
                    )}
                    <div className="mt-3 flex items-center gap-2">
                      <span className="text-xs text-gray-500">Couleur</span>
                      {COLORS.map(c => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => updateTariff(t._key, 'color', c)}
                          aria-label={`Couleur ${c}`}
                          className={cn('h-5 w-5 rounded-full border-2 transition-transform', t.color === c ? 'scale-110 border-[#FFDD00]' : 'border-transparent')}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setTariffs(prev => [...prev, newTariff()])}
                className="mt-3 flex items-center gap-2 rounded-full border border-dashed border-gray-300 px-5 py-2.5 text-sm font-medium text-black transition-colors hover:border-black dark:border-gray-600 dark:text-white"
              >
                <Plus className="h-4 w-4" /> Ajouter un tarif
              </button>
              <p className="mt-2 text-xs text-gray-500">Mettez le prix à 0 pour un tarif gratuit. Chaque tarif aura son design dans l&apos;éditeur de billets.</p>
            </div>
            </>
            )}
          </Section>

          <Section n="04" title="Visuel" desc="L'affiche montrée sur la billetterie et la page de vente.">
            <Field label="Affiche" error={errors.bannerUrl?.message} hint="Format carré conseillé (1080 × 1080 px), 5 Mo maximum.">
              <FileUpload
                preview={bannerUrl}
                onFileSelect={(_, preview) => setValue('bannerUrl', preview)}
                onClear={() => setValue('bannerUrl', '')}
                label="Ajouter l'affiche"
                description="Glissez une image ici ou cliquez pour choisir"
              />
            </Field>
          </Section>
        </div>

        {/* ── Live preview + actions ── */}
        <aside className="space-y-4 lg:sticky lg:top-6">
          <div className="border-b border-gray-200 bg-white py-5 dark:border-gray-800 dark:bg-gray-900">
            <p className="mb-4 text-xs font-medium uppercase tracking-[0.12em] text-gray-400">Aperçu sur la billetterie</p>
            <div className="relative aspect-square overflow-hidden rounded-[18px] bg-[#eee] dark:bg-gray-800">
              {bannerUrl
                ? <img src={bannerUrl} alt="" className="h-full w-full object-cover" />
                : <div className="flex h-full flex-col items-center justify-center gap-2 text-gray-400"><ImageIcon className="h-10 w-10" strokeWidth={1.4} /><span className="text-xs">Votre affiche</span></div>}
            </div>
            <p className="mt-3 truncate text-lg text-black dark:text-white">{previewName || 'Nom de l\'événement'}</p>
            <div className="mt-1 space-y-1 text-[15px] font-light text-gray-500">
              <p>{previewStart ? new Date(previewStart).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) : 'Date'}</p>
              <p className="truncate">{[previewVenue, previewCity].filter(Boolean).join(', ') || 'Lieu'}</p>
              <p className="flex items-center gap-1.5">
                <Ticket className="h-4 w-4" />
                {minPrice === null ? 'Aucun tarif' : minPrice === 0 ? 'Gratuit' : `À partir de ${minPrice.toLocaleString('fr-FR')} ${currency}`}
              </p>
            </div>
          </div>

          <button type="submit" disabled={saving} className="btn-primary h-12 w-full gap-2 text-base">
            {saving ? (
              <><Loader2 className="h-4 w-4 animate-spin" />{isEdit ? 'Enregistrement…' : 'Création…'}</>
            ) : isEdit ? 'Enregistrer' : "Créer l'événement"}
          </button>
          <a
            href={isEdit && event ? `/dashboard/events/${event.id}` : '/dashboard/events'}
            className="block rounded-full border border-gray-200 py-3 text-center text-sm font-medium text-gray-700 transition-colors hover:border-black hover:text-black dark:border-gray-700 dark:text-gray-300 dark:hover:border-white dark:hover:text-white"
          >
            Annuler
          </a>
          {!isEdit && (
            <>
              <button
                type="button"
                onClick={saveDraftAndLeave}
                disabled={saving || draftState === 'saving'}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-black py-3 text-sm font-medium text-black transition-colors hover:bg-black hover:text-white disabled:opacity-50 dark:border-white dark:text-white dark:hover:bg-white dark:hover:text-black"
              >
                <Save className="h-4 w-4" />
                Enregistrer le brouillon et quitter
              </button>
              <p className="flex items-center justify-center gap-1.5 text-center text-xs text-gray-500" aria-live="polite">
                {draftState === 'saving' ? (
                  <><Loader2 className="h-3 w-3 animate-spin" />Enregistrement du brouillon…</>
                ) : draftState === 'saved' ? (
                  <><Check className="h-3 w-3" />{draftSavedAt
                    ? `Brouillon enregistré à ${draftSavedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                    : 'Brouillon repris'}</>
                ) : draftState === 'error' ? (
                  <span className="text-red-600">Brouillon non enregistré : vérifiez votre connexion.</span>
                ) : (
                  'Vos saisies sont enregistrées en brouillon au fur et à mesure.'
                )}
              </p>
              <p className="text-center text-xs text-gray-500">L&apos;événement est créé en brouillon : vous le publierez quand tout sera prêt.</p>
            </>
          )}
        </aside>
      </motion.form>
    </>
  );
}
