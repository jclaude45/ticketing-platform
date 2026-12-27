'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Eye, EyeOff, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { moderationApi, type AdminEventRow } from '@/lib/api';
import { HideDialog } from '@/components/admin/HideDialog';
import { cn } from '@/lib/utils';

const EVENT_REASONS = ['Contenu inapproprié', 'Événement trompeur ou frauduleux', 'Doublon', 'Annulé', 'Demande de l’organisateur'];
const dayFr = (d: string) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** Events on the public site and in the app: the ZAYA team takes one off (and back) here */
export default function AdminEventsModerationPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [hiding, setHiding] = useState<AdminEventRow | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setQuery(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['admin-events-moderation', query, hiddenOnly, page],
    queryFn: () => moderationApi.events({ search: query || undefined, hidden: hiddenOnly, page }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-events-moderation'] });
  const hide = useMutation({
    mutationFn: (reason: string) => moderationApi.hideEvent(hiding!.id, reason),
    onSuccess: () => { toast.success('Événement retiré du site et de l’app'); setHiding(null); refresh(); },
    onError: (e: any) => toast.error(e?.response?.data?.message ?? 'Impossible de masquer cet événement'),
  });
  const show = useMutation({
    mutationFn: (id: string) => moderationApi.showEvent(id),
    onSuccess: () => { toast.success('Événement de nouveau visible'); refresh(); },
    onError: (e: any) => toast.error(e?.response?.data?.message ?? 'Impossible de réafficher cet événement'),
  });

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <div>
        <h1 className="text-3xl font-black uppercase tracking-tight text-black sm:text-4xl dark:text-white">Événements publiés</h1>
        <p className="mt-2 max-w-2xl text-gray-500">
          Retirez un événement du site et de l’app ZAYA : il disparaît des listes, sa page et la vente sont fermées. Il n’est pas supprimé, l’organisateur le voit toujours et les billets déjà achetés restent valables.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([[false, 'Publiés'], [true, 'Masqués']] as const).map(([v, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => { setHiddenOnly(v); setPage(1); }}
            className={cn('rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
              hiddenOnly === v ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
          >
            {label}
          </button>
        ))}
        <div className="relative ml-auto min-w-[240px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Nom, lieu ou e-mail de l’organisateur"
            className="h-10 w-full rounded-full border border-gray-200 bg-white pl-10 pr-4 text-sm text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="h-32 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
      ) : !data?.data.length ? (
        <p className="border-y border-gray-200 py-8 text-sm text-gray-500 dark:border-gray-800">{hiddenOnly ? 'Aucun événement masqué.' : 'Aucun événement.'}</p>
      ) : (
        <div className={cn('border-t border-gray-200 dark:border-gray-800', isFetching && 'opacity-60')}>
          {data.data.map(e => (
            <div key={e.id} className="grid grid-cols-1 gap-3 border-b border-gray-200 py-4 sm:grid-cols-[minmax(0,1fr)_210px] sm:items-center dark:border-gray-800">
              <div className="min-w-0">
                <p className="font-semibold text-black dark:text-white">
                  {e.name}
                  {e.hiddenAt && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold text-gray-600 dark:bg-gray-800 dark:text-gray-300">Masqué</span>}
                </p>
                <p className="mt-0.5 text-sm text-gray-500">{dayFr(e.startDate)} · {e.venue}, {e.city}</p>
                <p className="mt-0.5 text-xs text-gray-400">
                  {e.organizer.firstName} {e.organizer.lastName} · {e.organizer.email}
                  {e.hiddenAt && e.hiddenReason && <span className="text-gray-600 dark:text-gray-300"> · motif : {e.hiddenReason}</span>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                {!e.hiddenAt && (
                  <a
                    href={`/billetterie/${e.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Voir la page publique"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:border-black hover:text-black dark:border-gray-700 dark:text-gray-300"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
                {e.hiddenAt ? (
                  <button type="button" disabled={show.isPending} onClick={() => show.mutate(e.id)} className="btn-primary h-9 gap-1.5 px-4 text-sm">
                    <Eye className="h-4 w-4" /> Réafficher
                  </button>
                ) : (
                  <button type="button" onClick={() => setHiding(e)} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 px-4 text-sm font-medium text-black hover:border-black dark:border-gray-700 dark:text-white">
                    <EyeOff className="h-4 w-4" /> Masquer
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {data && data.meta.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-gray-500">
          <span>{data.meta.total} événements · page {data.meta.page} sur {data.meta.totalPages}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-full border border-gray-200 px-4 py-1.5 disabled:opacity-40 dark:border-gray-700">Précédente</button>
            <button type="button" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)} className="rounded-full border border-gray-200 px-4 py-1.5 disabled:opacity-40 dark:border-gray-700">Suivante</button>
          </div>
        </div>
      )}

      {hiding && (
        <HideDialog
          title={`Masquer « ${hiding.name} »`}
          subtitle="L’événement disparaît tout de suite du site et de l’app ZAYA ; la vente est fermée."
          presets={EVENT_REASONS}
          pending={hide.isPending}
          onConfirm={reason => hide.mutate(reason)}
          onClose={() => setHiding(null)}
        />
      )}
    </div>
  );
}
