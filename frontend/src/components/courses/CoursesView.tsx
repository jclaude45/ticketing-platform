'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Heart, Loader2, Ticket } from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { ShareButtons } from '@/components/courses/ShareButtons';
import { resolveMediaUrl } from '@/lib/api';
import { onFavoritesChange, readFavorites, toggleFavorite } from '@/lib/favorites';
import { publicRaceApi, SURFACES, type RaceListing } from '@/lib/runner';
import { cn } from '@/lib/utils';

const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  const s = new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const select = 'h-11 rounded-full border border-[#ccc] bg-white px-4 pr-8 text-[15px] text-black focus:border-black focus:outline-none';

/**
 * « Courses »: the upcoming races, filtered by distance, surface, month and city (kept in the
 * address, so a search can be shared), sorted by date; the hearts keep favourites on this device.
 */
export function CoursesView() {
  const router = useRouter();
  const params = useSearchParams();
  // The filters live here; the address follows them (shared, and read when the page opens)
  const [f, setF] = useState(() => ({
    distance: params.get('distance') ?? '',
    surface: params.get('surface') ?? '',
    month: params.get('mois') ?? '',
    city: params.get('ville') ?? '',
    favorites: params.get('favoris') === '1',
  }));
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setFavs(readFavorites());
    sync();
    return onFavoritesChange(sync);
  }, []);

  const query = new URLSearchParams(Object.entries({
    distance: f.distance, surface: f.surface, mois: f.month, ville: f.city, favoris: f.favorites ? '1' : '',
  }).filter(([, v]) => v)).toString();
  useEffect(() => {
    router.replace(`/courses${query ? `?${query}` : ''}`, { scroll: false });
  }, [query, router]);
  const set = (patch: Partial<typeof f>) => setF(prev => ({ ...prev, ...patch }));

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['public-race-search', f.distance, f.surface, f.month, f.city, f.favorites ? favs.join(',') : ''],
    queryFn: () => publicRaceApi.search({
      distance: f.distance || undefined, surface: f.surface || undefined, month: f.month || undefined, city: f.city || undefined,
      ids: f.favorites ? favs : undefined,
    }),
    placeholderData: prev => prev,
  });
  const anyFilter = f.distance || f.surface || f.month || f.city || f.favorites;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="t-title text-[32px] lg:text-[44px]">Courses</h1>
          <p className="t-lead mt-2 text-[#555]">Marathons, semi-marathons, 10 km et trails à venir. Inscription en ligne, dossard et QR de retrait.</p>
        </div>
        <ShareButtons title="Courses à pied sur ZAYA" path={`/courses${query ? `?${query}` : ''}`} compact />
      </div>

      <div className="mt-8 flex flex-wrap gap-2">
        <select aria-label="Distance" value={f.distance} onChange={e => set({ distance: e.target.value })} className={select}>
          <option value="">Toutes les distances</option>
          {data?.distances.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
        <select aria-label="Surface" value={f.surface} onChange={e => set({ surface: e.target.value })} className={select}>
          <option value="">Route, trail ou mixte</option>
          {Object.entries(SURFACES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select aria-label="Mois" value={f.month} onChange={e => set({ month: e.target.value })} className={select}>
          <option value="">Tous les mois</option>
          {data?.months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <select aria-label="Ville" value={f.city} onChange={e => set({ city: e.target.value })} className={select}>
          <option value="">Toutes les villes</option>
          {data?.cities.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <button type="button" onClick={() => set({ favorites: !f.favorites })}
          className={cn('inline-flex h-11 items-center gap-2 rounded-full border px-4 text-[15px]', f.favorites ? 'border-black bg-black text-white' : 'border-[#ccc]')}>
          <Heart className={cn('h-4 w-4', f.favorites && 'fill-white')} /> Mes favoris{favs.length ? ` (${favs.length})` : ''}
        </button>
        {anyFilter && <button type="button" onClick={() => setF({ distance: '', surface: '', month: '', city: '', favorites: false })} className="h-11 px-3 text-[15px] underline underline-offset-4">Tout effacer</button>}
        {isFetching && <Loader2 className="my-3 h-5 w-5 animate-spin" />}
      </div>

      {isLoading ? (
        <Loader2 className="mx-auto mt-12 h-8 w-8 animate-spin" />
      ) : !data?.results.length ? (
        <p className="mt-12 text-center text-[16px] text-[#555]">
          {f.favorites && !favs.length ? 'Aucun favori : touche le cœur d’une course pour la garder ici.' : 'Aucune course ne correspond à ces filtres.'}
        </p>
      ) : (
        <>
          <p className="mt-6 text-sm text-[#555]">{data.results.length} course{data.results.length > 1 ? 's' : ''}</p>
          <div className="mt-3 grid grid-cols-1 gap-5 sm:grid-cols-2">
            {data.results.map(e => <RaceCard key={e.id} e={e} liked={favs.includes(e.id)} />)}
          </div>
        </>
      )}
    </div>
  );
}

function RaceCard({ e, liked }: { e: RaceListing; liked: boolean }) {
  const date = new Date(e.startDate).toLocaleDateString('fr-FR', { timeZone: e.timeZone, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <article className="relative overflow-hidden rounded-[18px] border border-[#ddd] transition-colors hover:border-black">
      <Link href={`/billetterie/${e.id}`} className="block">
        <div className="relative aspect-[16/9] bg-[#eee]">
          {e.bannerUrl
            ? <Image src={resolveMediaUrl(e.bannerUrl)!} alt="" fill sizes="(min-width: 640px) 480px, 100vw" className="object-cover" />
            : <Ticket className="absolute inset-0 m-auto h-12 w-12 text-[#bbb]" strokeWidth={1.4} />}
        </div>
        <div className="p-4">
          <p className="text-sm uppercase tracking-wide text-[#777]">{date} · {e.city}</p>
          <h2 className="mt-1 text-xl font-bold">{e.name}</h2>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {e.races.map(r => (
              <span key={r.name} className="rounded-full bg-[#f1f1f1] px-2.5 py-1 text-xs font-medium">
                {r.distanceKm.toLocaleString('fr-FR')} km{r.surface !== 'ROAD' ? ` · ${SURFACES[r.surface]}` : ''}
              </span>
            ))}
          </div>
          <p className="mt-3 text-[15px] font-semibold">
            {!e.open ? 'Inscriptions fermées' : e.minPrice === 0 ? 'Gratuit' : e.minPrice !== null ? `Dès ${money(e.minPrice, e.currency)}` : ''}
            {e.open && e.freeRace && e.minPrice !== 0 && <span className="font-normal text-[#555]"> · une épreuve gratuite</span>}
          </p>
        </div>
      </Link>
      <button type="button" onClick={() => toggleFavorite(e.id)} aria-pressed={liked} aria-label={liked ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-transform hover:scale-110">
        <Heart className={cn('h-4 w-4', liked && 'fill-white')} />
      </button>
    </article>
  );
}
