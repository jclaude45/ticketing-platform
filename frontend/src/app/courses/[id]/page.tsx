'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { PhoneSignIn, useSignedIn } from '@/components/courses/PhoneSignIn';
import { PaymentWait } from '@/components/courses/PaymentWait';
import { RunnerFields, emptyRunner, field, questionsFor } from '@/components/courses/RunnerFields';
import { Captcha } from '@/components/auth/Captcha';
import { takeCaptcha } from '@/lib/captcha';
import { publicRaceApi, raceTime, runnerApi, runnerError, type PaymentStart, type RunnerInput } from '@/lib/runner';

export default function RegistrationPage() {
  return <Suspense fallback={<Loader2 className="mx-auto h-8 w-8 animate-spin" />}><Registration /></Suspense>;
}

/** Registration of one or several runners (a family, a club) to a « Course », then the payment */
function Registration() {
  const { id: eventId } = useParams<{ id: string }>();
  const waitlistToken = useSearchParams().get('attente') ?? undefined;
  const signedIn = useSignedIn();
  const { data: event } = useQuery({ queryKey: ['public-event-lite', eventId], queryFn: () => publicRaceApi.event(eventId) });
  const { data, isLoading } = useQuery({ queryKey: ['public-races', eventId], queryFn: () => publicRaceApi.races(eventId) });
  // A waiting-list invitation: the first runner takes the place held on its race
  const { data: invitation, error: invitationError } = useQuery({
    queryKey: ['race-waitlist', waitlistToken], queryFn: () => publicRaceApi.waitlist(waitlistToken!), enabled: !!waitlistToken, retry: false,
  });
  const { data: me } = useQuery({ queryKey: ['runner-me'], queryFn: () => runnerApi.me(), enabled: !!signedIn });

  const [runners, setRunners] = useState<RunnerInput[]>([emptyRunner()]);
  const [pay, setPay] = useState<{ paymentMethod: 'mobile_money' | 'card'; payerPhone: string }>({ paymentMethod: 'mobile_money', payerPhone: '' });
  const [busy, setBusy] = useState(false);
  // Meta asks for an explicit opt-in: unticked until ticked
  const [whatsapp, setWhatsapp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PaymentStart | null>(null);
  const tz = event?.timeZone;

  // The account's number and name fill the first runner (often the buyer)
  useEffect(() => {
    if (!me) return;
    setRunners(rs => rs.map((r, i) => (i === 0 && !r.phone ? { ...r, phone: me.phone, firstName: r.firstName || me.firstName || '', lastName: r.lastName || me.lastName || '', email: r.email || me.email || '' } : r)));
  }, [me]);
  useEffect(() => {
    if (invitation) setRunners(rs => rs.map((r, i) => (i === 0 ? { ...r, raceId: invitation.race.id } : r)));
  }, [invitation]);

  if (isLoading || signedIn === null) return <Loader2 className="mx-auto h-8 w-8 animate-spin" />;
  if (!data?.races.length) return <p className="text-center text-[#555]">Cette course n&apos;est pas ouverte aux inscriptions.</p>;

  const open = data.races.filter(r => r.open || r.id === invitation?.race.id);
  const priceOf = (raceId: string) => data.races.find(r => r.id === raceId)?.price?.amount ?? 0;
  const total = runners.reduce((s, r) => s + (r.raceId ? priceOf(r.raceId) : 0), 0);
  const set = (i: number, patch: Partial<RunnerInput>) => setRunners(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const body = {
        runners: runners.map(r => ({ ...r, answers: Object.fromEntries(Object.entries(r.answers).filter(([, a]) => a !== '')) })),
        ...(total > 0 && { paymentMethod: pay.paymentMethod, payerPhone: pay.payerPhone.trim() || undefined }),
        whatsapp,
      };
      // Signed in: the order goes to the account; otherwise to the first runner's number, no SMS code
      const res = signedIn ? await runnerApi.register(eventId, { ...body, waitlistToken }) : await publicRaceApi.register(eventId, { ...body, captcha: takeCaptcha() });
      if (res.redirectUrl) { window.location.href = res.redirectUrl; return; }
      setResult(res);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(runnerError(err, 'Inscription impossible'));
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link href={`/billetterie/${eventId}`} className="mb-6 inline-flex items-center gap-2 text-[15px] underline underline-offset-4">
      <ArrowLeft className="h-4 w-4" /> {event?.name ?? 'La course'}
    </Link>
  );

  if (result?.status === 'CONFIRMED') {
    return (
      <div className="mx-auto max-w-md text-center">
        <CheckCircle2 className="mx-auto h-14 w-14" strokeWidth={1.4} />
        <h1 className="mt-4 text-3xl font-bold">Inscription confirmée</h1>
        <ul className="mt-5 space-y-2 text-left">
          {result.runners?.map(r => (
            <li key={r.id} className="flex items-center justify-between rounded-xl border border-[#ddd] px-4 py-3">
              <span>{r.firstName} {r.lastName}<span className="block text-sm text-[#555]">{r.race.name}</span></span>
              <span className="text-2xl font-black">{r.bibNumber}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[15px] text-[#555]">Chaque coureur reçoit son dossard et son QR de retrait par e-mail.</p>
        {!signedIn && (
          <p className="mt-2 text-[15px] text-[#555]">
            Pour retrouver les dossards dans « Mes inscriptions » ou dans l&apos;appli ZAYA, connecte-toi avec le numéro {runners[0]?.phone} : un code te sera envoyé par SMS.
          </p>
        )}
        <Link href="/courses/mes-inscriptions" className="mt-6 inline-flex h-12 items-center rounded-full bg-black px-8 font-bold uppercase text-white">Mes inscriptions</Link>
      </div>
    );
  }
  if (result?.status === 'PENDING' && result.reference) return <PaymentWait reference={result.reference} mobileMoney={result.paymentMethod === 'mobile_money'} />;

  return (
    <div>
      {back}
      <h1 className="t-title text-[32px] lg:text-[40px]">Inscription</h1>
      <p className="mt-2 text-[16px] text-[#555]">{event?.name}</p>

      {waitlistToken && (
        <p className="mt-5 rounded-xl bg-black px-4 py-3 text-[15px] text-white">
          {invitation
            ? `Une place t'est réservée sur « ${invitation.race.name} » jusqu'au ${raceTime(invitation.expiresAt, tz)}.`
            : invitationError ? 'Cette invitation a expiré ou a déjà servi.' : 'Vérification de ton invitation…'}
        </p>
      )}

      {!signedIn && waitlistToken ? (
        <div className="mt-8"><PhoneSignIn why="Connecte-toi avec le numéro inscrit sur la liste d’attente pour utiliser la place réservée." /></div>
      ) : (
        <form className="mt-8 space-y-8" onSubmit={e => { e.preventDefault(); submit(); }}>
          {runners.map((r, i) => {
            const race = data.races.find(x => x.id === r.raceId);
            return (
              <section key={i} className="rounded-[20px] border border-[#ddd] p-5 sm:p-6">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-xl font-bold">Coureur {i + 1}</h2>
                  {runners.length > 1 && (
                    <button type="button" onClick={() => setRunners(rs => rs.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-sm text-[#555] hover:text-black">
                      <Trash2 className="h-4 w-4" /> Retirer
                    </button>
                  )}
                </div>
                <label className="mb-1.5 block text-sm font-medium">Épreuve *</label>
                <select value={r.raceId} onChange={e => set(i, { raceId: e.target.value, answers: {} })} required disabled={i === 0 && !!invitation} className={`${field} mb-5`}>
                  <option value="" disabled>Choisir l&apos;épreuve</option>
                  {open.map(x => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.distanceKm.toLocaleString('fr-FR')} km · {x.price?.free ? 'gratuit' : money(x.price?.amount ?? 0, data.currency)}{x.minAge ? ` · dès ${x.minAge} ans` : ''}
                    </option>
                  ))}
                </select>
                {race && <p className="-mt-3 mb-5 text-sm text-[#555]">Départ {raceTime(race.startAt, tz, true)}</p>}
                <RunnerFields
                  value={r}
                  onChange={patch => set(i, patch)}
                  tshirtSizes={data.tshirtSizes}
                  questions={r.raceId ? questionsFor(data.customFields, r.raceId) : []}
                  rules={data.rules}
                />
              </section>
            );
          })}

          {runners.length < 50 && (
            <button type="button" onClick={() => setRunners(rs => [...rs, { ...emptyRunner(), emergencyName: rs[0].emergencyName, emergencyPhone: rs[0].emergencyPhone }])} className="inline-flex items-center gap-2 rounded-full border border-black px-5 py-3 text-[15px] font-bold uppercase">
              <Plus className="h-4 w-4" /> Ajouter un coureur
            </button>
          )}

          <section className="rounded-[20px] bg-[#f4f4f4] p-5 sm:p-6">
            <div className="flex items-baseline justify-between">
              <span className="text-lg">{runners.length} coureur{runners.length > 1 ? 's' : ''}</span>
              <span className="text-3xl font-light">{total > 0 ? money(total, data.currency) : 'Gratuit'}</span>
            </div>
            {total > 0 && (
              <div className="mt-5 space-y-3">
                <div className="flex gap-2">
                  {([['mobile_money', 'Mobile money'], ['card', 'Carte bancaire']] as const).map(([m, l]) => (
                    <button key={m} type="button" onClick={() => setPay(p => ({ ...p, paymentMethod: m }))} className={`h-12 flex-1 rounded-xl border text-[15px] font-medium ${pay.paymentMethod === m ? 'border-black bg-black text-white' : 'border-[#ccc] bg-white'}`}>{l}</button>
                  ))}
                </div>
                {pay.paymentMethod === 'mobile_money' && (
                  <input value={pay.payerPhone} onChange={e => setPay(p => ({ ...p, payerPhone: e.target.value }))} inputMode="tel" placeholder={`Numéro qui paie (par défaut ${me?.phone ?? 'celui du coureur 1'})`} className={field} />
                )}
                <p className="text-xs text-[#555]">Les places sont réservées 15 minutes pendant le paiement. Le prix affiché est le prix final.</p>
              </div>
            )}
            <label className="mt-4 flex cursor-pointer items-start gap-2 text-[15px]">
              <input type="checkbox" checked={whatsapp} onChange={e => setWhatsapp(e.target.checked)} className="mt-1 h-4 w-4 flex-shrink-0 accent-black" />
              <span>Recevoir aussi {runners.length > 1 ? 'les dossards' : 'le dossard'} sur WhatsApp, au numéro {runners.length > 1 ? 'de chaque coureur' : 'du coureur'}{signedIn ? ' et de mon compte' : ''}</span>
            </label>
            {!signedIn && <Captcha className="mt-4 flex justify-center" />}
            {error && <p className="mt-4 rounded-xl bg-white px-4 py-3 text-[15px] font-medium text-red-600">{error}</p>}
            <button type="submit" disabled={busy || !runners.every(r => r.raceId)} className="mt-5 flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-black text-lg font-bold uppercase text-white disabled:opacity-50">
              {busy && <Loader2 className="h-5 w-5 animate-spin" />}
              {total > 0 ? `Payer ${money(total, data.currency)}` : 'Confirmer l’inscription'}
            </button>
          </section>
        </form>
      )}
    </div>
  );
}
