'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Download, Flag, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { money } from '@/components/billing/payout-format';
import { RaceNav } from '@/components/races/race-ui';
import { racesApi, saveBlob } from '@/lib/races';
import { useEvent } from '@/hooks/useEvents';

/** Race dashboard: runners against the quota, takings, certificates to check, bibs handed over */
export default function RaceDashboardPage() {
  const { id: eventId } = useParams<{ id: string }>();
  const { data: event } = useEvent(eventId);
  const { data, isLoading } = useQuery({ queryKey: ['race-dashboard', eventId], queryFn: () => racesApi.dashboard(eventId) });

  const exportTiming = async () => {
    try {
      saveBlob(await racesApi.timingCsv(eventId), `chronometrage-${(event?.name ?? 'course').toLowerCase().replace(/[^\w]+/g, '-')}.csv`);
    } catch {
      toast.error('Export impossible');
    }
  };

  const totals = (data?.races ?? []).reduce(
    (t, r) => ({ confirmed: t.confirmed + r.confirmed, capacity: t.capacity + r.capacity, pickedUp: t.pickedUp + r.pickedUp }),
    { confirmed: 0, capacity: 0, pickedUp: 0 },
  );
  const toCheck = data?.certificates.PENDING ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Course"
        description="Inscrits par épreuve, recettes, certificats et retrait des dossards"
        actions={totals.confirmed > 0 ? (
          <button type="button" onClick={exportTiming} className="btn-primary gap-2">
            <Download className="h-4 w-4" /> Export chronométreur
          </button>
        ) : undefined}
      />
      <RaceNav eventId={eventId} />

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      ) : !data?.races.length ? (
        <div className="flex flex-col items-center gap-3 border-y border-gray-200 py-14 text-center dark:border-gray-800">
          <Flag className="h-10 w-10 text-gray-300" strokeWidth={1.4} />
          <p className="text-sm text-gray-500">Ajoutez les épreuves de la course (marathon, 10 km…) pour ouvrir les inscriptions.</p>
          <Link href={`/dashboard/events/${eventId}/course/epreuves`} className="btn-primary mt-2">Ajouter les épreuves</Link>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-6 border-y border-gray-200 py-5 sm:grid-cols-4 dark:border-gray-800">
            {[
              ['Inscrits', `${totals.confirmed} / ${totals.capacity}`],
              ['Recettes nettes', money(data.takings.net, data.currency)],
              ['Certificats à vérifier', String(toCheck)],
              ['Dossards retirés', `${totals.pickedUp} / ${totals.confirmed}`],
            ].map(([l, v]) => (
              <div key={l}>
                <p className="text-xs uppercase tracking-[0.1em] text-gray-400">{l}</p>
                <p className="mt-1 text-xl font-black text-black dark:text-white">{v}</p>
              </div>
            ))}
          </div>

          {toCheck > 0 && (
            <Link
              href={`/dashboard/events/${eventId}/course/coureurs?certificate=PENDING`}
              className="flex items-center justify-between rounded-xl bg-[#FFDD00] px-4 py-3 text-sm font-semibold text-black"
            >
              {toCheck} certificat{toCheck > 1 ? 's' : ''} médica{toCheck > 1 ? 'ux' : 'l'} à vérifier
              <span aria-hidden>→</span>
            </Link>
          )}

          <div>
            <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,2fr)_110px_110px_110px] gap-4 border-b border-gray-200 px-1 pb-2 text-xs text-gray-400 md:grid dark:border-gray-800">
              <span>Épreuve</span><span>Inscrits / quota</span><span className="text-right">En paiement</span><span className="text-right">Liste d'attente</span><span className="text-right">Retirés</span>
            </div>
            {data.races.map(r => {
              const pct = r.capacity ? Math.min(100, Math.round((r.confirmed / r.capacity) * 100)) : 0;
              return (
                <Link
                  key={r.id}
                  href={`/dashboard/events/${eventId}/course/coureurs?raceId=${r.id}`}
                  className="grid grid-cols-2 gap-x-4 gap-y-2 border-b border-gray-200 px-1 py-4 text-sm transition-colors hover:bg-gray-50 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_110px_110px_110px] md:items-center dark:border-gray-800 dark:hover:bg-gray-900"
                >
                  <span className="col-span-2 font-semibold text-black md:col-span-1 dark:text-white">{r.name}</span>
                  <span className="col-span-2 md:col-span-1">
                    <span className="flex items-baseline justify-between text-xs text-gray-500">
                      <span><strong className="text-sm text-black dark:text-white">{r.confirmed}</strong> / {r.capacity}</span>
                      <span>{r.available} libre{r.available > 1 ? 's' : ''}{r.heldForWaitlist ? ` · ${r.heldForWaitlist} gardée${r.heldForWaitlist > 1 ? 's' : ''} pour la liste` : ''}</span>
                    </span>
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                      <span className="block h-full rounded-full bg-black dark:bg-white" style={{ width: `${pct}%` }} />
                    </span>
                  </span>
                  <span className="text-gray-500 md:text-right"><span className="md:hidden">En paiement : </span>{r.pendingPayment}</span>
                  <span className="text-gray-500 md:text-right"><span className="md:hidden">Liste d'attente : </span>{r.waitlist}</span>
                  <span className="text-gray-500 md:text-right"><span className="md:hidden">Retirés : </span>{r.pickedUp}</span>
                </Link>
              );
            })}
          </div>

          <p className="text-xs text-gray-500">
            Encaissé : {money(data.takings.gross, data.currency)}
            {data.takings.refundedRunners > 0 && ` · coureurs remboursés : ${money(data.takings.refundedRunners, data.currency)}`}
            . Le détail des commandes et des remboursements est dans l'onglet « Ventes ».
          </p>
        </>
      )}
    </div>
  );
}
