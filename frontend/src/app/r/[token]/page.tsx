'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, Loader2, MapPin, Package } from 'lucide-react';
import { INCLUDED_NAMES, raceTime } from '@/lib/runner';

interface LinkedRegistration {
  status: 'CONFIRMED' | 'PENDING_PAYMENT';
  firstName: string; lastName: string; bibNumber: number | null; tshirtSize: string | null; checkedInAt: string | null;
  race: { name: string; distanceKm: number; startAt: string };
  event: { id: string; name: string; venue: string; city: string; timeZone: string; bannerUrl: string | null };
  included: string[];
  pickup: { place: string | null; hours: string | null; mapUrl: string | null } | null;
  certificate: { status: 'TO_PROVIDE' | 'PENDING' | 'APPROVED' | 'REJECTED'; deadline: string | null } | null;
  qr: string | null;
  result: { status: string; time: string; overallRank: number | null } | null;
}

const CERTIFICATE: Record<string, string> = {
  TO_PROVIDE: 'Certificat médical à envoyer',
  PENDING: 'Certificat médical en cours de vérification',
  APPROVED: 'Certificat médical validé',
  REJECTED: 'Certificat médical refusé : envoyez-en un autre',
};

/**
 * A runner's registration opened from their personal link (race SMS and e-mails): bib, pickup
 * QR, what is included and the pickup, without signing in (no SMS code)
 */
export default function RunnerLinkPage() {
  const { token } = useParams<{ token: string }>();
  const { data: r, isLoading, error } = useQuery({
    queryKey: ['runner-link', token],
    queryFn: async () => {
      const res = await axios.get(`/api/public/registrations/${token}`);
      return (res.data?.data ?? res.data) as LinkedRegistration;
    },
    retry: false,
  });

  return (
    <div className="min-h-screen bg-white px-6 pb-16 pt-10 text-black">
      <div className="mx-auto max-w-[440px]">
        {isLoading && <Loader2 className="mx-auto mt-24 h-10 w-10 animate-spin" />}
        {error && (
          <div className="mt-24 text-center">
            <h1 className="text-2xl font-black uppercase">Lien expiré</h1>
            <p className="mt-3 text-[15px] text-[#555]">
              Cette inscription a été transférée, reportée ou annulée, ou le lien est incomplet.
            </p>
            <Link href="/courses/mes-inscriptions" className="mt-6 inline-flex h-12 items-center rounded-full bg-black px-8 font-bold uppercase text-white">Mes inscriptions</Link>
          </div>
        )}
        {r && (
          <>
            <p className="text-sm font-semibold uppercase tracking-wide text-[#555]">{r.event.name}</p>
            <h1 className="mt-1 text-3xl font-black uppercase leading-none tracking-tight">{r.firstName} {r.lastName}</h1>

            <div className="mt-6 overflow-hidden rounded-[22px] border border-black">
              <div className="bg-black px-5 py-4 text-white">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#ffb061]">Dossard · {r.race.name}</p>
                <p className="text-6xl font-black leading-none">{r.bibNumber ?? '—'}</p>
              </div>
              <div className="space-y-1 px-5 py-4 text-[15px]">
                <p><span className="text-[#555]">Départ :</span> <strong>{raceTime(r.race.startAt, r.event.timeZone, true)}</strong></p>
                <p><span className="text-[#555]">Lieu :</span> {[r.event.venue, r.event.city].filter(Boolean).join(', ')}</p>
                {r.tshirtSize && <p><span className="text-[#555]">T-shirt :</span> {r.tshirtSize}</p>}
              </div>
              {r.status === 'PENDING_PAYMENT' ? (
                <p className="border-t border-[#ddd] px-5 py-4 text-[15px]">Paiement en attente : le QR de retrait s&apos;affichera une fois l&apos;inscription payée.</p>
              ) : r.qr ? (
                <div className="flex flex-col items-center border-t border-[#ddd] px-5 py-5">
                  <QRCodeSVG value={r.qr} size={220} level="M" includeMargin={false} bgColor="#ffffff" fgColor="#000000" />
                  <p className="mt-3 text-center text-sm font-semibold">Présentez ce QR au retrait du dossard</p>
                </div>
              ) : (
                <p className="flex items-center gap-2 border-t border-[#ddd] px-5 py-4 text-[15px]"><CheckCircle2 className="h-5 w-5" /> Dossard retiré</p>
              )}
            </div>

            {r.included.length > 0 && (
              <section className="mt-6">
                <h2 className="flex items-center gap-2 text-lg font-bold"><Package className="h-5 w-5" /> L&apos;inscription comprend</h2>
                <ul className="mt-2 list-disc space-y-1 pl-6 text-[15px]">{r.included.map(i => <li key={i}>{INCLUDED_NAMES[i] ?? i}</li>)}</ul>
              </section>
            )}

            <section className="mt-6">
              <h2 className="flex items-center gap-2 text-lg font-bold"><MapPin className="h-5 w-5" /> Retrait du dossard</h2>
              <p className="mt-2 whitespace-pre-line text-[15px]">
                {r.pickup?.place || 'Sur place, le jour de la course'}
                {r.pickup?.hours ? `\n${r.pickup.hours}` : ''}
              </p>
              {r.pickup?.mapUrl && <a href={r.pickup.mapUrl} className="mt-1 inline-block text-[15px] underline underline-offset-4">Ouvrir le plan</a>}
            </section>

            {r.certificate && r.certificate.status !== 'APPROVED' && (
              <p className="mt-6 rounded-xl bg-[#fff2e8] px-4 py-3 text-[15px] font-semibold text-[#b45309]">{CERTIFICATE[r.certificate.status]}</p>
            )}

            {r.result && (
              <section className="mt-6">
                <h2 className="text-lg font-bold">Mon résultat</h2>
                <p className="mt-1 text-3xl font-black">{r.result.status === 'FINISHED' ? r.result.time : r.result.status}</p>
                {r.result.overallRank && <p className="text-[15px] text-[#555]">{r.result.overallRank}ᵉ au général</p>}
              </section>
            )}

            <div className="mt-8 space-y-3">
              <Link href="/courses/mes-inscriptions" className="flex h-12 items-center justify-center rounded-full border border-black font-bold uppercase">
                Certificat, transfert, report
              </Link>
              <p className="text-center text-xs text-[#777]">Ces démarches demandent de vous connecter avec votre numéro (code par SMS).</p>
              <Link href={`/billetterie/${r.event.id}`} className="block text-center text-[15px] underline underline-offset-4">Voir la course</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
