'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Building blocks of the race screens, in the look of the event form */

export const inputClass =
  'w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] text-black placeholder:text-gray-400 transition-colors focus:border-black focus:outline-none focus:ring-1 focus:ring-black disabled:bg-gray-50 disabled:text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:border-white dark:focus:ring-white';

export function Field({ label, hint, required, children, className }: {
  label: string; hint?: string; required?: boolean; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={className}>
      <label className="mb-2 block text-sm font-medium text-black dark:text-gray-200">
        {label} {required && <span className="text-gray-400">*</span>}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function SelectField({ value, onChange, children, className }: {
  value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <select value={value} onChange={e => onChange(e.target.value)} className={cn(inputClass, 'appearance-none pr-10')}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
    </div>
  );
}

export function Pill({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={cn('inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', cls)}>{children}</span>;
}

/** Where the runners list keeps its filters for the way back from a runner's page */
export const runnersListKey = (eventId: string) => `zaya-runners-list:${eventId}`;

/** Sub-menu of the « Course » tab: dashboard, races, rules, runners */
export function RaceNav({ eventId }: { eventId: string }) {
  const pathname = usePathname();
  const base = `/dashboard/events/${eventId}/course`;
  const tabs = [
    { label: 'Tableau de bord', path: '' },
    { label: 'Épreuves', path: '/epreuves' },
    { label: 'Réglages', path: '/reglages' },
    { label: 'Coureurs', path: '/coureurs' },
    { label: 'Résultats', path: '/resultats' },
    { label: 'Avis', path: '/avis' },
  ];
  // Messages to the runners (J-7, J-1, free messages): the event's Communication page
  const sub = pathname.slice(base.length);
  return (
    <nav className="mb-6 flex gap-5 overflow-x-auto border-b border-gray-200 [&::-webkit-scrollbar]:hidden dark:border-gray-800" aria-label="Course">
      {tabs.map(t => {
        const active = t.path === '' ? sub === '' || sub === '/' : sub.startsWith(t.path);
        return (
          <Link
            key={t.path}
            href={base + t.path}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px flex-shrink-0 border-b-2 pb-3 text-sm font-medium transition-colors',
              active ? 'border-black text-black dark:border-white dark:text-white' : 'border-transparent text-gray-500 hover:text-black dark:hover:text-white',
            )}
          >
            {t.label}
          </Link>
        );
      })}
      <Link
        href={`/dashboard/events/${eventId}/communication`}
        className="-mb-px flex-shrink-0 border-b-2 border-transparent pb-3 text-sm font-medium text-gray-500 transition-colors hover:text-black dark:hover:text-white"
      >
        Messages
      </Link>
    </nav>
  );
}

/** A date in the event's zone: "dim. 13 juin 2027, 06:00" */
export function dateFr(iso: string | null | undefined, timeZone: string, withTime = true) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('fr-FR', {
    timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...(withTime && { hour: '2-digit', minute: '2-digit' }),
  });
}
