'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Loader2, LogOut, Upload } from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { PhoneSignIn, useSignedIn } from '@/components/courses/PhoneSignIn';
import { PaymentWait } from '@/components/courses/PaymentWait';
import { field } from '@/components/courses/RunnerFields';
import { Stars } from '@/components/courses/Stars';
import { certificateUrl, raceTime, runnerApi, runnerError, type MyRegistration, type PaymentStart } from '@/lib/runner';

const ordinal = (n: number | null, sex: string) => (n === 1 ? (sex === 'F' ? '1re' : '1er') : `${n}e`);

const STATUS: Record<MyRegistration['status'], string> = {
  CONFIRMED: 'Inscrit', PENDING_PAYMENT: 'Paiement en cours', TRANSFERRED: 'Dossard transmis', DEFERRED: 'Reporté',
};
const CERT: Record<string, string> = { TO_PROVIDE: 'à déposer', PENDING: 'en vérification', APPROVED: 'validé', REJECTED: 'refusé' };
const day = (iso: string | null, tz: string) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { timeZone: tz, day: 'numeric', month: 'long' }) : '');

/** « Mes inscriptions »: the runners of this account, their bibs and what they can still do */
export default function MyRegistrationsPage() {
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['my-registrations'], queryFn: () => runnerApi.mine(), enabled: !!signedIn });
  const [paying, setPaying] = useState<PaymentStart | null>(null);

  if (signedIn === null) return <Loader2 className="mx-auto h-8 w-8 animate-spin" />;
  if (!signedIn) return <PhoneSignIn title="Mes inscriptions" why="Connecte-toi avec le numéro utilisé pour t’inscrire : tu retrouves tes dossards, ton QR de retrait et ton certificat médical." />;
  if (paying?.reference) return <PaymentWait reference={paying.reference} mobileMoney={paying.paymentMethod === 'mobile_money'} doneText="Paiement reçu : c’est enregistré." />;

  const refresh = () => qc.invalidateQueries({ queryKey: ['my-registrations'] });

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="t-title text-[32px] lg:text-[40px]">Mes inscriptions</h1>
        <button type="button" onClick={() => runnerApi.signOut()} className="inline-flex items-center gap-2 text-[15px] text-[#555] underline underline-offset-4">
          <LogOut className="h-4 w-4" /> Me déconnecter
        </button>
      </div>
      {isLoading ? (
        <Loader2 className="mx-auto mt-10 h-8 w-8 animate-spin" />
      ) : error ? (
        <p className="mt-8 text-[#555]">{runnerError(error, 'Impossible de charger tes inscriptions.')}</p>
      ) : !data?.length ? (
        <p className="mt-8 text-[16px] text-[#555]">Aucune inscription avec ce numéro. <Link href="/billetterie" className="underline">Trouver une course</Link></p>
      ) : (
        <div className="mt-8 space-y-6">
          {data.map(r => <RegistrationCard key={r.id} r={r} onChange={refresh} onPay={setPaying} />)}
        </div>
      )}
    </div>
  );
}

function RegistrationCard({ r, onChange, onPay }: { r: MyRegistration; onChange: () => void; onPay: (p: PaymentStart) => void }) {
  const tz = r.event.timeZone;
  const [open, setOpen] = useState<'transfer' | 'deferral' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      await action();
      setMsg({ ok: true, text: ok }); setOpen(null); onChange();
    } catch (err) {
      setMsg({ ok: false, text: runnerError(err, 'Action impossible') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="overflow-hidden rounded-[20px] border border-[#ddd]">
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:p-6">
        <div className="min-w-0 flex-1">
          <p className="text-sm uppercase tracking-wide text-[#777]">{r.event.name}</p>
          <h2 className="mt-1 text-2xl font-bold">{r.firstName} {r.lastName}</h2>
          <p className="text-[15px] text-[#555]">{r.race.name} · départ {raceTime(r.race.startAt, tz, true)}</p>
          <p className="mt-3 inline-block rounded-full bg-black px-3 py-1 text-xs font-bold uppercase text-white">{STATUS[r.status]}</p>
          {r.status === 'PENDING_PAYMENT' && r.payment && (
            <button type="button" onClick={() => onPay({ status: 'PENDING', reference: r.payment!.reference })} className="ml-2 text-sm underline">Suivre le paiement</button>
          )}
          {r.checkedInAt && <p className="mt-2 text-sm text-[#555]">Dossard retiré le {day(r.checkedInAt, tz)}</p>}
          {r.result && (
            <div className="mt-4 rounded-[14px] bg-[#FFDD00] p-4">
              {r.result.status === 'FINISHED' ? (
                <>
                  <p className="text-sm font-semibold uppercase tracking-wide">Arrivé · {r.result.officialTime || r.result.netTime}</p>
                  <p className="mt-1 text-[15px]">
                    {[
                      `${ordinal(r.result.overallRank, r.result.sex)} au général`,
                      r.result.sexRank && `${ordinal(r.result.sexRank, r.result.sex)} ${r.result.sex === 'F' ? 'femme' : 'homme'}`,
                      r.result.categoryRank && `${ordinal(r.result.categoryRank, r.result.sex)} en ${r.result.category}`,
                    ].filter(Boolean).join(' · ')}
                  </p>
                  <a href={certificateUrl(r.event.id, r.result.id)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-semibold underline underline-offset-4">Mon certificat de finisher (PDF)</a>
                </>
              ) : (
                <p className="text-sm font-semibold">{{ DNF: 'Abandon', DNS: 'Non partant', DSQ: 'Disqualifié' }[r.result.status]}</p>
              )}
              <Link href={`/courses/${r.event.id}/resultats`} className="mt-1 block text-sm underline underline-offset-4">Tous les résultats</Link>
            </div>
          )}
          {r.canReview && <ReviewForm r={r} />}
        </div>
        {r.qr && r.bibNumber && (
          <div className="flex flex-col items-center sm:w-[200px]">
            <p className="text-5xl font-black leading-none">{r.bibNumber}</p>
            <QRCodeSVG value={r.qr} size={150} level="M" className="mt-3" />
            <p className="mt-2 text-center text-xs text-[#777]">À présenter au retrait du dossard</p>
          </div>
        )}
      </div>

      {r.status === 'CONFIRMED' && (
        <div className="space-y-4 border-t border-[#ddd] bg-[#fafafa] p-5 sm:p-6">
          {r.certificate && (
            <div>
              <p className="font-semibold">Certificat médical : {CERT[r.certificate.status]}</p>
              {r.certificate.status === 'REJECTED' && r.certificate.note && <p className="text-sm text-red-600">Motif : {r.certificate.note}</p>}
              {r.certificate.deadline && r.certificate.status !== 'APPROVED' && <p className="text-sm text-[#555]">À déposer avant le {day(r.certificate.deadline, tz)}. Sans certificat validé, le dossard n&apos;est pas remis.</p>}
              {r.certificate.canSend && (
                <FilePick label={r.certificate.status === 'TO_PROVIDE' ? 'Déposer le certificat' : 'Déposer un nouveau certificat'} busy={busy}
                  onFile={f => run(() => runnerApi.sendCertificate(r.id, f), 'Certificat envoyé : l’organisateur va le vérifier.')} />
              )}
            </div>
          )}
          {r.files.map(f => (
            <div key={f.id}>
              <p className="font-semibold">{f.label}{f.required ? ' *' : ''} : {f.sent ? 'envoyé' : 'à envoyer'}</p>
              <FilePick label={f.sent ? 'Remplacer le fichier' : 'Envoyer le fichier'} busy={busy}
                onFile={file => run(() => runnerApi.sendAnswerFile(r.id, f.id, file), 'Fichier envoyé.')} />
            </div>
          ))}

          {r.transfer.pending ? (
            <p className="text-[15px]">
              Transfert proposé à <strong>{r.transfer.pending.to}</strong>, en attente de sa fiche.{' '}
              {!r.transfer.pending.paying && <button type="button" disabled={busy} onClick={() => run(() => runnerApi.cancelTransfer(r.id), 'Transfert annulé.')} className="underline">Annuler</button>}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {r.transfer.allowed && <button type="button" onClick={() => setOpen(open === 'transfer' ? null : 'transfer')} className="rounded-full border border-black px-4 py-2 text-sm font-bold uppercase">Transférer mon dossard</button>}
              {r.deferral.allowed && <button type="button" onClick={() => setOpen(open === 'deferral' ? null : 'deferral')} className="rounded-full border border-black px-4 py-2 text-sm font-bold uppercase">Reporter</button>}
            </div>
          )}
          {open === 'transfer' && <TransferForm r={r} busy={busy} onSend={(to) => run(() => runnerApi.startTransfer(r.id, to), 'Lien envoyé au repreneur : ton dossard lui passe quand il a rempli sa fiche.')} />}
          {open === 'deferral' && (
            <DeferralForm r={r} busy={busy} onSend={async (reason, proof, method) => {
              setBusy(true); setMsg(null);
              try {
                const res = await runnerApi.defer(r.id, reason, proof, { paymentMethod: method });
                if (res.redirectUrl) { window.location.href = res.redirectUrl; return; }
                if (res.status === 'PENDING') onPay(res);
                else { setMsg({ ok: true, text: 'Inscription reportée : ta place est libérée.' }); setOpen(null); onChange(); }
              } catch (err) {
                setMsg({ ok: false, text: runnerError(err, 'Report impossible') });
              } finally {
                setBusy(false);
              }
            }} />
          )}
          {msg && <p className={`text-[15px] font-medium ${msg.ok ? '' : 'text-red-600'}`}>{msg.text}</p>}
        </div>
      )}
    </article>
  );
}

function FilePick({ label, busy, onFile }: { label: string; busy: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="mt-2 inline-flex items-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-bold uppercase text-white disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {label}
      </button>
      <span className="ml-2 text-xs text-[#777]">PDF, JPG ou PNG, 5 Mo au plus</span>
    </>
  );
}

function TransferForm({ r, busy, onSend }: { r: MyRegistration; busy: boolean; onSend: (to: { email?: string; phone?: string }) => void }) {
  const [to, setTo] = useState('');
  const isEmail = to.includes('@');
  return (
    <form className="space-y-3 rounded-xl bg-white p-4" onSubmit={e => { e.preventDefault(); onSend(isEmail ? { email: to.trim() } : { phone: to.trim() }); }}>
      <p className="text-sm text-[#555]">
        Le repreneur reçoit un lien, remplit sa fiche{r.transfer.fee > 0 ? ` et paie ${money(r.transfer.fee, r.event.currency)} de frais` : ''}. Ton numéro de dossard lui passe, ton QR ne marchera plus. Possible jusqu&apos;au {day(r.transfer.deadline, r.event.timeZone)}.
      </p>
      <input value={to} onChange={e => setTo(e.target.value)} required placeholder="E-mail ou téléphone du repreneur" className={field} />
      <button type="submit" disabled={busy} className="h-11 rounded-full bg-black px-6 text-sm font-bold uppercase text-white disabled:opacity-50">Envoyer le lien</button>
    </form>
  );
}

function DeferralForm({ r, busy, onSend }: { r: MyRegistration; busy: boolean; onSend: (reason: string, proof: File, method: 'mobile_money' | 'card') => void }) {
  const [reason, setReason] = useState('INJURY');
  const [proof, setProof] = useState<File | null>(null);
  const [method, setMethod] = useState<'mobile_money' | 'card'>('mobile_money');
  return (
    <form className="space-y-3 rounded-xl bg-white p-4" onSubmit={e => { e.preventDefault(); if (proof) onSend(reason, proof, method); }}>
      <p className="text-sm text-[#555]">
        Ta place et ton dossard sont libérés pour cette édition{r.deferral.fee > 0 ? `, contre ${money(r.deferral.fee, r.event.currency)} de frais` : ''}. Possible jusqu&apos;au {day(r.deferral.deadline, r.event.timeZone)}.
      </p>
      <select value={reason} onChange={e => setReason(e.target.value)} className={field}>
        <option value="INJURY">Blessure</option>
        <option value="MEDICAL">Raison médicale</option>
        <option value="PREGNANCY">Grossesse</option>
      </select>
      <label className="block text-sm">Justificatif (PDF, JPG ou PNG) *
        <input type="file" accept="application/pdf,image/jpeg,image/png" required onChange={e => setProof(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm" />
      </label>
      {r.deferral.fee > 0 && (
        <div className="flex gap-2">
          {([['mobile_money', 'Mobile money'], ['card', 'Carte']] as const).map(([m, l]) => (
            <button key={m} type="button" onClick={() => setMethod(m)} className={`h-11 flex-1 rounded-xl border text-sm ${method === m ? 'border-black bg-black text-white' : 'border-[#ccc]'}`}>{l}</button>
          ))}
        </div>
      )}
      <button type="submit" disabled={busy || !proof} className="h-11 rounded-full bg-black px-6 text-sm font-bold uppercase text-white disabled:opacity-50">
        {r.deferral.fee > 0 ? `Payer ${money(r.deferral.fee, r.event.currency)} et reporter` : 'Reporter mon inscription'}
      </button>
    </form>
  );
}

const REVIEW_STATUS = {
  PENDING: 'En attente de validation par l’organisateur',
  APPROVED: 'Publié sur la page de la course',
  REJECTED: 'Non publié par l’organisateur',
} as const;

/** An arrived runner's review of the race: stars and a few words, shown once the organizer approves */
function ReviewForm({ r }: { r: MyRegistration }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(!r.review);
  const [rating, setRating] = useState(r.review?.rating ?? 0);
  const [comment, setComment] = useState(r.review?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true); setError(null);
    try {
      await runnerApi.saveReview(r.id, { rating, comment });
      await qc.invalidateQueries({ queryKey: ['my-registrations'] });
      setEditing(false);
    } catch (err) {
      setError(runnerError(err, 'Avis non enregistré'));
    } finally {
      setBusy(false);
    }
  };

  if (!editing && r.review) {
    return (
      <div className="mt-4 rounded-[14px] border border-[#ddd] p-4">
        <p className="text-sm font-semibold">Ton avis sur la course</p>
        <div className="mt-1"><Stars value={r.review.rating} /></div>
        {r.review.comment && <p className="mt-1 whitespace-pre-line text-[15px] text-[#333]">{r.review.comment}</p>}
        <p className="mt-2 text-sm text-[#555]">{REVIEW_STATUS[r.review.status]}{r.review.note ? ` : ${r.review.note}` : ''}</p>
        <button type="button" onClick={() => setEditing(true)} className="mt-1 text-sm underline underline-offset-4">Modifier</button>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-[14px] border border-[#ddd] p-4">
      <p className="text-sm font-semibold">Ton avis sur la course</p>
      <p className="text-sm text-[#555]">Publié sur la page de la course après validation par l’organisateur, avec ton prénom et l’initiale de ton nom.</p>
      <div className="mt-2"><Stars value={rating} onChange={setRating} size={26} /></div>
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value.slice(0, 1000))}
        rows={3}
        placeholder="Parcours, organisation, ambiance…"
        className="mt-2 w-full rounded-[12px] border border-[#ccc] p-3 text-[16px] outline-none focus:border-black"
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="mt-2 flex items-center gap-3">
        <button type="button" disabled={!rating || busy} onClick={save} className="rounded-full bg-black px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">
          {busy ? 'Envoi…' : r.review ? 'Envoyer la modification' : 'Envoyer mon avis'}
        </button>
        {r.review && <button type="button" onClick={() => setEditing(false)} className="text-sm underline underline-offset-4">Annuler</button>}
      </div>
    </div>
  );
}
