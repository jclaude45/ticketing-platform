'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { publicRaceApi } from '@/lib/runner';

/**
 * Follows a race order (or a transfer / deferral fee) until FlexPay settles it: mobile money
 * waits for the runner to confirm on their phone; the places stay held 15 minutes.
 */
export function PaymentWait({ reference, mobileMoney, doneText }: { reference: string; mobileMoney?: boolean; doneText?: string }) {
  const [status, setStatus] = useState<'waiting' | 'done' | 'failed'>('waiting');

  useEffect(() => {
    let stop = false;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      try {
        const s = (await publicRaceApi.paymentStatus(reference)).status;
        if (s === 'COMPLETED') return setStatus('done');
        if (s === 'FAILED' || s === 'CANCELLED') return setStatus('failed');
      } catch { /* network: try again */ }
      // FlexPay may take a moment; past 20 minutes the order has given its places back
      if (Date.now() - started < 20 * 60_000) setTimeout(tick, 4000);
      else setStatus('failed');
    };
    tick();
    return () => { stop = true; };
  }, [reference]);

  if (status === 'done') {
    return (
      <div className="mx-auto max-w-md text-center">
        <CheckCircle2 className="mx-auto h-14 w-14" strokeWidth={1.4} />
        <h1 className="mt-4 text-3xl font-bold">Paiement confirmé</h1>
        <p className="mt-3 text-[16px] text-[#555]">{doneText ?? 'Les dossards sont attribués : chaque coureur reçoit le sien par e-mail, avec son QR de retrait.'}</p>
        <Link href="/courses/mes-inscriptions" className="mt-6 inline-flex h-12 items-center rounded-full bg-black px-8 font-bold uppercase text-white">Mes inscriptions</Link>
      </div>
    );
  }
  if (status === 'failed') {
    return (
      <div className="mx-auto max-w-md text-center">
        <XCircle className="mx-auto h-14 w-14" strokeWidth={1.4} />
        <h1 className="mt-4 text-3xl font-bold">Paiement non abouti</h1>
        <p className="mt-3 text-[16px] text-[#555]">Rien n&apos;a été débité pour cette commande et les places sont libérées. Tu peux recommencer.</p>
        <Link href="/courses/mes-inscriptions" className="mt-6 inline-flex h-12 items-center rounded-full border border-black px-8 font-bold uppercase">Mes inscriptions</Link>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md text-center">
      <Loader2 className="mx-auto h-12 w-12 animate-spin" />
      <h1 className="mt-4 text-3xl font-bold">{mobileMoney ? 'Confirme le paiement sur ton téléphone' : 'Paiement en cours'}</h1>
      <p className="mt-3 text-[16px] text-[#555]">
        {mobileMoney
          ? 'Un message de ton opérateur mobile money te demande de valider le paiement. Les places restent réservées 15 minutes.'
          : 'Nous attendons la confirmation de FlexPay.'}
      </p>
      <p className="mt-4 text-xs text-[#777]">Référence {reference}</p>
    </div>
  );
}
