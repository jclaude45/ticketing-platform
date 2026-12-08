'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileDown, Loader2, Search } from 'lucide-react';
import { ShareButtons } from '@/components/courses/ShareButtons';
import { certificateUrl, publicRaceApi, type PublicResultRow } from '@/lib/runner';

const STATUS: Record<PublicResultRow['status'], string> = { FINISHED: 'Arrivé', DNF: 'Abandon', DNS: 'Non partant', DSQ: 'Disqualifié' };
const rankLabel = (n: number | null, female: boolean) => (n === null ? '' : n === 1 ? (female ? '1re' : '1er') : `${n}e`);

export default function ResultsPage() {
  return <Suspense fallback={<Loader2 className="mx-auto h-8 w-8 animate-spin" />}><Results /></Suspense>;
}

/** A race's published results: by race, searched by name or bib, with the finishers' certificates */
function Results() {
  const { id: eventId } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const raceId = params.get('epreuve') ?? undefined;
  const q = params.get('q') ?? '';
  const page = Number(params.get('page')) || 1;
  const [search, setSearch] = useState(q);

  const setParams = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (!('page' in patch)) next.delete('page');
    router.replace(`?${next.toString()}`, { scroll: false });
  };
  useEffect(() => {
    const t = setTimeout(() => { if (search.trim() !== q) setParams({ q: search.trim() || undefined }); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['public-results', eventId, raceId, q, page],
    queryFn: () => publicRaceApi.results(eventId, { raceId, q, page }),
    placeholderData: (p) => p,
    retry: false,
  });

  if (isLoading) return <Loader2 className="mx-auto h-8 w-8 animate-spin" />;
  if (error || !data) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg text-[#555]">Les résultats de cette course ne sont pas encore publiés.</p>
        <Link href={`/billetterie/${eventId}`} className="mt-4 inline-block underline underline-offset-4">Retour à la course</Link>
      </div>
    );
  }

  const race = data.races.find((r) => r.id === data.raceId);
  const day = new Date(data.event.startDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: data.event.timeZone });

  return (
    <div>
      <Link href={`/billetterie/${eventId}`} className="inline-flex items-center gap-2 text-[15px] text-[#555] hover:text-black">
        <ArrowLeft className="h-4 w-4" /> La course
      </Link>
      <p className="mt-6 text-sm font-semibold uppercase tracking-[0.12em] text-[#777]">Résultats</p>
      <h1 className="t-heading mt-1">{data.event.name}</h1>
      <p className="mt-2 text-[17px] text-[#555]">{day} · {data.event.city}</p>
      <div className="mt-5"><ShareButtons title={`Résultats — ${data.event.name}`} path={`/courses/${eventId}/resultats`} /></div>

      {data.races.length > 1 && (
        <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Épreuves">
          {data.races.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={r.id === data.raceId}
              onClick={() => setParams({ epreuve: r.id })}
              className={`rounded-full border px-4 py-2 text-[15px] font-semibold transition-colors ${r.id === data.raceId ? 'border-black bg-black text-white' : 'border-[#ccc] text-black hover:border-black'}`}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-[#555]">
          {race && <><strong className="text-black">{race.name}</strong> · {race.finished} arrivé{race.finished > 1 ? 's' : ''} sur {race.total} · classement au {data.rankByNetTime ? 'temps net' : 'temps officiel'}</>}
        </p>
        <label className="relative w-full sm:w-80">
          <span className="sr-only">Chercher un coureur</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#777]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nom ou numéro de dossard"
            className="h-12 w-full rounded-full border border-[#ccc] pl-11 pr-4 text-[16px] outline-none focus:border-black"
          />
        </label>
      </div>

      {data.results.length === 0 ? (
        <p className="mt-10 text-center text-[#555]">Aucun coureur trouvé{q ? ` pour « ${q} »` : ''}.</p>
      ) : (
        <ol className="mt-4 divide-y divide-[#ddd] border-y border-[#ddd]">
          {data.results.map((r) => {
            const female = r.sex === 'F';
            const time = data.rankByNetTime ? r.netTime || r.officialTime : r.officialTime || r.netTime;
            return (
              <li key={r.id} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 sm:grid-cols-[52px_minmax(0,1fr)_auto] sm:gap-x-4 gap-y-1 py-4">
                <span className="text-xl font-black tabular-nums">{r.overallRank ?? '—'}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[17px] font-bold">{r.firstName} {r.lastName.toUpperCase()}</span>
                  <span className="block text-sm text-[#666]">
                    Dossard {r.bib}
                    {r.club && ` · ${r.club}`}
                    {r.sexRank && ` · ${rankLabel(r.sexRank, female)} ${female ? 'femme' : 'homme'}`}
                    {r.categoryRank && ` · ${rankLabel(r.categoryRank, female)} ${r.category}`}
                  </span>
                </span>
                <span className="text-right">
                  {r.status === 'FINISHED' ? (
                    <>
                      <span className="block text-lg font-bold tabular-nums">{time}</span>
                      {r.officialTime && r.netTime && (
                        <span className="block text-xs tabular-nums text-[#777]">{data.rankByNetTime ? `officiel ${r.officialTime}` : `net ${r.netTime}`}</span>
                      )}
                      <a href={certificateUrl(eventId, r.id)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm underline underline-offset-4">
                        <FileDown className="h-3.5 w-3.5" /> Certificat
                      </a>
                    </>
                  ) : (
                    <span className="rounded-full bg-[#eee] px-3 py-1 text-sm font-semibold text-[#555]">{STATUS[r.status]}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {data.meta.totalPages > 1 && (
        <nav className="mt-6 flex items-center justify-center gap-4 text-[15px]" aria-label="Pages">
          <button type="button" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })} className="underline underline-offset-4 disabled:text-[#bbb] disabled:no-underline">Précédents</button>
          <span className="text-[#555]">Page {data.meta.page} sur {data.meta.totalPages}</span>
          <button type="button" disabled={page >= data.meta.totalPages} onClick={() => setParams({ page: String(page + 1) })} className="underline underline-offset-4 disabled:text-[#bbb] disabled:no-underline">Suivants</button>
        </nav>
      )}
    </div>
  );
}
