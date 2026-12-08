'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, EyeOff, Loader2, Plus, Search, Trash2, Trophy, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/common/PageHeader';
import { Pill, RaceNav, SelectField, inputClass } from '@/components/races/race-ui';
import { RESULT_STATUS, racesApi, type AgeCategory, type ImportReport, type ResultsPage } from '@/lib/races';
import { cn } from '@/lib/utils';

const errorOf = (e: any) => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m[0] : m || 'Une erreur est survenue';
};

/** Results of a « Course »: the timer's file imported, the rankings, their publication */
export default function RaceResultsPage() {
  const { id: eventId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [raceId, setRaceId] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const key = ['race-results', eventId, raceId, q];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => racesApi.results(eventId, { raceId, q }), placeholderData: (p) => p });
  const refresh = (page?: ResultsPage) => {
    if (page) queryClient.setQueryData(key, page);
    queryClient.invalidateQueries({ queryKey: ['race-results', eventId] });
  };

  const importFile = useMutation({
    mutationFn: (file: File) => racesApi.importResults(eventId, file),
    onSuccess: (r) => {
      setReport(r);
      toast.success(`${r.imported} résultat${r.imported > 1 ? 's' : ''} importé${r.imported > 1 ? 's' : ''}${r.rejected ? `, ${r.rejected} ligne${r.rejected > 1 ? 's' : ''} en erreur` : ''}`);
      refresh();
    },
    onError: (e) => toast.error(errorOf(e)),
  });
  const saveSettings = useMutation({
    mutationFn: (s: Parameters<typeof racesApi.resultsSettings>[1]) => racesApi.resultsSettings(eventId, s),
    onSuccess: (page, s) => {
      toast.success(s.published === true ? 'Résultats publiés' : s.published === false ? 'Résultats retirés de la page publique' : 'Classements recalculés');
      refresh(page);
    },
    onError: (e) => toast.error(errorOf(e)),
  });
  const clear = useMutation({
    mutationFn: () => racesApi.clearResults(eventId, raceId || undefined),
    onSuccess: (r) => { toast.success(`${r.deleted} résultat${r.deleted > 1 ? 's' : ''} supprimé${r.deleted > 1 ? 's' : ''}`); setReport(null); refresh(); },
    onError: (e) => toast.error(errorOf(e)),
  });

  const total = (data?.races ?? []).reduce((n, r) => n + r.finished + r.dnf + r.dns + r.dsq, 0);
  const published = !!data?.settings.publishedAt;
  const net = data?.settings.rankByNetTime ?? false;

  return (
    <div className="space-y-8">
      <PageHeader title="Course" description="Résultats du chronométreur, classements et publication" />
      <RaceNav eventId={eventId} />

      {/* Import */}
      <section className="space-y-4 border-b border-gray-200 pb-8 dark:border-gray-800">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-lg font-bold text-black dark:text-white">Importer les résultats</h2>
            <p className="mt-1 text-sm text-gray-500">
              Le fichier CSV du chronométreur : une ligne d&apos;en-tête, puis un coureur par ligne avec les colonnes
              <strong className="text-gray-700 dark:text-gray-300"> Dossard</strong>, <strong className="text-gray-700 dark:text-gray-300">Temps officiel</strong>,
              <strong className="text-gray-700 dark:text-gray-300"> Temps net</strong> et <strong className="text-gray-700 dark:text-gray-300">Statut</strong> (arrivé, abandon, non partant, disqualifié).
              Les lignes en erreur sont signalées, les autres sont enregistrées. Un coureur déjà importé est remplacé.
            </p>
          </div>
          <button type="button" className="btn-primary gap-2" disabled={importFile.isPending} onClick={() => fileInput.current?.click()}>
            {importFile.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Importer un fichier
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importFile.mutate(f);
              e.target.value = '';
            }}
          />
        </div>

        {report && (
          <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-800">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-black dark:text-white">
                {report.imported} ligne{report.imported > 1 ? 's' : ''} importée{report.imported > 1 ? 's' : ''}
                {report.rejected > 0 && <span className="text-red-600 dark:text-red-400"> · {report.rejected} en erreur</span>}
              </p>
              <button type="button" onClick={() => setReport(null)} aria-label="Fermer le rapport" className="text-gray-400 hover:text-black dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            {report.errors.length > 0 && (
              <div className="mt-3 max-h-72 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-white text-xs text-gray-400 dark:bg-gray-950">
                    <tr><th className="py-1.5 pr-4 font-normal">Ligne</th><th className="py-1.5 pr-4 font-normal">Dossard</th><th className="py-1.5 font-normal">Erreur</th></tr>
                  </thead>
                  <tbody>
                    {report.errors.map((e) => (
                      <tr key={`${e.line}-${e.message}`} className="border-t border-gray-100 dark:border-gray-800">
                        <td className="py-1.5 pr-4 tabular-nums text-gray-500">{e.line}</td>
                        <td className="py-1.5 pr-4 tabular-nums">{e.bib || '—'}</td>
                        <td className="py-1.5 text-red-600 dark:text-red-400">{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Publication and rankings settings */}
      {data && (
        <section className="grid gap-8 border-b border-gray-200 pb-8 md:grid-cols-2 dark:border-gray-800">
          <div className="space-y-3">
            <h2 className="text-lg font-bold text-black dark:text-white">Publication</h2>
            <p className="text-sm text-gray-500">
              {published
                ? `Publiés le ${new Date(data.settings.publishedAt!).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} : les coureurs les voient sur la page de la course.`
                : 'Pas encore publiés : vérifiez les classements, puis publiez-les sur la page de la course.'}
            </p>
            <button
              type="button"
              disabled={saveSettings.isPending || (!published && total === 0)}
              onClick={() => saveSettings.mutate({ published: !published })}
              className={cn('btn-primary gap-2', published && 'border border-gray-300 bg-white text-black dark:border-gray-700 dark:bg-gray-950 dark:text-white')}
            >
              {published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              {published ? 'Retirer de la page publique' : 'Publier les résultats'}
            </button>

            <div className="pt-4">
              <p className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">Classer au</p>
              <SelectField value={net ? 'net' : 'official'} onChange={(v) => saveSettings.mutate({ rankByNetTime: v === 'net' })} className="max-w-xs">
                <option value="official">Temps officiel (depuis le coup de départ)</option>
                <option value="net">Temps net (puce, de la ligne de départ à l&apos;arrivée)</option>
              </SelectField>
            </div>
          </div>
          <CategoriesEditor
            key={JSON.stringify(data.settings.ageCategories)}
            initial={data.settings.ageCategories}
            saving={saveSettings.isPending}
            onSave={(ageCategories) => saveSettings.mutate({ ageCategories })}
          />
        </section>
      )}

      {/* Results */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <SelectField value={raceId} onChange={setRaceId} className="w-full sm:w-56">
            <option value="">Toutes les épreuves</option>
            {data?.races.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </SelectField>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom ou dossard" className={cn(inputClass, 'pl-10')} />
          </div>
          {total > 0 && (
            <button
              type="button"
              className="ml-auto flex items-center gap-1.5 text-sm text-gray-500 hover:text-red-600"
              disabled={clear.isPending}
              onClick={() => {
                const what = raceId ? `les résultats de « ${data?.races.find((r) => r.id === raceId)?.name} »` : 'tous les résultats';
                if (confirm(`Supprimer ${what} ? Vous pourrez réimporter un fichier corrigé.`)) clear.mutate();
              }}
            >
              <Trash2 className="h-4 w-4" /> Supprimer {raceId ? 'ceux de l\'épreuve' : 'les résultats'}
            </button>
          )}
        </div>

        {data && data.races.some((r) => r.finished + r.dnf + r.dns + r.dsq > 0) && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-500">
            {data.races.filter((r) => (!raceId || r.id === raceId) && r.finished + r.dnf + r.dns + r.dsq > 0).map((r) => (
              <span key={r.id}><strong className="text-black dark:text-white">{r.name}</strong> : {r.finished} arrivé{r.finished > 1 ? 's' : ''}, {r.dnf} abandon{r.dnf > 1 ? 's' : ''}, {r.dns} non partant{r.dns > 1 ? 's' : ''}, {r.dsq} disqualifié{r.dsq > 1 ? 's' : ''}</span>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
        ) : !data?.results.length ? (
          <div className="flex flex-col items-center gap-3 border-y border-gray-200 py-14 text-center dark:border-gray-800">
            <Trophy className="h-10 w-10 text-gray-300" strokeWidth={1.4} />
            <p className="text-sm text-gray-500">{q ? 'Aucun résultat pour cette recherche.' : 'Aucun résultat : importez le fichier du chronométreur.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-gray-200 text-xs text-gray-400 dark:border-gray-800">
                <tr>
                  <th className="py-2 pr-3 font-normal">Rang</th>
                  <th className="py-2 pr-3 font-normal">Dossard</th>
                  <th className="py-2 pr-3 font-normal">Coureur</th>
                  {!raceId && <th className="py-2 pr-3 font-normal">Épreuve</th>}
                  <th className="py-2 pr-3 font-normal">Sexe</th>
                  <th className="py-2 pr-3 font-normal">Catégorie</th>
                  <th className={cn('py-2 pr-3 text-right font-normal', !net && 'text-gray-600 dark:text-gray-300')}>Temps officiel</th>
                  <th className={cn('py-2 text-right font-normal', net && 'text-gray-600 dark:text-gray-300')}>Temps net</th>
                </tr>
              </thead>
              <tbody>
                {data.results.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100 dark:border-gray-800">
                    <td className="py-2.5 pr-3 font-black tabular-nums text-black dark:text-white">
                      {r.overallRank ?? <Pill cls="bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300">{RESULT_STATUS[r.status]}</Pill>}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-gray-500">{r.bib}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-semibold text-black dark:text-white">{r.lastName.toUpperCase()} {r.firstName}</span>
                      {r.club && <span className="block text-xs text-gray-400">{r.club}</span>}
                    </td>
                    {!raceId && <td className="py-2.5 pr-3 text-gray-500">{r.race}</td>}
                    <td className="py-2.5 pr-3 tabular-nums text-gray-500">{r.sex}{r.sexRank ? ` · ${r.sexRank}` : ''}</td>
                    <td className="py-2.5 pr-3 text-gray-500">{r.category}{r.categoryRank ? ` · ${r.categoryRank}` : ''}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.officialTime || '—'}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.netTime || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/** Age categories of the rankings: a name and the age it starts at (on the race day) */
function CategoriesEditor({ initial, saving, onSave }: { initial: AgeCategory[]; saving: boolean; onSave: (c: AgeCategory[]) => void }) {
  const [rows, setRows] = useState(initial.map((c) => ({ label: c.label, min: String(c.min) })));
  const sorted = [...rows].map((r) => ({ label: r.label.trim(), min: Number(r.min) })).sort((a, b) => a.min - b.min);
  const problem =
    rows.some((r) => !r.label.trim() || r.min === '' || !Number.isInteger(Number(r.min)) || Number(r.min) < 0) ? 'Chaque catégorie a un nom et un âge de départ'
      : sorted[0]?.min !== 0 ? 'La première catégorie commence à 0 an'
      : new Set(sorted.map((c) => c.min)).size !== sorted.length ? 'Deux catégories commencent au même âge'
      : null;
  const changed = JSON.stringify(sorted) !== JSON.stringify(initial);

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-bold text-black dark:text-white">Catégories d&apos;âge</h2>
      <p className="text-sm text-gray-500">
        L&apos;âge est celui du coureur le jour de la course. Chaque catégorie va jusqu&apos;à l&apos;âge de départ de la suivante ;
        le classement par catégorie se fait au sein de chaque sexe.
      </p>
      <div className="space-y-2">
        {rows.map((r, i) => {
          const next = sorted.find((c) => c.min > Number(r.min));
          return (
            <div key={i} className="flex items-center gap-2">
              <input
                value={r.label}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                placeholder="Nom"
                maxLength={40}
                className={cn(inputClass, 'flex-1')}
              />
              <span className="text-sm text-gray-500">dès</span>
              <input
                value={r.min}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min: e.target.value.replace(/\D/g, '').slice(0, 3) } : x)))}
                inputMode="numeric"
                aria-label="Âge de départ"
                className={cn(inputClass, 'w-20 text-center')}
              />
              <span className="w-24 text-xs text-gray-400">{next ? `jusqu'à ${next.min - 1} ans` : 'et plus'}</span>
              <button
                type="button"
                aria-label="Retirer la catégorie"
                disabled={rows.length < 2}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
                className="text-gray-400 hover:text-red-600 disabled:opacity-30"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {rows.length < 12 && (
          <button type="button" onClick={() => setRows([...rows, { label: '', min: '' }])} className="flex items-center gap-1.5 text-sm font-medium text-black hover:underline dark:text-white">
            <Plus className="h-4 w-4" /> Ajouter une catégorie
          </button>
        )}
        <button
          type="button"
          className="btn-primary ml-auto"
          disabled={!changed || !!problem || saving}
          onClick={() => onSave(sorted)}
        >
          Enregistrer et recalculer
        </button>
      </div>
      {problem && (
        <p className="flex items-center gap-1.5 text-sm text-red-600 dark:text-red-400"><AlertTriangle className="h-4 w-4" />{problem}</p>
      )}
    </div>
  );
}
