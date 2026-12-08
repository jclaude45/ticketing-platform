'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, MessageSquare, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { Pill, RaceNav, inputClass } from '@/components/races/race-ui';
import { Stars } from '@/components/courses/Stars';
import { racesApi, type OrganizerReview } from '@/lib/races';
import { cn } from '@/lib/utils';

type Status = OrganizerReview['status'];
const TABS: { value: Status | ''; label: string }[] = [
  { value: 'PENDING', label: 'À valider' },
  { value: 'APPROVED', label: 'Publiés' },
  { value: 'REJECTED', label: 'Refusés' },
  { value: '', label: 'Tous' },
];
const STATUS: Record<Status, { label: string; cls: string }> = {
  PENDING: { label: 'À valider', cls: 'bg-[#FFDD00] text-black' },
  APPROVED: { label: 'Publié', cls: 'bg-black text-white dark:bg-white dark:text-black' },
  REJECTED: { label: 'Refusé', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
};

/** Runners' reviews: only the arrived runners leave one; shown on the race page once approved */
export default function RaceReviewsPage() {
  const { id: eventId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Status | ''>('PENDING');
  const { data, isLoading } = useQuery({ queryKey: ['race-reviews', eventId, tab], queryFn: () => racesApi.reviews(eventId, tab || undefined) });

  return (
    <div className="space-y-6">
      <PageHeader title="Course" description="Avis des coureurs arrivés, publiés sur la page de la course après votre validation" />
      <RaceNav eventId={eventId} />

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.value || 'all'}
            type="button"
            onClick={() => setTab(t.value)}
            className={cn('rounded-full border px-4 py-1.5 text-sm font-medium', tab === t.value ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-300 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
          >
            {t.label}{t.value && data ? ` · ${data.counts[t.value]}` : ''}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
      ) : !data?.reviews.length ? (
        <div className="flex flex-col items-center gap-3 border-y border-gray-200 py-14 text-center dark:border-gray-800">
          <MessageSquare className="h-10 w-10 text-gray-300" strokeWidth={1.4} />
          <p className="max-w-md text-sm text-gray-500">
            {tab === 'PENDING' ? 'Aucun avis à valider.' : 'Aucun avis ici.'} Les coureurs classés « arrivé » peuvent en laisser un depuis leur espace, une fois les résultats publiés.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-gray-800 dark:border-gray-800">
          {data.reviews.map((r) => (
            <ReviewRow
              key={r.id}
              r={r}
              eventId={eventId}
              onDone={() => queryClient.invalidateQueries({ queryKey: ['race-reviews', eventId] })}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewRow({ r, eventId, onDone }: { r: OrganizerReview; eventId: string; onDone: () => void }) {
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState('');
  const moderate = useMutation({
    mutationFn: (v: { decision: 'APPROVED' | 'REJECTED'; note?: string }) => racesApi.moderateReview(eventId, r.id, v.decision, v.note),
    onSuccess: (_, v) => { toast.success(v.decision === 'APPROVED' ? 'Avis publié' : 'Avis refusé'); setRefusing(false); onDone(); },
    onError: () => toast.error('Action impossible'),
  });

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars value={r.rating} size={16} />
        <span className="font-semibold text-black dark:text-white">{r.runner}</span>
        <span className="text-sm text-gray-500">Dossard {r.bib} · {r.race}</span>
        <Pill cls={STATUS[r.status].cls}>{STATUS[r.status].label}</Pill>
        <span className="ml-auto text-xs text-gray-400">{new Date(r.updatedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      {r.comment
        ? <p className="mt-2 whitespace-pre-line text-sm text-gray-700 dark:text-gray-300">{r.comment}</p>
        : <p className="mt-2 text-sm italic text-gray-400">Sans commentaire</p>}
      {r.status === 'REJECTED' && r.note && <p className="mt-1 text-xs text-gray-500">Motif donné au coureur : {r.note}</p>}

      {refusing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="Motif pour le coureur (facultatif)" className={cn(inputClass, 'max-w-md flex-1')} />
          <button type="button" className="btn-primary" disabled={moderate.isPending} onClick={() => moderate.mutate({ decision: 'REJECTED', note: note.trim() || undefined })}>Refuser</button>
          <button type="button" className="text-sm text-gray-500 underline" onClick={() => setRefusing(false)}>Annuler</button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          {r.status !== 'APPROVED' && (
            <button type="button" className="btn-primary gap-1.5 px-4 py-1.5" disabled={moderate.isPending} onClick={() => moderate.mutate({ decision: 'APPROVED' })}>
              <Check className="h-4 w-4" /> Publier
            </button>
          )}
          {r.status !== 'REJECTED' && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-gray-300 px-4 py-1.5 text-sm font-semibold text-gray-700 hover:border-black dark:border-gray-700 dark:text-gray-300"
              onClick={() => setRefusing(true)}
            >
              <X className="h-4 w-4" /> {r.status === 'APPROVED' ? 'Retirer' : 'Refuser'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
