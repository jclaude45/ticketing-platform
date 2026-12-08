'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';
import {
  Award, CalendarClock, CircleDollarSign, Cpu, Download, HeartPulse, Loader2, Luggage, MapPin, Repeat, Shirt, Stethoscope, Ticket, Trophy,
} from 'lucide-react';
import { money } from '@/components/billetterie/Shop';
import { ElevationProfile } from '@/components/races/ElevationProfile';
import { resolveMediaUrl } from '@/lib/api';
import {
  INCLUDED_NAMES, publicRaceApi, raceTime, runnerApi, runnerError, SURFACES, videoEmbed, type PublicRace, type RelatedRace,
} from '@/lib/runner';
import { useSignedIn, PhoneSignIn } from '@/components/courses/PhoneSignIn';
import { ShareButtons } from '@/components/courses/ShareButtons';
import { WaterBottle } from '@/components/courses/WaterBottle';
import { Stars } from '@/components/courses/Stars';

// Leaflet needs the browser
const CourseMap = dynamic(() => import('./CourseMap'), {
  ssr: false,
  loading: () => <div className="flex h-[320px] items-center justify-center rounded-[14px] bg-[#eee]"><Loader2 className="h-6 w-6 animate-spin" /></div>,
});

const day = (iso: string | null, tz?: string) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { timeZone: tz ?? 'Africa/Kinshasa', day: 'numeric', month: 'long', year: 'numeric' }) : '';

const INCLUDED_ICONS: Record<string, (p: { className?: string; strokeWidth?: number }) => React.ReactNode> = {
  MEDAL: Award, TIMING_CHIP: Cpu, TSHIRT: Shirt, REFRESHMENTS: WaterBottle, BAG_DROP: Luggage, MEDICAL: HeartPulse,
};

/**
 * The races of a « Course » on its public page: today's price, places left, the course on a
 * map with its profile, what the registration includes, the bib pickup, the conditions shown
 * before buying, then video, photos, FAQ and other races.
 */
export function RaceSection({ eventId, eventName, timeZone, ended }: { eventId: string; eventName: string; timeZone?: string; ended: boolean }) {
  const { data, isLoading } = useQuery({ queryKey: ['public-races', eventId], queryFn: () => publicRaceApi.races(eventId) });
  const { data: related } = useQuery({ queryKey: ['public-races-related', eventId], queryFn: () => publicRaceApi.related(eventId) });
  const { data: reviews } = useQuery({ queryKey: ['public-race-reviews', eventId], queryFn: () => publicRaceApi.reviews(eventId) });
  const signedIn = useSignedIn();
  const [waitFor, setWaitFor] = useState<string | null>(null);
  const [waitMsg, setWaitMsg] = useState<Record<string, string>>({});
  const [course, setCourse] = useState<string | null>(null);

  const join = async (raceId: string) => {
    try {
      const res = await runnerApi.joinWaitlist(raceId);
      setWaitMsg(m => ({ ...m, [raceId]: `Tu es n° ${res.position} sur la liste d'attente : on te prévient dès qu'une place se libère.` }));
      setWaitFor(null);
    } catch (err) {
      setWaitMsg(m => ({ ...m, [raceId]: runnerError(err, 'Inscription sur la liste impossible') }));
    }
  };

  if (isLoading) return <div className="mt-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!data?.races.length) return null;
  const c = data.conditions;
  const anyOpen = data.races.some(r => r.open);
  const withCourse = data.races.filter(r => r.track);
  const shown = withCourse.find(r => r.id === course) ?? withCourse[0];
  const video = videoEmbed(data.videoUrl);

  return (
    <>
      {data.labels.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {data.labels.map(l => <span key={l} className="rounded-full bg-black px-3 py-1 text-sm font-semibold text-white">{l}</span>)}
        </div>
      )}
      <div className="mt-5"><ShareButtons title={eventName} path={`/billetterie/${eventId}`} /></div>

      {data.resultsPublished && (
        <Link href={`/courses/${eventId}/resultats`} className="mt-6 flex items-center justify-between rounded-[14px] bg-[#FFDD00] px-5 py-4 text-black hover:opacity-90">
          <span>
            <span className="block text-lg font-bold">Résultats</span>
            <span className="text-[15px]">Classements, temps et certificats de finisher</span>
          </span>
          <span aria-hidden className="text-2xl">→</span>
        </Link>
      )}

      <section className="mt-8 lg:mt-11">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="t-heading">Épreuves</h2>
          {anyOpen && !ended && (
            <Link href={`/courses/${eventId}`} className="h-[45px] rounded-full bg-black px-8 py-3 text-lg font-bold uppercase leading-none text-white hover:opacity-85">
              S&apos;inscrire
            </Link>
          )}
        </div>
        <div className="mt-5 divide-y divide-[#ddd] border-y border-[#ddd]">
          {data.races.map(r => <RaceRow key={r.id} r={r} currency={data.currency} timeZone={timeZone} ended={ended} waitMsg={waitMsg[r.id]}
            onWait={() => (signedIn ? join(r.id) : setWaitFor(r.id))} />)}
        </div>
        {waitFor && !signedIn && (
          <div className="mt-6">
            <PhoneSignIn title="Rejoindre la liste d'attente" why="Connecte-toi avec ton numéro : si une place se libère, tu la reçois par SMS ou e-mail, réservée pour toi 48 heures." />
          </div>
        )}
        {waitFor && signedIn && <button type="button" onClick={() => join(waitFor)} className="mt-4 rounded-full bg-black px-6 py-3 text-sm font-bold uppercase text-white">Confirmer la liste d&apos;attente</button>}
      </section>

      {shown?.track && (
        <section className="mt-14">
          <h2 className="t-heading">Parcours</h2>
          {withCourse.length > 1 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {withCourse.map(r => (
                <button key={r.id} type="button" onClick={() => setCourse(r.id)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${r.id === shown.id ? 'bg-black text-white' : 'border border-black'}`}>
                  {r.name}
                </button>
              ))}
            </div>
          )}
          <div className="mt-5"><CourseMap key={shown.id} points={shown.track.points} /></div>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-[15px]">
            <span><strong>{shown.track.lengthKm.toLocaleString('fr-FR')} km</strong></span>
            {shown.track.climb !== null && <span>D+ <strong>{shown.track.climb} m</strong></span>}
            {shown.track.descent !== null && <span>D− <strong>{shown.track.descent} m</strong></span>}
            {shown.track.maxEle !== null && <span className="text-[#555]">altitude {shown.track.minEle}–{shown.track.maxEle} m</span>}
            {shown.gpxUrl && (
              <a href={resolveMediaUrl(shown.gpxUrl)} download className="ml-auto inline-flex items-center gap-1.5 underline underline-offset-4"><Download className="h-4 w-4" /> Fichier GPX</a>
            )}
          </div>
          {shown.track.climb !== null && <ElevationProfile km={shown.track.km} points={shown.track.points} height={140} className="mt-3 w-full text-black" />}
        </section>
      )}

      {data.included.length > 0 && (
        <section className="mt-14">
          <h2 className="t-heading">L&apos;inscription comprend</h2>
          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
            {data.included.map(k => {
              const Icon = INCLUDED_ICONS[k] ?? Trophy;
              return (
                <div key={k} className="flex items-center gap-3 rounded-[14px] bg-[#f4f4f4] px-4 py-3">
                  <Icon className="h-6 w-6 flex-shrink-0" strokeWidth={1.5} /><span className="text-[15px] font-medium">{INCLUDED_NAMES[k] ?? k}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {data.pickup && (
        <section className="mt-14">
          <h2 className="t-heading">Retrait des dossards</h2>
          <div className="mt-5 flex items-start gap-5">
            <MapPin className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
            <p className="t-lead">
              {data.pickup.place}{data.pickup.place && data.pickup.hours && <br />}{data.pickup.hours}
              {data.pickup.mapUrl && <a href={data.pickup.mapUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block text-[15px] text-[#707070] underline underline-offset-4">Plan d&apos;accès</a>}
              <span className="mt-2 block text-[15px] text-[#555]">Présente ton QR de retrait (dans « Mes inscriptions » ou l&apos;e-mail de confirmation).</span>
            </p>
          </div>
        </section>
      )}

      <section className="mt-14 space-y-6">
        {c.certificate.required && (
          <div className="flex items-start gap-5">
            <Stethoscope className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
            <p className="t-lead">Certificat médical exigé{c.certificate.deadline ? `, à déposer avant le ${day(c.certificate.deadline, timeZone)}` : ''}. Sans certificat validé, le dossard n&apos;est pas remis.</p>
          </div>
        )}
        <div className="flex items-start gap-5">
          <Repeat className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
          <p className="t-lead">
            {c.transfer.deadline
              ? `Transfert du dossard à un autre coureur possible jusqu'au ${day(c.transfer.deadline, timeZone)}${c.transfer.fee ? `, frais de ${money(c.transfer.fee, data.currency)} payés par le repreneur` : ', sans frais'}.`
              : 'Pas de transfert de dossard.'}
          </p>
        </div>
        <div className="flex items-start gap-5">
          <CalendarClock className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
          <p className="t-lead">
            {c.deferral.deadline
              ? `Report possible jusqu'au ${day(c.deferral.deadline, timeZone)} (blessure, raison médicale, grossesse, avec justificatif)${c.deferral.fee ? `, frais de ${money(c.deferral.fee, data.currency)}` : ', sans frais'}.`
              : 'Pas de report.'}
          </p>
        </div>
        {/* Free races: nothing was paid, nothing to refund */}
        {c.refund && (
          <div className="flex items-start gap-5">
            <CircleDollarSign className="h-9 w-9 flex-shrink-0" strokeWidth={1.4} />
            <p className="t-lead whitespace-pre-line">
              {c.refund.policy ?? 'Remboursement si la course est annulée.'}
              {c.refund.deadline && `\nJusqu'au ${day(c.refund.deadline!, timeZone)}.`}
            </p>
          </div>
        )}
      </section>

      {video && (
        <section className="mt-14">
          <h2 className="t-heading">En vidéo</h2>
          <div className="relative mt-5 aspect-video overflow-hidden rounded-[14px] bg-black">
            <iframe src={video} title="Vidéo de la course" className="absolute inset-0 h-full w-full" loading="lazy"
              allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowFullScreen />
          </div>
        </section>
      )}

      {data.gallery.length > 0 && (
        <section className="mt-14">
          <h2 className="t-heading">Photos</h2>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {data.gallery.map((u, i) => (
              <a key={u} href={resolveMediaUrl(u)} target="_blank" rel="noopener noreferrer" className="relative aspect-[4/3] overflow-hidden rounded-[12px] bg-[#eee]">
                <Image src={resolveMediaUrl(u)!} alt={`Photo ${i + 1} de la course`} fill sizes="(min-width: 640px) 230px, 50vw" className="object-cover transition-transform hover:scale-105" />
              </a>
            ))}
          </div>
        </section>
      )}

      {data.faq.length > 0 && (
        <section className="mt-14">
          <h2 className="t-heading">Questions fréquentes</h2>
          <div className="mt-5 divide-y divide-[#ddd] border-y border-[#ddd]">
            {data.faq.map(x => (
              <details key={x.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold">
                  {x.q}<span className="text-2xl font-light transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="t-lead mt-3 whitespace-pre-line text-[#555]">{x.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}

      {reviews && reviews.count > 0 && (
        <section className="mt-14">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="t-heading">Avis des coureurs</h2>
            <p className="flex items-center gap-2 text-[17px]">
              <strong className="text-2xl">{reviews.average?.toLocaleString('fr-FR')}</strong><Stars value={Math.round(reviews.average ?? 0)} />
              <span className="text-[#555]">{reviews.count} avis</span>
            </p>
          </div>
          <ul className="mt-5 divide-y divide-[#ddd] border-y border-[#ddd]">
            {reviews.reviews.map(r => (
              <li key={r.id} className="py-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Stars value={r.rating} size={16} />
                  <span className="font-semibold">{r.author}</span>
                  <span className="text-sm text-[#777]">{r.race}</span>
                </div>
                {r.comment && <p className="t-lead mt-2 whitespace-pre-line text-[#333]">{r.comment}</p>}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-[#777]">Avis laissés par des coureurs arrivés, publiés après validation par l&apos;organisateur.</p>
        </section>
      )}

      {related && related.sameOrganizer.length > 0 && <RelatedRaces title="Du même organisateur" races={related.sameOrganizer} />}
      {related && related.similar.length > 0 && <RelatedRaces title="Courses similaires" races={related.similar} />}
    </>
  );
}

function RaceRow({ r, currency, timeZone, ended, waitMsg, onWait }: {
  r: PublicRace; currency: string; timeZone?: string; ended: boolean; waitMsg?: string; onWait: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-xl font-bold">{r.name}</p>
        <p className="text-[15px] text-[#555]">
          {r.distanceKm.toLocaleString('fr-FR')} km · {SURFACES[r.surface]} · départ {raceTime(r.startAt, timeZone)}
          {r.minAge != null && r.minAge > 0 && ` · dès ${r.minAge} ans`}
          {r.track?.climb != null && ` · D+ ${r.track.climb} m`}
        </p>
        {r.open && <p className="mt-1 text-sm text-[#555]">{r.placesLeft} place{r.placesLeft > 1 ? 's' : ''} restante{r.placesLeft > 1 ? 's' : ''}</p>}
        {r.nextPrice && r.price && <p className="mt-1 text-sm text-[#777]">Puis {r.nextPrice.amount === 0 ? 'gratuit' : money(r.nextPrice.amount, currency)} à partir du {day(r.nextPrice.from, timeZone)}</p>}
        {waitMsg && <p className="mt-2 text-sm font-medium">{waitMsg}</p>}
      </div>
      <div className="flex-shrink-0 sm:text-right">
        {r.price ? (
          <>
            <p className="text-2xl font-light">{r.price.free ? 'Gratuit' : money(r.price.amount, currency)}</p>
            <p className="text-xs text-[#777]">{r.price.label} · jusqu&apos;au {day(r.price.until, timeZone)}</p>
          </>
        ) : r.nextPrice ? (
          <p className="text-sm text-[#555]">Ouverture le {day(r.nextPrice.from, timeZone)}</p>
        ) : (
          <p className="text-sm font-semibold uppercase text-[#777]">Inscriptions fermées</p>
        )}
        {r.full && r.price && !ended && !waitMsg && (
          <button type="button" onClick={onWait} className="mt-2 rounded-full border border-black px-4 py-2 text-sm font-bold uppercase">
            Complet · liste d&apos;attente
          </button>
        )}
      </div>
    </div>
  );
}

function RelatedRaces({ title, races }: { title: string; races: RelatedRace[] }) {
  return (
    <section className="mt-14">
      <h2 className="t-heading">{title}</h2>
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {races.map(e => (
          <Link key={e.id} href={`/billetterie/${e.id}`} className="group flex gap-4 rounded-[14px] border border-[#ddd] p-3 transition-colors hover:border-black">
            <div className="relative h-20 w-20 flex-shrink-0 overflow-hidden rounded-[10px] bg-[#eee]">
              {e.bannerUrl
                ? <Image src={resolveMediaUrl(e.bannerUrl)!} alt="" fill sizes="80px" className="object-cover" />
                : <Ticket className="absolute inset-0 m-auto h-8 w-8 text-[#bbb]" strokeWidth={1.4} />}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[16px] font-bold group-hover:underline">{e.name}</p>
              <p className="text-sm text-[#555]">{day(e.startDate, e.timeZone)} · {e.city}</p>
              <p className="text-sm text-[#555]">{e.distances.map(d => `${d.toLocaleString('fr-FR')} km`).join(' · ')}</p>
              {e.minPrice !== null && (
                <p className="text-sm font-semibold">
                  {e.minPrice === 0 ? 'Gratuit' : `Dès ${money(e.minPrice, e.currency)}`}
                  {e.freeRace && e.minPrice !== 0 && <span className="font-normal text-[#555]"> · une épreuve gratuite</span>}
                </p>
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
