'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Download, FileText, Loader2, Send, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { money } from '@/components/billing/payout-format';
import { Pill, RaceNav, dateFr, inputClass, runnersListKey } from '@/components/races/race-ui';
import { apiError, CERTIFICATE_STATUS, racesApi, RUNNER_CHANNELS, RUNNER_STATUS, saveBlob, type RunnerChannel, type RunnerDetail } from '@/lib/races';
import { smsSegments, toGsm } from '@/lib/gsm';
import { DEFAULT_TIME_ZONE } from '@/lib/timezone';
import { formatDrcPhone } from '@/lib/phone';
import { useEvent } from '@/hooks/useEvents';
import { cn } from '@/lib/utils';

const DEFERRAL_REASONS: Record<string, string> = { INJURY: 'Blessure', MEDICAL: 'Raison médicale', PREGNANCY: 'Grossesse' };

/** A line of the runner's history, in words */
function historyLine(h: RunnerDetail['history'][number], currency: string): string {
  const d = h.data ?? {};
  switch (h.action) {
    case 'confirmed': return `Inscription confirmée, dossard n° ${d.bibNumber}`;
    case 'certificate_sent': return d.previous === 'REJECTED' ? 'Nouveau certificat déposé' : 'Certificat déposé';
    case 'certificate_approved': return 'Certificat validé';
    case 'certificate_rejected': return `Certificat refusé : ${d.reason ?? ''}`;
    case 'certificate_reminder': return `Relance certificat (J-${d.days})`;
    case 'bib_changed': return `Dossard changé : ${d.from ?? '—'} → ${d.to}`;
    case 'transfer_started': return `Transfert proposé à ${d.toEmail ?? formatDrcPhone(d.toPhone ?? '')}`;
    case 'transferred': return `Dossard n° ${d.bibNumber} transmis à ${d.name}`;
    case 'transferred_from': return `Dossard repris de ${d.previous?.firstName} ${d.previous?.lastName}`;
    case 'deferral_requested': return `Report demandé (${DEFERRAL_REASONS[d.reason] ?? d.reason})`;
    case 'deferred': return 'Inscription reportée, place libérée';
    case 'refunded': return d.amount ? `Remboursé : ${money(d.amount, d.currency ?? currency)}` : 'Remboursé avec sa commande';
    case 'cancelled': return 'Inscription annulée par l\'organisateur';
    case 'bib_picked_up': return `Dossard n° ${d.bibNumber} remis au retrait`;
    default: return h.action;
  }
}

const ACTOR: Record<string, string> = { customer: 'coureur', organizer: 'organisateur', controller: 'contrôleur', system: 'ZAYA' };

export default function RunnerPage() {
  const { id: eventId, runnerId } = useParams<{ id: string; runnerId: string }>();
  const qc = useQueryClient();
  const { data: event } = useEvent(eventId);
  const tz = event?.timeZone ?? DEFAULT_TIME_ZONE;
  const currency = event?.currency ?? 'USD';
  const { data: r, isLoading } = useQuery({ queryKey: ['race-runner', eventId, runnerId], queryFn: () => racesApi.runner(eventId, runnerId) });

  const [bib, setBib] = useState('');
  const [reason, setReason] = useState('');
  const [refusing, setRefusing] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);
  const [preview, setPreview] = useState<{ url: string; type: string } | null>(null);

  // Back to the list as it was left (filters, search, page)
  const [listHref, setListHref] = useState(`/dashboard/events/${eventId}/course/coureurs`);
  useEffect(() => {
    try {
      const q = sessionStorage.getItem(runnersListKey(eventId));
      if (q) setListHref(`/dashboard/events/${eventId}/course/coureurs?${q}`);
    } catch { /* storage blocked: the plain list */ }
  }, [eventId]);

  useEffect(() => { if (r) setBib(r.bibNumber ? String(r.bibNumber) : ''); }, [r]);
  // The certificate is shown from a private blob, released when leaving
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['race-runner', eventId, runnerId] });
    qc.invalidateQueries({ queryKey: ['race-runners', eventId] });
    qc.invalidateQueries({ queryKey: ['race-dashboard', eventId] });
  };
  const fail = (fallback: string) => (err: unknown) => toast.error(apiError(err, fallback));

  const showCertificate = async () => {
    try {
      const blob = await racesApi.file(eventId, runnerId, 'certificate');
      setPreview({ url: URL.createObjectURL(blob), type: blob.type });
    } catch {
      toast.error('Certificat illisible');
    }
  };
  const download = async (kind: string, label: string) => {
    try {
      const blob = await racesApi.file(eventId, runnerId, kind);
      const ext = blob.type === 'application/pdf' ? 'pdf' : blob.type === 'image/png' ? 'png' : 'jpg';
      saveBlob(blob, `${r?.lastName}-${r?.firstName}-${label}.${ext}`.replace(/\s+/g, '_'));
    } catch {
      toast.error('Fichier illisible');
    }
  };

  const review = useMutation({
    mutationFn: (decision: 'APPROVED' | 'REJECTED') => racesApi.reviewCertificate(eventId, runnerId, decision, reason.trim() || undefined),
    onSuccess: (_, decision) => {
      toast.success(decision === 'APPROVED' ? 'Certificat validé' : 'Certificat refusé : le coureur est prévenu par e-mail');
      setRefusing(false); setReason(''); setPreview(null); refresh();
    },
    onError: fail('Décision impossible'),
  });
  const changeBib = useMutation({
    mutationFn: () => racesApi.updateRunner(eventId, runnerId, { bibNumber: Number(bib) }),
    onSuccess: () => { toast.success('Dossard modifié'); refresh(); },
    onError: fail('Dossard non modifié'),
  });
  const cancel = useMutation({
    mutationFn: () => racesApi.updateRunner(eventId, runnerId, { status: 'CANCELLED' }),
    onSuccess: () => { toast.success('Inscription annulée : la place est libérée'); refresh(); },
    onError: fail('Annulation impossible'),
  });
  const refund = useMutation({
    mutationFn: () => racesApi.refundRunner(eventId, r!.paymentId!, runnerId, refundReason.trim() || undefined),
    onSuccess: (res) => { toast.success(`Remboursement de ${money(res.amount, res.currency)} demandé`); setRefunding(false); refresh(); },
    onError: fail('Remboursement impossible'),
  });

  const back = (
    <>
      <RaceNav eventId={eventId} />
      <Link href={listHref} className="inline-flex items-center gap-2 rounded-full border border-gray-300 px-4 py-2 text-sm font-semibold text-black transition-colors hover:border-black dark:border-gray-600 dark:text-white dark:hover:border-white">
        <ArrowLeft className="h-4 w-4" /> Retour à la liste des coureurs
      </Link>
    </>
  );

  if (isLoading || !r) {
    return <div>{back}<div className="flex h-60 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div></div>;
  }

  const confirmed = r.status === 'CONFIRMED';
  const canRefund = confirmed && !!r.paymentId && r.payment?.status === 'COMPLETED' && r.price > 0 && !r.refund;
  const age = (() => {
    const b = new Date(r.birthDate);
    const n = new Date();
    return n.getFullYear() - b.getFullYear() - (n < new Date(n.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
  })();
  const fileAnswers = r.answers.filter(a => a.type === 'FILE');

  return (
    <div className="space-y-6 pb-10">
      <div>{back}</div>

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-gray-200 pb-5 dark:border-gray-800">
        <div>
          <p className="text-5xl font-black leading-none tracking-tight text-black dark:text-white">{r.bibNumber ?? '—'}</p>
          <h1 className="mt-3 text-2xl font-bold text-black dark:text-white">{r.firstName} {r.lastName}</h1>
          <p className="text-sm text-gray-500">{r.race.name} · {r.tierLabel} {r.price > 0 ? money(r.price, currency) : '(gratuit)'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Pill cls={RUNNER_STATUS[r.status].cls}>{RUNNER_STATUS[r.status].label}</Pill>
          <Pill cls={CERTIFICATE_STATUS[r.certificateStatus].cls}>Certificat {CERTIFICATE_STATUS[r.certificateStatus].label.toLowerCase()}</Pill>
          {r.checkedInAt && <Pill cls="bg-black text-white dark:bg-white dark:text-black">Dossard retiré {dateFr(r.checkedInAt, tz)}</Pill>}
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-xs uppercase tracking-[0.1em] text-gray-400">Fiche</h2>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {[
                ['Naissance', `${new Date(r.birthDate).toLocaleDateString('fr-FR', { timeZone: 'UTC' })} (${age} ans)`],
                ['Sexe', r.sex === 'F' ? 'Femme' : 'Homme'],
                ['Nationalité', r.nationality],
                ['Club', r.club ?? '—'],
                ['Téléphone', formatDrcPhone(r.phone)],
                ['E-mail', r.email],
                ['Contact d\'urgence', `${r.emergencyName} · ${formatDrcPhone(r.emergencyPhone)}`],
                ['T-shirt', r.tshirtSize ?? '—'],
                ['Commande', r.payment ? `${r.orderRef} · ${r.payment.holderName}` : `${r.orderRef} (gratuite)`],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-gray-500">{k}</dt>
                  <dd className="truncate font-medium text-black dark:text-white">{v}</dd>
                </div>
              ))}
              {r.answers.filter(a => a.type !== 'FILE').map(a => (
                <div key={a.id} className="min-w-0">
                  <dt className="text-gray-500">{a.label}</dt>
                  <dd className="font-medium text-black dark:text-white">{typeof a.value === 'boolean' ? (a.value ? 'Oui' : 'Non') : String(a.value)}</dd>
                </div>
              ))}
            </dl>
            {fileAnswers.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {fileAnswers.map(a => (
                  <button key={a.id} type="button" onClick={() => download(`answer-${a.id}`, a.label)} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 px-3 text-sm hover:border-black dark:border-gray-700">
                    <FileText className="h-4 w-4" /> {a.label}
                  </button>
                ))}
              </div>
            )}
          </section>

          <RunnerMessages eventId={eventId} runner={r} onDone={() => qc.invalidateQueries({ queryKey: ['race-runner', eventId, runnerId] })} />

          {r.hasCertificate && (
            <section>
              <h2 className="mb-3 text-xs uppercase tracking-[0.1em] text-gray-400">Certificat médical</h2>
              {r.certificateNote && r.certificateStatus === 'REJECTED' && <p className="mb-3 text-sm text-red-600">Refusé : {r.certificateNote}</p>}
              {preview ? (
                <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800">
                  {preview.type === 'application/pdf'
                    ? <iframe src={preview.url} title="Certificat médical" className="h-[520px] w-full" />
                    // eslint-disable-next-line @next/next/no-img-element
                    : <img src={preview.url} alt="Certificat médical" className="max-h-[520px] w-full object-contain" />}
                </div>
              ) : (
                <button type="button" onClick={showCertificate} className="inline-flex h-10 items-center gap-2 rounded-full border border-gray-200 px-4 text-sm font-medium hover:border-black dark:border-gray-700">
                  <FileText className="h-4 w-4" /> Voir le certificat
                </button>
              )}
              {r.certificateStatus === 'PENDING' && (
                <div className="mt-4 space-y-3">
                  {refusing && (
                    <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={500} autoFocus placeholder="Motif du refus, lu par le coureur (ex. : certificat de plus d'un an)" className={cn(inputClass, 'resize-none')} />
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!refusing && (
                      <button type="button" disabled={review.isPending} onClick={() => review.mutate('APPROVED')} className="btn-primary h-11 gap-2"><Check className="h-4 w-4" /> Valider</button>
                    )}
                    <button
                      type="button"
                      disabled={review.isPending || (refusing && !reason.trim())}
                      onClick={() => (refusing ? review.mutate('REJECTED') : setRefusing(true))}
                      className="inline-flex h-11 items-center gap-2 rounded-full border border-red-300 px-5 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40 dark:border-red-800 dark:hover:bg-red-950"
                    >
                      <X className="h-4 w-4" /> {refusing ? 'Confirmer le refus' : 'Refuser'}
                    </button>
                    {refusing && <button type="button" onClick={() => { setRefusing(false); setReason(''); }} className="h-11 px-3 text-sm text-gray-500">Annuler</button>}
                  </div>
                </div>
              )}
            </section>
          )}

          <section>
            <h2 className="mb-3 text-xs uppercase tracking-[0.1em] text-gray-400">Historique</h2>
            <ol className="space-y-3 border-l border-gray-200 pl-4 dark:border-gray-800">
              {r.history.map(h => (
                <li key={h.id} className="text-sm">
                  <p className="font-medium text-black dark:text-white">{historyLine(h, currency)}</p>
                  <p className="text-xs text-gray-500">{dateFr(h.createdAt, tz)} · {ACTOR[h.actorType] ?? h.actorType}</p>
                </li>
              ))}
            </ol>
            {r.transferredFromId && (
              <Link href={`/dashboard/events/${eventId}/course/coureurs/${r.transferredFromId}`} className="mt-3 inline-block text-sm underline underline-offset-4">Voir la fiche de l'ancien titulaire</Link>
            )}
            {r.transfers.find(t => t.newParticipantId) && (
              <Link href={`/dashboard/events/${eventId}/course/coureurs/${r.transfers.find(t => t.newParticipantId)!.newParticipantId}`} className="mt-3 inline-block text-sm underline underline-offset-4">Voir la fiche du repreneur</Link>
            )}
            {r.deferral && (
              <button type="button" onClick={() => download('deferral', 'justificatif-report')} className="mt-3 flex items-center gap-1.5 text-sm underline underline-offset-4">
                <Download className="h-4 w-4" /> Justificatif du report
              </button>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          {confirmed && (
            <section className="rounded-[18px] border border-gray-200 p-5 dark:border-gray-800">
              <h2 className="font-bold text-black dark:text-white">Dossard</h2>
              <p className="mt-1 text-xs text-gray-500">Plage de « {r.race.name} » : {r.race.bibStart}–{r.race.bibEnd}</p>
              <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); changeBib.mutate(); }}>
                <input type="number" min={r.race.bibStart} max={r.race.bibEnd} value={bib} onChange={e => setBib(e.target.value)} className={inputClass} />
                <button type="submit" disabled={!bib || Number(bib) === r.bibNumber || changeBib.isPending} className="btn-primary h-12 px-4">OK</button>
              </form>
            </section>
          )}

          {r.refund && (
            <section className="rounded-[18px] border border-gray-200 p-5 text-sm dark:border-gray-800">
              <h2 className="font-bold text-black dark:text-white">Remboursement</h2>
              <p className="mt-1 text-gray-500">
                {money(r.refund.amount, r.refund.currency)} · {r.refund.status === 'PAID' ? `versé le ${dateFr(r.refund.paidAt, tz, false)}` : 'virement en cours par ZAYA'}
              </p>
            </section>
          )}

          {confirmed && (
            <section className="space-y-3 rounded-[18px] border border-gray-200 p-5 dark:border-gray-800">
              <h2 className="font-bold text-black dark:text-white">Inscription</h2>
              {canRefund && !refunding && (
                <button type="button" onClick={() => setRefunding(true)} className="h-11 w-full rounded-full border border-gray-200 text-sm font-semibold hover:border-black dark:border-gray-700">
                  Rembourser ce coureur
                </button>
              )}
              {refunding && (
                <form className="space-y-2" onSubmit={e => { e.preventDefault(); refund.mutate(); }}>
                  <p className="text-xs text-gray-500">
                    L'acheteur récupère ce qu'il a payé pour ce coureur. Le coureur perd sa place et son dossard ; les autres inscriptions de la commande restent. Le virement est fait par ZAYA, les frais de 9 % restent dus.
                  </p>
                  <textarea value={refundReason} onChange={e => setRefundReason(e.target.value)} rows={2} placeholder="Motif (facultatif)" className={cn(inputClass, 'resize-none')} />
                  <div className="flex gap-2">
                    <button type="submit" disabled={refund.isPending} className="btn-primary h-11 flex-1 gap-2">{refund.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Confirmer</button>
                    <button type="button" onClick={() => setRefunding(false)} className="h-11 px-3 text-sm text-gray-500">Annuler</button>
                  </div>
                </form>
              )}
              {!refunding && (
                <button
                  type="button"
                  disabled={cancel.isPending}
                  onClick={() => confirm(`Annuler l'inscription de ${r.firstName} ${r.lastName} ? La place sera libérée, sans remboursement.`) && cancel.mutate()}
                  className="h-11 w-full rounded-full text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                >
                  Annuler l'inscription
                </button>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

/**
 * The confirmation on each way: received (when) or not, with « Renvoyer » on those missing
 * (or all of them at once); and an SMS of the organizer to this runner
 */
function RunnerMessages({ eventId, runner: r, onDone }: { eventId: string; runner: RunnerDetail; onDone: () => void }) {
  const [busy, setBusy] = useState<RunnerChannel | 'missing' | 'sms' | null>(null);
  const [message, setMessage] = useState('');
  const confirmed = r.status === 'CONFIRMED' && r.bibNumber != null;
  const reachable = (c: RunnerChannel) => (c === 'email' ? !!r.email?.trim() : c === 'whatsapp' ? r.whatsappAccepted : true);
  const missing = RUNNER_CHANNELS.filter(c => !r[c.field] && reachable(c.key));

  const notify = async (channels: RunnerChannel[], key: RunnerChannel | 'missing', consent = false) => {
    setBusy(key);
    const done: string[] = [];
    try {
      for (const c of channels) {
        const res = await racesApi.notifyRunner(eventId, r.id, c, consent);
        if (res.sent) done.push(RUNNER_CHANNELS.find(x => x.key === c)!.label);
        else if (res.message) toast(res.message, { duration: 8000 });
      }
      if (done.length) toast.success(`Confirmation envoyée : ${done.join(', ')}`);
    } catch (err) {
      toast.error(apiError(err, 'Envoi impossible'));
    } finally {
      setBusy(null);
      onDone();
    }
  };

  const sendSms = async () => {
    if (!message.trim()) return;
    setBusy('sms');
    try {
      await racesApi.smsRunner(eventId, r.id, message.trim());
      toast.success('SMS envoyé');
      setMessage('');
    } catch (err) {
      toast.error(apiError(err, 'SMS pas envoyé'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section>
      <h2 className="mb-3 text-xs uppercase tracking-[0.1em] text-gray-400">Confirmation et messages</h2>
      {!confirmed ? (
        <p className="text-sm text-gray-500">La confirmation part une fois l’inscription confirmée, avec un dossard.</p>
      ) : (
        <>
          <ul className="divide-y divide-gray-200 border-y border-gray-200 text-sm dark:divide-gray-800 dark:border-gray-800">
            {RUNNER_CHANNELS.map(c => {
              const at = r[c.field];
              const ok = reachable(c.key);
              return (
                <li key={c.key} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <span className="font-semibold text-black dark:text-white">{c.label}</span>
                    <span className={cn('ml-2', at ? 'text-green-700 dark:text-green-400' : ok ? 'text-red-600' : 'text-gray-400')}>
                      {at ? `reçue le ${new Date(at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                        : !ok ? (c.key === 'email' ? 'pas d’adresse e-mail' : 'pas d’accord WhatsApp enregistré')
                          : 'pas encore reçue'}
                    </span>
                  </span>
                  {!ok && c.key === 'whatsapp' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Le coureur a-t-il accepté de recevoir son dossard sur WhatsApp à ce numéro ? Son accord est enregistré et le dossard lui est envoyé.')) void notify(['whatsapp'], 'whatsapp', true);
                      }}
                      disabled={busy !== null}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-gray-200 px-3 text-xs font-semibold hover:border-black disabled:opacity-50 dark:border-gray-700"
                    >
                      {busy === 'whatsapp' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      Il accepte WhatsApp
                    </button>
                  )}
                  {ok && (
                    <button
                      type="button"
                      onClick={() => notify([c.key], c.key)}
                      disabled={busy !== null}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-gray-200 px-3 text-xs font-semibold hover:border-black disabled:opacity-50 dark:border-gray-700"
                    >
                      {busy === c.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                      {at ? 'Renvoyer' : 'Envoyer'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {missing.length > 1 && (
            <button
              type="button"
              onClick={() => notify(missing.map(c => c.key), 'missing')}
              disabled={busy !== null}
              className="btn-primary mt-3 gap-2"
            >
              {busy === 'missing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Envoyer sur les canaux manquants ({missing.map(c => c.label).join(', ')})
            </button>
          )}
        </>
      )}

      <div className="mt-5">
        <label className="mb-1.5 block text-sm font-medium text-black dark:text-white">Envoyer un SMS à ce coureur</label>
        <textarea
          value={message}
          onChange={e => setMessage(e.target.value)}
          maxLength={1000}
          rows={3}
          placeholder="Votre message (ê, ç, ’ sont remplacés par e, c, ' pour rester en SMS standard)"
          className={cn(inputClass, 'h-auto py-2.5')}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-xs text-gray-400">{message.trim() ? `${smsSegments(toGsm(message.trim()))} SMS · au ${formatDrcPhone(r.phone)}` : ''}</span>
          <button type="button" onClick={sendSms} disabled={busy !== null || !message.trim()} className="btn-primary gap-2">
            {busy === 'sms' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer le SMS
          </button>
        </div>
      </div>
    </section>
  );
}
