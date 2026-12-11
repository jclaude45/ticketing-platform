'use client';

import type { FormQuestion, RunnerInput } from '@/lib/runner';

/** Countries most runners come from; any other one by its 2-letter code */
export const COUNTRIES: [string, string][] = [
  ['CD', 'RD Congo'], ['CG', 'Congo-Brazzaville'], ['AO', 'Angola'], ['CM', 'Cameroun'], ['CF', 'Centrafrique'], ['RW', 'Rwanda'],
  ['BI', 'Burundi'], ['UG', 'Ouganda'], ['TZ', 'Tanzanie'], ['KE', 'Kenya'], ['ET', 'Éthiopie'], ['ZM', 'Zambie'],
  ['ZA', 'Afrique du Sud'], ['GA', 'Gabon'], ['CI', 'Côte d’Ivoire'], ['SN', 'Sénégal'], ['ML', 'Mali'], ['MA', 'Maroc'],
  ['NG', 'Nigeria'], ['GH', 'Ghana'], ['FR', 'France'], ['BE', 'Belgique'], ['CH', 'Suisse'], ['GB', 'Royaume-Uni'],
  ['US', 'États-Unis'], ['CA', 'Canada'], ['CN', 'Chine'], ['LB', 'Liban'], ['IN', 'Inde'],
];

export const field = 'h-12 w-full rounded-xl border border-[#ccc] bg-white px-4 text-[16px] text-black focus:border-black focus:outline-none';
const label = 'mb-1.5 block text-sm font-medium';

export const emptyRunner = (raceId = ''): RunnerInput => ({
  raceId, firstName: '', lastName: '', birthDate: '', sex: '', nationality: 'CD', email: '', phone: '',
  emergencyName: '', emergencyPhone: '', tshirtSize: '', club: '', answers: {}, rulesAccepted: false,
});

/**
 * A runner's record: identity, contacts, emergency contact, t-shirt, club, the organizer's
 * questions asked on this race (files are sent afterwards), and the race rules.
 */
export function RunnerFields({ value, onChange, tshirtSizes, questions, rules }: {
  value: Omit<RunnerInput, 'raceId'> & { raceId?: string };
  onChange: (patch: Partial<RunnerInput>) => void;
  tshirtSizes: string[];
  questions: FormQuestion[];
  rules: string | null;
}) {
  const v = value;
  const answer = (id: string, a: string | boolean) => onChange({ answers: { ...v.answers, [id]: a } });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label className={label}>Prénom *</label><input value={v.firstName} onChange={e => onChange({ firstName: e.target.value })} required maxLength={60} autoComplete="given-name" className={field} /></div>
      <div><label className={label}>Nom *</label><input value={v.lastName} onChange={e => onChange({ lastName: e.target.value })} required maxLength={60} autoComplete="family-name" className={field} /></div>
      <div><label className={label}>Date de naissance *</label><input type="date" value={v.birthDate} onChange={e => onChange({ birthDate: e.target.value })} required max={new Date().toISOString().slice(0, 10)} className={field} /></div>
      <div>
        <span className={label}>Sexe *</span>
        <div className="flex gap-2">
          {(['F', 'M'] as const).map(s => (
            <label key={s} className={`flex h-12 flex-1 cursor-pointer items-center justify-center rounded-xl border text-[16px] ${v.sex === s ? 'border-black bg-black text-white' : 'border-[#ccc]'}`}>
              <input type="radio" name={`sex-${v.firstName}-${v.birthDate}`} className="sr-only" checked={v.sex === s} onChange={() => onChange({ sex: s })} required />
              {s === 'F' ? 'Femme' : 'Homme'}
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className={label}>Nationalité *</label>
        <select value={COUNTRIES.some(([c]) => c === v.nationality) ? v.nationality : 'XX'} onChange={e => onChange({ nationality: e.target.value === 'XX' ? '' : e.target.value })} className={field}>
          {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          <option value="XX">Autre pays…</option>
        </select>
        {!COUNTRIES.some(([c]) => c === v.nationality) && (
          <input value={v.nationality} onChange={e => onChange({ nationality: e.target.value.toUpperCase().slice(0, 2) })} required placeholder="Code du pays (ex. : DE)" className={`${field} mt-2`} />
        )}
      </div>
      <div><label className={label}>Club</label><input value={v.club ?? ''} onChange={e => onChange({ club: e.target.value })} maxLength={80} placeholder="Facultatif" className={field} /></div>
      <div>
        <label className={label}>E-mail</label>
        <input type="email" value={v.email} onChange={e => onChange({ email: e.target.value })} maxLength={120} autoComplete="email" placeholder="Facultatif" className={field} />
        <p className="mt-1 text-xs text-gray-500">Pas d&apos;e-mail ? Laissez vide : le dossard arrive par SMS sur son téléphone.</p>
      </div>
      <div><label className={label}>Téléphone *</label><input type="tel" value={v.phone} onChange={e => onChange({ phone: e.target.value })} required placeholder="081…, ou +33… hors RDC" className={field} /></div>
      <div><label className={label}>Contact d&apos;urgence *</label><input value={v.emergencyName} onChange={e => onChange({ emergencyName: e.target.value })} required maxLength={100} placeholder="Nom" className={field} /></div>
      <div><label className={label}>Son téléphone *</label><input type="tel" value={v.emergencyPhone} onChange={e => onChange({ emergencyPhone: e.target.value })} required className={field} /></div>
      {tshirtSizes.length > 0 && (
        <div>
          <label className={label}>Taille de t-shirt *</label>
          <select value={v.tshirtSize ?? ''} onChange={e => onChange({ tshirtSize: e.target.value })} required className={field}>
            <option value="" disabled>Choisir</option>
            {tshirtSizes.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}
      {questions.map(q => (
        <div key={q.id} className={q.type === 'TEXT' ? 'sm:col-span-2' : ''}>
          <label className={label}>{q.label}{q.required && q.type !== 'FILE' ? ' *' : ''}</label>
          {q.help && <p className="mb-1.5 text-xs text-[#777]">{q.help}</p>}
          {q.type === 'CHOICE' && (
            <select value={(v.answers[q.id] as string) ?? ''} onChange={e => answer(q.id, e.target.value)} required={q.required} className={field}>
              <option value="">{q.required ? 'Choisir' : '—'}</option>
              {q.options?.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          )}
          {q.type === 'TEXT' && <input value={(v.answers[q.id] as string) ?? ''} onChange={e => answer(q.id, e.target.value)} required={q.required} maxLength={500} className={field} />}
          {q.type === 'DATE' && <input type="date" value={(v.answers[q.id] as string) ?? ''} onChange={e => answer(q.id, e.target.value)} required={q.required} className={field} />}
          {q.type === 'YESNO' && (
            <div className="flex gap-2">
              {[true, false].map(b => (
                <button key={String(b)} type="button" onClick={() => answer(q.id, b)} className={`h-12 flex-1 rounded-xl border text-[16px] ${v.answers[q.id] === b ? 'border-black bg-black text-white' : 'border-[#ccc]'}`}>
                  {b ? 'Oui' : 'Non'}
                </button>
              ))}
            </div>
          )}
          {q.type === 'FILE' && <p className="text-sm text-[#555]">Fichier à envoyer après l&apos;inscription, depuis « Mes inscriptions ».</p>}
        </div>
      ))}
      <label className="flex items-start gap-3 text-[15px] sm:col-span-2">
        <input type="checkbox" checked={v.rulesAccepted} onChange={e => onChange({ rulesAccepted: e.target.checked })} required className="mt-1 h-5 w-5 accent-black" />
        <span>
          J&apos;accepte le règlement de la course
          {rules && <details className="mt-1 text-sm text-[#555]"><summary className="cursor-pointer underline">Lire le règlement</summary><p className="mt-2 whitespace-pre-line">{rules}</p></details>}
        </span>
      </label>
    </div>
  );
}

/** The questions asked on a race (all races, or the ones the organizer chose) */
export const questionsFor = (all: FormQuestion[], raceId: string) => all.filter(q => !q.templateIds?.length || q.templateIds.includes(raceId));
