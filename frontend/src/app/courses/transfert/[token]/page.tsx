'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { PhoneSignIn, useSignedIn } from '@/components/courses/PhoneSignIn';
import { PaymentWait } from '@/components/courses/PaymentWait';
import { RunnerFields, emptyRunner } from '@/components/courses/RunnerFields';
import { publicRaceApi, raceTime, runnerApi, runnerError, type PaymentStart, type RunnerInput } from '@/lib/runner';

/** A bib handed over: the newcomer signs in, fills their record and pays the fee if any */
export default function TransferPage() {
  const { token } = useParams<{ token: string }>();
  const signedIn = useSignedIn();
  const { data: t, isLoading, error } = useQuery({ queryKey: ['race-transfer', token], queryFn: () => publicRaceApi.transfer(token), retry: false });
  const { data: me } = useQuery({ queryKey: ['runner-me'], queryFn: () => runnerApi.me(), enabled: !!signedIn });
  const [runner, setRunner] = useState<RunnerInput>(emptyRunner());
  const [method, setMethod] = useState<'mobile_money' | 'card'>('mobile_money');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PaymentStart | null>(null);

  useEffect(() => {
    if (me) setRunner(r => ({ ...r, phone: r.phone || me.phone, firstName: r.firstName || me.firstName || '', lastName: r.lastName || me.lastName || '', email: r.email || me.email || '' }));
  }, [me]);

  if (isLoading || signedIn === null) return <Loader2 className="mx-auto h-8 w-8 animate-spin" />;
  if (error || !t) return <p className="mx-auto max-w-md text-center text-[16px] text-[#555]">Ce lien de transfert n&apos;est plus valable : il a déjà servi, a été annulé ou la date limite est passée.</p>;
  if (result?.status === 'DONE') {
    return (
      <div className="mx-auto max-w-md text-center">
        <CheckCircle2 className="mx-auto h-14 w-14" strokeWidth={1.4} />
        <h1 className="mt-4 text-3xl font-bold">Le dossard n° {result.bibNumber} est à toi</h1>
        <p className="mt-3 text-[#555]">Retrouve-le avec ton QR de retrait dans « Mes inscriptions ».</p>
        <Link href="/courses/mes-inscriptions" className="mt-6 inline-flex h-12 items-center rounded-full bg-black px-8 font-bold uppercase text-white">Mes inscriptions</Link>
      </div>
    );
  }
  if (result?.reference) return <PaymentWait reference={result.reference} mobileMoney={result.paymentMethod === 'mobile_money'} doneText="Frais payés : le dossard est à toi. Retrouve-le dans « Mes inscriptions »." />;

  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const { raceId: _ignored, ...record } = runner;
      const res = await runnerApi.acceptTransfer(token, { ...record, answers: Object.fromEntries(Object.entries(record.answers).filter(([, a]) => a !== '')) }, t.fee > 0 ? { paymentMethod: method } : {});
      if (res.redirectUrl) { window.location.href = res.redirectUrl; return; }
      setResult(res);
    } catch (err) {
      setMsg(runnerError(err, 'Transfert impossible'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1 className="t-title text-[32px] lg:text-[40px]">Reprendre un dossard</h1>
      <p className="mt-3 text-[17px]">
        <strong>{t.from}</strong> te transmet son inscription à <strong>{t.event.name}</strong> : {t.race.name}, départ {raceTime(t.race.startAt)}
        {t.bibNumber ? `, dossard n° ${t.bibNumber}` : ''}.
      </p>
      <p className="mt-2 text-[15px] text-[#555]">
        {t.fee > 0 ? `Frais de transfert : ${money(t.fee, t.currency)}. ` : 'Sans frais. '}
        Lien valable jusqu&apos;au {new Date(t.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.
        {t.race.minAge ? ` Âge minimum : ${t.race.minAge} ans le jour de la course.` : ''}
      </p>
      {!signedIn ? (
        <div className="mt-8"><PhoneSignIn why="Connecte-toi avec ton numéro : le dossard sera dans « Mes inscriptions » et dans l’appli ZAYA." /></div>
      ) : (
        <form className="mt-8 space-y-6" onSubmit={e => { e.preventDefault(); submit(); }}>
          <section className="rounded-[20px] border border-[#ddd] p-5 sm:p-6">
            <h2 className="mb-4 text-xl font-bold">Ta fiche coureur</h2>
            <RunnerFields value={runner} onChange={p => setRunner(r => ({ ...r, ...p }))} tshirtSizes={t.tshirtSizes} questions={t.customFields} rules={t.rules} />
          </section>
          {t.fee > 0 && (
            <div className="flex gap-2">
              {([['mobile_money', 'Mobile money'], ['card', 'Carte bancaire']] as const).map(([m, l]) => (
                <button key={m} type="button" onClick={() => setMethod(m)} className={`h-12 flex-1 rounded-xl border text-[15px] ${method === m ? 'border-black bg-black text-white' : 'border-[#ccc]'}`}>{l}</button>
              ))}
            </div>
          )}
          {msg && <p className="text-[15px] font-medium text-red-600">{msg}</p>}
          <button type="submit" disabled={busy} className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-black text-lg font-bold uppercase text-white disabled:opacity-50">
            {busy && <Loader2 className="h-5 w-5 animate-spin" />}
            {t.fee > 0 ? `Payer ${money(t.fee, t.currency)} et reprendre le dossard` : 'Reprendre le dossard'}
          </button>
        </form>
      )}
    </div>
  );
}
