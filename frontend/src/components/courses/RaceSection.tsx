'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CircleDollarSign, Loader2, Repeat, Stethoscope, CalendarClock } from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { publicRaceApi, raceTime, runnerApi, runnerError, SURFACES } from '@/lib/runner';
import { useSignedIn, PhoneSignIn } from '@/components/courses/PhoneSignIn';

const day = (iso: string | null, tz?: string) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { timeZone: tz ?? 'Africa/Kinshasa', day: 'numeric', month: 'long', year: 'numeric' }) : '';

/**
 * The races of a « Course » on its public page: today's price, places left, the next price,
 * a full race's waiting list, then the conditions (certificate, transfer, deferral, refund)
 * shown before buying.
 */
export function RaceSection({ eventId, timeZone, ended }: { eventId: string; timeZone?: string; ended: boolean }) {
  const { data, isLoading } = useQuery({ queryKey: ['public-races', eventId], queryFn: () => publicRaceApi.races(eventId) });
  const signedIn = useSignedIn();
  const [waitFor, setWaitFor] = useState<string | null>(null);
  const [waitMsg, setWaitMsg] = useState<Record<string, string>>({});

  const join = async (raceId: string) => {
    try {
      const res = await runnerApi.joinWaitlist(raceId);
      setWaitMsg(m => ({ ...m, [raceId]: `Tu es n° ${res.position} sur la liste d'attente : on te prévient dès qu'une place se libère.` }));
      setWaitFor(null);
    } catch (err) {
      setWaitMsg(m => ({ ...m, [raceId]: runnerError(err, 'Inscription sur la liste impossible') }));
    }
  };

  if (isLoading) return <div className="mt-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!data?.races.length) return null;
  const c = data.conditions;
  const anyOpen = data.races.some(r => r.open);

  return (
    <>
      <section className="mt-8 lg:mt-11">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="t-heading">Épreuves</h2>
          {anyOpen && !ended && (
            <Link href={`/courses/${eventId}`} className="h-[45px] rounded-full bg-black px-8 py-3 text-lg font-bold uppercase leading-none text-white hover:opacity-85">
              S&apos;inscrire
            </Link>
          )}
        </div>
        <div className="mt-5 divide-y divide-[#ddd] border-y border-[#ddd]">
          {data.races.map(r => (
            <div key={r.id} className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xl font-bold">{r.name}</p>
                <p className="text-[15px] text-[#555]">
                  {r.distanceKm.toLocaleString('fr-FR')} km · {SURFACES[r.surface]} · départ {raceTime(r.startAt, timeZone)}
                  {r.minAge != null && r.minAge > 0 && ` · dès ${r.minAge} ans`}
                </p>
                {r.open && <p className="mt-1 text-sm text-[#555]">{r.placesLeft} place{r.placesLeft > 1 ? 's' : ''} restante{r.placesLeft > 1 ? 's' : ''}</p>}
                {r.nextPrice && r.price && <p className="mt-1 text-sm text-[#777]">Puis {r.nextPrice.amount === 0 ? 'gratuit' : money(r.nextPrice.amount, data.currency)} à partir du {day(r.nextPrice.from, timeZone)}</p>}
                {waitMsg[r.id] && <p className="mt-2 text-sm font-medium">{waitMsg[r.id]}</p>}
              </div>
              <div className="flex-shrink-0 sm:text-right">
                {r.price ? (
                  <>
                    <p className="text-2xl font-light">{r.price.free ? 'Gratuit' : money(r.price.amount, data.currency)}</p>
                    <p className="text-xs text-[#777]">{r.price.label} · jusqu&apos;au {day(r.price.until, timeZone)}</p>
                  </>
                ) : r.nextPrice ? (
                  <p className="text-sm text-[#555]">Ouverture le {day(r.nextPrice.from, timeZone)}</p>
                ) : (
                  <p className="text-sm font-semibold uppercase text-[#777]">Inscriptions fermées</p>
                )}
                {r.full && r.price && !ended && !waitMsg[r.id] && (
                  <button type="button" onClick={() => (signedIn ? join(r.id) : setWaitFor(r.id))} className="mt-2 rounded-full border border-black px-4 py-2 text-sm font-bold uppercase">
                    Complet · liste d&apos;attente
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {waitFor && !signedIn && (
          <div className="mt-6">
            <PhoneSignIn title="Rejoindre la liste d'attente" why="Connecte-toi avec ton numéro : si une place se libère, tu la reçois par SMS ou e-mail, réservée pour toi 48 heures." />
          </div>
        )}
        {waitFor && signedIn && <button type="button" onClick={() => join(waitFor)} className="mt-4 rounded-full bg-black px-6 py-3 text-sm font-bold uppercase text-white">Confirmer la liste d&apos;attente</button>}
      </section>

      <section className="mt-14 space-y-6">
        {c.certificate.required && (
          <div className="flex items-start gap-5">
            <Stethoscope className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
            <p className="t-lead">Certificat médical exigé{c.certificate.deadline ? `, à déposer avant le ${day(c.certificate.deadline, timeZone)}` : ''}. Sans certificat validé, le dossard n&apos;est pas remis.</p>
          </div>
        )}
        <div className="flex items-start gap-5">
          <Repeat className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
          <p className="t-lead">
            {c.transfer.deadline
              ? `Transfert du dossard à un autre coureur possible jusqu'au ${day(c.transfer.deadline, timeZone)}${c.transfer.fee ? `, frais de ${money(c.transfer.fee, data.currency)} payés par le repreneur` : ', sans frais'}.`
              : 'Pas de transfert de dossard.'}
          </p>
        </div>
        <div className="flex items-start gap-5">
          <CalendarClock className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
          <p className="t-lead">
            {c.deferral.deadline
              ? `Report possible jusqu'au ${day(c.deferral.deadline, timeZone)} (blessure, raison médicale, grossesse, avec justificatif)${c.deferral.fee ? `, frais de ${money(c.deferral.fee, data.currency)}` : ', sans frais'}.`
              : 'Pas de report.'}
          </p>
        </div>
        <div className="flex items-start gap-5">
          <CircleDollarSign className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
          <p className="t-lead whitespace-pre-line">
            {c.refund.policy ?? 'Remboursement si la course est annulée.'}
            {c.refund.deadline && `\nJusqu'au ${day(c.refund.deadline, timeZone)}.`}
          </p>
        </div>
      </section>
    </>
  );
}
