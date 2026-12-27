'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, ExternalLink, Eye, EyeOff, ImageOff, Loader2, MapPin, Pencil, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { moderationApi, resolveMediaUrl, type AdminPlace, type ImportRunRow } from '@/lib/api';
import { HideDialog } from '@/components/admin/HideDialog';
import { cn } from '@/lib/utils';

type Tab = 'places' | 'imports' | 'categories';
const STATUS: Record<AdminPlace['status'], { label: string; cls: string }> = {
  ACTIVE: { label: 'Visible', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
  HIDDEN: { label: 'Masqué', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
  CLOSED: { label: 'Fermé', cls: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300' },
};
const SOURCE_LABEL: Record<string, string> = { overture: 'Overture', fsq_os: 'Foursquare' };
const PLACE_REASONS = ['Doublon', 'Fermé définitivement', 'Pas un lieu de sortie', 'Position fausse', 'Contenu inapproprié'];
const err = (e: any, fallback: string) => toast.error(e?.response?.data?.message ?? fallback);
const dateFr = (d: string) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The city's places shown in the ZAYA app and on the site: hide, correct, imports, categories */
export default function AdminPlacesPage() {
  const [tab, setTab] = useState<Tab>('places');
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <div>
        <h1 className="text-3xl font-black uppercase tracking-tight text-black sm:text-4xl dark:text-white">Lieux</h1>
        <p className="mt-2 max-w-2xl text-gray-500">
          Les lieux de la ville montrés dans l’app ZAYA et sur le site. Masquez ceux qui ne doivent pas apparaître, corrigez une erreur, validez chaque import.
        </p>
      </div>
      <div className="flex gap-6 border-b border-gray-200 dark:border-gray-800">
        {([['places', 'Lieux'], ['imports', 'Imports'], ['categories', 'Catégories']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn('-mb-px border-b-2 pb-3 text-sm font-semibold transition-colors',
              tab === id ? 'border-[#FFDD00] text-black dark:text-white' : 'border-transparent text-gray-500 hover:text-black dark:hover:text-white')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'places' ? <PlacesTab /> : tab === 'imports' ? <ImportsTab /> : <CategoriesTab />}
    </div>
  );
}

// ─── Places ─────────────────────────────────────────────────────────────────

function PlacesTab() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'' | AdminPlace['status']>('ACTIVE');
  const [category, setCategory] = useState('');
  const [commune, setCommune] = useState('');
  const [page, setPage] = useState(1);
  const [hiding, setHiding] = useState<AdminPlace | null>(null);
  const [editing, setEditing] = useState<AdminPlace | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setQuery(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['admin-places', query, status, category, commune, page],
    queryFn: () => moderationApi.places({ search: query || undefined, status: status || undefined, category: category || undefined, commune: commune || undefined, page }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-places'] });

  const hide = useMutation({
    mutationFn: (reason: string) => moderationApi.hidePlace(hiding!.id, reason),
    onSuccess: () => { toast.success('Lieu masqué de l’app et du site'); setHiding(null); refresh(); },
    onError: e => err(e, 'Impossible de masquer ce lieu'),
  });
  const show = useMutation({
    mutationFn: (id: string) => moderationApi.showPlace(id),
    onSuccess: () => { toast.success('Lieu de nouveau visible'); refresh(); },
    onError: e => err(e, 'Impossible de réafficher ce lieu'),
  });

  const counts = data?.counts ?? {};
  const total = (counts.ACTIVE ?? 0) + (counts.HIDDEN ?? 0) + (counts.CLOSED ?? 0);
  const select = 'h-10 rounded-full border border-gray-200 bg-white px-4 text-sm text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {([['ACTIVE', 'Visibles'], ['HIDDEN', 'Masqués'], ['CLOSED', 'Fermés'], ['', 'Tous']] as const).map(([id, label]) => (
          <button
            key={id || 'all'}
            type="button"
            onClick={() => { setStatus(id); setPage(1); }}
            className={cn('rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
              status === id ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
          >
            {label} <span className="opacity-60">{id ? counts[id] ?? 0 : total}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Nom du lieu"
            className="h-10 w-full rounded-full border border-gray-200 bg-white pl-10 pr-4 text-sm text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          />
        </div>
        <select value={category} onChange={e => { setCategory(e.target.value); setPage(1); }} className={select}>
          <option value="">Toutes les catégories</option>
          {data?.categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <select value={commune} onChange={e => { setCommune(e.target.value); setPage(1); }} className={select}>
          <option value="">Toutes les communes</option>
          {data?.communes.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {isLoading ? (
        <div className="h-32 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
      ) : !data?.data.length ? (
        <p className="border-y border-gray-200 py-8 text-sm text-gray-500 dark:border-gray-800">
          {total ? 'Aucun lieu ne correspond.' : 'Aucun lieu pour l’instant : publiez le premier import dans l’onglet Imports.'}
        </p>
      ) : (
        <div className={cn('border-t border-gray-200 dark:border-gray-800', isFetching && 'opacity-60')}>
          {data.data.map(p => (
            <div key={p.id} className="grid grid-cols-[56px_minmax(0,1fr)] gap-3 border-b border-gray-200 py-4 sm:grid-cols-[56px_minmax(0,1fr)_110px_230px] sm:items-center dark:border-gray-800">
              <PlaceThumb place={p} />
              <div className="min-w-0">
                <p className="font-semibold text-black dark:text-white">
                  {p.name}
                  {p.partner && <span className="ml-2 rounded-full bg-[#FFDD00] px-2 py-0.5 text-[11px] font-bold text-black">Partenaire</span>}
                </p>
                <p className="mt-0.5 text-sm text-gray-500">
                  {p.categoryLabel} · {p.commune ?? 'commune inconnue'}{p.address ? ` · ${p.address}` : ''}
                </p>
                <p className="mt-0.5 text-xs text-gray-400">
                  {p.sources.map(s => SOURCE_LABEL[s] ?? s).join(' + ')}
                  {p.lockedFields.length > 0 && ' · corrigé à la main'}
                  {p.status !== 'ACTIVE' && p.hiddenReason && <span className="text-gray-600 dark:text-gray-300"> · motif : {p.hiddenReason}</span>}
                </p>
              </div>
              <div className="col-start-2 sm:col-start-auto"><span className={cn('rounded-full px-3 py-1 text-xs font-semibold', STATUS[p.status].cls)}>{STATUS[p.status].label}</span></div>
              <div className="col-start-2 flex flex-wrap gap-2 sm:col-start-auto sm:justify-end">
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Voir sur la carte"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:border-black hover:text-black dark:border-gray-700 dark:text-gray-300"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
                <button type="button" onClick={() => setEditing(p)} title="Corriger" className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:border-black hover:text-black dark:border-gray-700 dark:text-gray-300">
                  <Pencil className="h-4 w-4" />
                </button>
                {p.status === 'ACTIVE' ? (
                  <button type="button" onClick={() => setHiding(p)} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 px-4 text-sm font-medium text-black hover:border-black dark:border-gray-700 dark:text-white">
                    <EyeOff className="h-4 w-4" /> Masquer
                  </button>
                ) : (
                  <button type="button" disabled={show.isPending} onClick={() => show.mutate(p.id)} className="btn-primary h-9 gap-1.5 px-4 text-sm">
                    <Eye className="h-4 w-4" /> Réafficher
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {data && data.meta.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-gray-500">
          <span>{data.meta.total} lieux · page {data.meta.page} sur {data.meta.totalPages}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-full border border-gray-200 px-4 py-1.5 disabled:opacity-40 dark:border-gray-700">Précédente</button>
            <button type="button" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)} className="rounded-full border border-gray-200 px-4 py-1.5 disabled:opacity-40 dark:border-gray-700">Suivante</button>
          </div>
        </div>
      )}

      {hiding && (
        <HideDialog
          title={`Masquer « ${hiding.name} »`}
          subtitle="Le lieu disparaît tout de suite de l’app ZAYA et du site."
          presets={PLACE_REASONS}
          pending={hide.isPending}
          onConfirm={reason => hide.mutate(reason)}
          onClose={() => setHiding(null)}
        />
      )}
      {editing && data && (
        <EditPlace place={editing} categories={data.categories} communes={data.communes} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />
      )}
    </div>
  );
}

/** The place's photo, or a pin when it has none */
function PlaceThumb({ place }: { place: AdminPlace }) {
  const src = resolveMediaUrl(place.photoUrl);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="h-14 w-14 rounded-xl object-cover" />
  ) : (
    <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-[#FFDD00]/20 text-gray-500"><MapPin className="h-5 w-5" /></div>
  );
}

function EditPlace({ place, categories, communes, onClose, onSaved }: {
  place: AdminPlace;
  categories: { key: string; label: string }[];
  communes: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: place.name, category: place.category, commune: place.commune ?? '', address: place.address ?? '', phone: place.phone ?? '',
    latitude: String(place.latitude), longitude: String(place.longitude),
  });
  const save = useMutation({
    mutationFn: () => moderationApi.updatePlace(place.id, {
      name: form.name, category: form.category, commune: form.commune || null, address: form.address || null, phone: form.phone || null,
      latitude: Number(form.latitude), longitude: Number(form.longitude),
    }),
    onSuccess: () => { toast.success('Lieu corrigé'); onSaved(); },
    onError: e => err(e, 'Correction impossible'),
  });
  const qc = useQueryClient();
  const [photoUrl, setPhotoUrl] = useState(place.photoUrl);
  const photoSrc = resolveMediaUrl(photoUrl);
  const photo = useMutation({
    mutationFn: (f: File) => moderationApi.setPlacePhoto(place.id, f),
    onSuccess: r => { setPhotoUrl(r.photoUrl); toast.success('Photo enregistrée'); qc.invalidateQueries({ queryKey: ['admin-places'] }); },
    onError: e => err(e, 'Envoi de la photo impossible'),
  });
  const removePhoto = useMutation({
    mutationFn: () => moderationApi.removePlacePhoto(place.id),
    onSuccess: () => { setPhotoUrl(null); toast.success('Photo retirée'); qc.invalidateQueries({ queryKey: ['admin-places'] }); },
    onError: e => err(e, 'Impossible de retirer la photo'),
  });
  const input = 'w-full rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-[15px] text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white';
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <form
        onSubmit={e => { e.preventDefault(); save.mutate(); }}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[18px] border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-700 dark:bg-gray-900"
      >
        <button type="button" onClick={onClose} aria-label="Fermer" className="absolute right-4 top-4 rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-black dark:hover:bg-gray-800">
          <X className="h-4 w-4" />
        </button>
        <h3 className="pr-8 text-lg font-bold text-black dark:text-white">Corriger le lieu</h3>
        <p className="mt-1 text-sm text-gray-500">Les champs corrigés ne seront plus modifiés par les imports.</p>
        <div className="mt-5 flex items-center gap-4">
          {photoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoSrc} alt="" className="h-24 w-24 rounded-2xl object-cover" />
          ) : (
            <div className="flex h-24 w-24 items-center justify-center rounded-2xl bg-[#FFDD00]/20 text-gray-500"><Camera className="h-6 w-6" /></div>
          )}
          <div className="space-y-2">
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-gray-200 px-4 text-sm font-medium text-black hover:border-black dark:border-gray-700 dark:text-white">
              {photo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {photoSrc ? 'Changer la photo' : 'Ajouter une photo'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) photo.mutate(f); e.target.value = ''; }}
              />
            </label>
            {photoSrc && (
              <button type="button" onClick={() => removePhoto.mutate()} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-red-600">
                <ImageOff className="h-4 w-4" /> Retirer la photo
              </button>
            )}
            <p className="text-xs text-gray-500">Une photo prise par l’équipe ou donnée par le lieu (pas de photo copiée de Google ou d’Internet).</p>
          </div>
        </div>
        <div className="mt-5 space-y-3">
          <label className="block text-sm font-medium text-black dark:text-white">Nom<input value={form.name} onChange={set('name')} className={cn(input, 'mt-1')} required /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-black dark:text-white">Catégorie
              <select value={form.category} onChange={set('category')} className={cn(input, 'mt-1')}>
                {categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium text-black dark:text-white">Commune
              <select value={form.commune} onChange={set('commune')} className={cn(input, 'mt-1')}>
                <option value="">—</option>
                {communes.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-sm font-medium text-black dark:text-white">Adresse<input value={form.address} onChange={set('address')} className={cn(input, 'mt-1')} /></label>
          <label className="block text-sm font-medium text-black dark:text-white">Téléphone<input value={form.phone} onChange={set('phone')} placeholder="+243…" className={cn(input, 'mt-1')} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-black dark:text-white">Latitude<input value={form.latitude} onChange={set('latitude')} inputMode="decimal" className={cn(input, 'mt-1')} /></label>
            <label className="block text-sm font-medium text-black dark:text-white">Longitude<input value={form.longitude} onChange={set('longitude')} inputMode="decimal" className={cn(input, 'mt-1')} /></label>
          </div>
        </div>
        <button type="submit" disabled={save.isPending} className="btn-primary mt-6 h-11 w-full gap-2">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Enregistrer
        </button>
      </form>
    </div>
  );
}

// ─── Imports ────────────────────────────────────────────────────────────────

const IMPORT_STATUS: Record<ImportRunRow['status'], { label: string; cls: string }> = {
  PENDING: { label: 'À valider', cls: 'bg-[#FFDD00] text-black' },
  PUBLISHED: { label: 'Publié', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
  ROLLED_BACK: { label: 'Annulé', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
  FAILED: { label: 'Échec', cls: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300' },
};

function ImportsTab() {
  const qc = useQueryClient();
  const { data: runs, isLoading } = useQuery({ queryKey: ['admin-place-imports'], queryFn: moderationApi.imports });
  const done = (msg: string) => () => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: ['admin-place-imports'] });
    qc.invalidateQueries({ queryKey: ['admin-places'] });
  };
  const publish = useMutation({ mutationFn: moderationApi.publishImport, onSuccess: done('Import publié'), onError: e => err(e, 'Publication impossible') });
  const rollback = useMutation({ mutationFn: moderationApi.rollbackImport, onSuccess: done('Import annulé : les lieux d’avant sont rétablis'), onError: e => err(e, 'Annulation impossible') });

  if (isLoading) return <div className="h-32 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />;
  if (!runs?.length) return <p className="border-y border-gray-200 py-8 text-sm text-gray-500 dark:border-gray-800">Aucun import pour l’instant.</p>;
  return (
    <div className="border-t border-gray-200 dark:border-gray-800">
      {runs.map(r => {
        const delta = r.visibleAfter - r.visibleBefore;
        const pct = r.visibleBefore ? Math.round((Math.abs(delta) / r.visibleBefore) * 100) : null;
        return (
          <div key={r.id} className="grid grid-cols-1 gap-3 border-b border-gray-200 py-4 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-center dark:border-gray-800">
            <div className="min-w-0">
              <p className="font-semibold text-black dark:text-white">
                {r.sources.map(s => SOURCE_LABEL[s] ?? s).join(' + ')} <span className="font-normal text-gray-500">· {r.version}</span>
              </p>
              <p className="mt-0.5 text-sm text-gray-500">
                {dateFr(r.createdAt)} · {r.records} fiches lues · <span className="text-black dark:text-white">{r.added} ajoutés, {r.updated} modifiés, {r.hidden} masqués</span>
              </p>
              <p className="mt-0.5 text-sm text-gray-500">
                Lieux visibles : {r.visibleBefore} → {r.visibleAfter}
                {pct !== null ? ` (${delta >= 0 ? '+' : '−'}${pct} %)` : ' (premier import)'}
              </p>
              {r.report?.leftOut && (
                <p className="mt-0.5 text-xs text-gray-400">
                  Écartées : {Object.entries(r.report.leftOut).map(([k, n]) => `${k} ${n}`).join(' · ')}
                </p>
              )}
              {r.status === 'PENDING' && (
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                  En attente parce que c’est le premier import ou que les lieux visibles varient de plus de 20 %. Rien n’est visible tant que vous ne publiez pas.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <span className={cn('rounded-full px-3 py-1 text-xs font-semibold', IMPORT_STATUS[r.status].cls)}>{IMPORT_STATUS[r.status].label}</span>
              {r.canPublish && (
                <button type="button" disabled={publish.isPending} onClick={() => publish.mutate(r.id)} className="btn-primary h-9 gap-1.5 px-4 text-sm">
                  {publish.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Publier
                </button>
              )}
              {r.canRollback && (
                <button
                  type="button"
                  disabled={rollback.isPending}
                  onClick={() => { if (confirm('Annuler cet import ? Les lieux visibles avant lui seront rétablis.')) rollback.mutate(r.id); }}
                  className="inline-flex h-9 items-center rounded-full border border-gray-200 px-4 text-sm font-medium text-black hover:border-black dark:border-gray-700 dark:text-white"
                >
                  Annuler l’import
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Categories ─────────────────────────────────────────────────────────────

function CategoriesTab() {
  const qc = useQueryClient();
  const [source, setSource] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['admin-place-categories'], queryFn: moderationApi.categories });
  const set = useMutation({
    mutationFn: moderationApi.setCategory,
    onSuccess: r => {
      toast.success(`Appliqué : ${r.changed} lieux recatégorisés${r.hidden ? `, ${r.hidden} masqués` : ''}`);
      qc.invalidateQueries({ queryKey: ['admin-place-categories'] });
      qc.invalidateQueries({ queryKey: ['admin-places'] });
    },
    onError: e => err(e, 'Modification impossible'),
  });
  if (isLoading) return <div className="h-32 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />;
  const rows = (data?.rows ?? []).filter(r => !source || r.source === source);
  return (
    <div className="space-y-5">
      <p className="max-w-2xl text-sm text-gray-500">
        Chaque catégorie d’une source devient une catégorie ZAYA. Un changement s’applique tout de suite aux lieux existants ; « Aucune » masque les lieux qui n’ont plus de catégorie. Les lieux corrigés à la main gardent la leur.
      </p>
      <div className="flex flex-wrap gap-2">
        {([['', 'Toutes les sources'], ['overture', 'Overture'], ['fsq_os', 'Foursquare']] as const).map(([id, label]) => (
          <button
            key={id || 'all'}
            type="button"
            onClick={() => setSource(id)}
            className={cn('rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
              source === id ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300')}
          >
            {label}
          </button>
        ))}
      </div>
      {!rows.length ? (
        <p className="border-y border-gray-200 py-8 text-sm text-gray-500 dark:border-gray-800">Aucune catégorie : elles apparaissent avec le premier import publié.</p>
      ) : (
        <div className="border-t border-gray-200 dark:border-gray-800">
          {rows.map(r => (
            <div key={`${r.source}|${r.sourceCategory}`} className="grid grid-cols-1 gap-2 border-b border-gray-200 py-3 sm:grid-cols-[minmax(0,1fr)_90px_260px] sm:items-center dark:border-gray-800">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-black dark:text-white" title={r.sourceCategory}>{r.sourceCategory}</p>
                <p className="text-xs text-gray-400">{SOURCE_LABEL[r.source] ?? r.source}{r.custom ? ' · modifiée' : ''}</p>
              </div>
              <p className="text-sm text-gray-500">{r.places} lieux</p>
              <select
                value={r.zayaCategory ?? ''}
                disabled={set.isPending}
                onChange={e => set.mutate({ source: r.source, sourceCategory: r.sourceCategory, zayaCategory: e.target.value || null })}
                className="h-10 rounded-full border border-gray-200 bg-white px-4 text-sm text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              >
                <option value="">Aucune (pas un lieu de sortie)</option>
                {data!.categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
