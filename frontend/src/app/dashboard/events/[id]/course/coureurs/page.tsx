'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2, Search, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { Pill, RaceNav, SelectField } from '@/components/races/race-ui';
import { CERTIFICATE_STATUS, RUNNER_STATUS, racesApi, saveBlob, type CertificateStatus, type RunnerFilters, type RunnerStatus } from '@/lib/races';
import { formatDrcPhone } from '@/lib/phone';
import { useEvent } from '@/hooks/useEvents';

export default function RunnersPage() {
  return (
    <Suspense fallback={<div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>}>
      <Runners />
    </Suspense>
  );
}

/** Runners of a « Course »: filters kept in the address (the dashboard links to them) */
function Runners() {
  const { id: eventId } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const { data: event } = useEvent(eventId);
  const filters: RunnerFilters = {
    raceId: params.get('raceId') ?? undefined,
    status: (params.get('status') as RunnerStatus) ?? undefined,
    certificate: (params.get('certificate') as CertificateStatus) ?? undefined,
    pickedUp: (params.get('pickedUp') as 'yes' | 'no') ?? undefined,
    q: params.get('q') ?? undefined,
    page: Number(params.get('page')) || 1,
  };
  const [search, setSearch] = useState(filters.q ?? '');

  const setFilter = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (!('page' in patch)) next.delete('page');
    router.replace(`?${next.toString()}`, { scroll: false });
  };
  // The search waits for the typing to pause
  useEffect(() => {
    const t = setTimeout(() => { if ((filters.q ?? '') !== search.trim()) setFilter({ q: search.trim() || undefined }); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const { data: setup } = useQuery({ queryKey: ['race-setup', eventId], queryFn: () => racesApi.setup(eventId) });
  const { data, isLoading } = useQuery({
    queryKey: ['race-runners', eventId, filters],
    queryFn: () => racesApi.runners(eventId, filters),
    placeholderData: (prev) => prev,
  });

  const exportTiming = async () => {
    try {
      saveBlob(await racesApi.timingCsv(eventId), `chronometrage-${(event?.name ?? 'course').toLowerCase().replace(/[^\w]+/g, '-')}.csv`);
    } catch {
      toast.error('Export impossible');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Coureurs"
        description={data ? `${data.meta.total} coureur${data.meta.total > 1 ? 's' : ''}` : 'Inscrits, certificats et dossards'}
        actions={<button type="button" onClick={exportTiming} className="btn-primary gap-2"><Download className="h-4 w-4" /> Export chronométreur</button>}
      />
      <RaceNav eventId={eventId} />

      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))]">
        <div className="relative">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Nom, dossard, téléphone, club"
            className="h-12 w-full rounded-xl border border-gray-200 bg-white pl-10 pr-4 text-sm text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          />
        </div>
        <SelectField value={filters.raceId ?? ''} onChange={v => setFilter({ raceId: v || undefined })}>
          <option value="">Toutes les épreuves</option>
          {(setup?.races ?? []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </SelectField>
        <SelectField value={filters.status ?? ''} onChange={v => setFilter({ status: v || undefined })}>
          <option value="">Inscrits et en paiement</option>
          {Object.entries(RUNNER_STATUS).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}
        </SelectField>
        <SelectField value={filters.certificate ?? ''} onChange={v => setFilter({ certificate: v || undefined })}>
          <option value="">Tous les certificats</option>
          {Object.entries(CERTIFICATE_STATUS).map(([v, s]) => <option key={v} value={v}>Certificat : {s.label.toLowerCase()}</option>)}
        </SelectField>
        <SelectField value={filters.pickedUp ?? ''} onChange={v => setFilter({ pickedUp: v || undefined })}>
          <option value="">Dossard retiré ou non</option>
          <option value="yes">Dossard retiré</option>
          <option value="no">Pas encore retiré</option>
        </SelectField>
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      ) : !data?.data.length ? (
        <div className="flex flex-col items-center gap-3 border-y border-gray-200 py-14 text-center dark:border-gray-800">
          <Users className="h-10 w-10 text-gray-300" strokeWidth={1.4} />
          <p className="text-sm text-gray-500">Aucun coureur ne correspond.</p>
        </div>
      ) : (
        <div>
          <div className="hidden grid-cols-[80px_minmax(0,1.4fr)_minmax(0,1fr)_130px_120px_100px] gap-4 border-b border-gray-200 px-1 pb-2 text-xs text-gray-400 lg:grid dark:border-gray-800">
            <span>Dossard</span><span>Coureur</span><span>Épreuve</span><span>Statut</span><span>Certificat</span><span>Retrait</span>
          </div>
          {data.data.map(r => (
            <Link
              key={r.id}
              href={`/dashboard/events/${eventId}/course/coureurs/${r.id}`}
              className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-4 gap-y-1 border-b border-gray-200 px-1 py-3.5 text-sm transition-colors hover:bg-gray-50 lg:grid-cols-[80px_minmax(0,1.4fr)_minmax(0,1fr)_130px_120px_100px] lg:items-center dark:border-gray-800 dark:hover:bg-gray-900"
            >
              <span className="row-span-2 text-lg font-black text-black lg:row-span-1 dark:text-white">{r.bibNumber ?? '—'}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-black dark:text-white">{r.lastName.toUpperCase()} {r.firstName}</span>
                <span className="block truncate text-xs text-gray-500">{r.sex} · {r.nationality}{r.club ? ` · ${r.club}` : ''} · {formatDrcPhone(r.phone)}</span>
              </span>
              <span className="col-start-2 text-gray-500 lg:col-start-auto">{r.race.name}</span>
              <span className="col-start-2 flex flex-wrap gap-1.5 lg:col-start-auto">
                <Pill cls={RUNNER_STATUS[r.status].cls}>{RUNNER_STATUS[r.status].label}</Pill>
                <span className="lg:hidden"><Pill cls={CERTIFICATE_STATUS[r.certificateStatus].cls}>Certificat {CERTIFICATE_STATUS[r.certificateStatus].label.toLowerCase()}</Pill></span>
              </span>
              <span className="hidden lg:block"><Pill cls={CERTIFICATE_STATUS[r.certificateStatus].cls}>{CERTIFICATE_STATUS[r.certificateStatus].label}</Pill></span>
              <span className="col-start-2 text-xs text-gray-500 lg:col-start-auto">{r.checkedInAt ? 'Retiré' : '—'}</span>
            </Link>
          ))}
          {data.meta.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <button type="button" disabled={data.meta.page <= 1} onClick={() => setFilter({ page: String(data.meta.page - 1) })} className="h-9 rounded-full border border-gray-200 px-4 disabled:opacity-40 dark:border-gray-700">Précédent</button>
              <span className="text-gray-500">Page {data.meta.page} / {data.meta.totalPages}</span>
              <button type="button" disabled={data.meta.page >= data.meta.totalPages} onClick={() => setFilter({ page: String(data.meta.page + 1) })} className="h-9 rounded-full border border-gray-200 px-4 disabled:opacity-40 dark:border-gray-700">Suivant</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
