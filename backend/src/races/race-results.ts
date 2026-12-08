import { BadRequestException } from '@nestjs/common';

/**
 * A race's results: the timer's CSV file read line by line (each line in error is reported,
 * the others kept), and the rankings computed from it: overall, by sex, and by age category
 * within each sex, on a scale the organizer sets per event.
 */

export type ResultStatusCode = 'FINISHED' | 'DNF' | 'DNS' | 'DSQ';

export interface ResultLine {
  /** Line number in the file (the header is line 1) */
  line: number;
  bib: number;
  status: ResultStatusCode;
  officialMs: number | null;
  netMs: number | null;
}

export interface LineError {
  line: number;
  bib: string;
  message: string;
}

export interface AgeCategory {
  label: string;
  /** Age on the race day, from (included) */
  min: number;
}

/** Default scale: age on the race day; each category runs until the next one's minimum */
export const DEFAULT_AGE_CATEGORIES: AgeCategory[] = [
  { label: 'Moins de 20 ans', min: 0 },
  { label: '20-39 ans', min: 20 },
  { label: '40-49 ans', min: 40 },
  { label: '50-59 ans', min: 50 },
  { label: '60 ans et plus', min: 60 },
];

export const MAX_RESULTS_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 20000;

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** A scale sent by the organizer: 1 to 12 categories, distinct labels and ages, the first at 0 */
export function checkedCategories(v: unknown): AgeCategory[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 12) throw new BadRequestException('Barème : de 1 à 12 catégories');
  const out = v.map((c: any) => {
    const label = typeof c?.label === 'string' ? c.label.trim().slice(0, 40) : '';
    const min = Number(c?.min);
    if (!label) throw new BadRequestException('Barème : chaque catégorie a un nom');
    if (!Number.isInteger(min) || min < 0 || min > 120) throw new BadRequestException(`Barème : âge de « ${label} » invalide`);
    return { label, min };
  }).sort((a, b) => a.min - b.min);
  if (out[0].min !== 0) throw new BadRequestException('Barème : la première catégorie commence à 0 an (tout coureur a une catégorie)');
  if (new Set(out.map((c) => c.min)).size !== out.length) throw new BadRequestException('Barème : deux catégories commencent au même âge');
  if (new Set(out.map((c) => norm(c.label))).size !== out.length) throw new BadRequestException('Barème : deux catégories ont le même nom');
  return out;
}

export function categoryOf(age: number, scale: AgeCategory[]): string {
  let label = scale[0].label;
  for (const c of scale) if (age >= c.min) label = c.label;
  return label;
}

/** « 2:05:31 », « 42:07 », « 1:02:03.4 », « 01h02m03s »: milliseconds; null when unreadable */
export function parseTime(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  let h = 0, m = 0, sec = 0;
  const hms = /^(\d{1,3})h\s*(\d{1,2})(?:m(?:in)?\s*(\d{1,2}(?:\.\d{1,3})?)s?)?$/.exec(s);
  const colon = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)$/.exec(s);
  if (hms) { h = +hms[1]; m = +hms[2]; sec = hms[3] ? +hms[3] : 0; }
  else if (colon) { h = colon[1] ? +colon[1] : 0; m = +colon[2]; sec = +colon[3]; }
  else return null;
  if (m > 59 || sec >= 60) return null;
  const ms = Math.round(((h * 60 + m) * 60 + sec) * 1000);
  return ms > 0 ? ms : null;
}

/** 2:05:31 (tenths when there are some) */
export function formatTime(ms: number | null): string {
  if (ms === null) return '';
  const tenths = Math.round(ms / 100) % 10;
  const total = Math.floor(Math.round(ms / 100) / 10);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${tenths ? `.${tenths}` : ''}`;
}

const STATUS_WORDS: [RegExp, ResultStatusCode][] = [
  [/^(arrive|arrivee|finisher|fini|classe|fin|ok|finished)$/, 'FINISHED'],
  [/^(abandon|dnf|ab|abd)$/, 'DNF'],
  [/^(non partant|non-partant|dns|np)$/, 'DNS'],
  [/^(disqualifie|disqualifiee|dsq|dq|disq)$/, 'DSQ'],
];

export function parseStatus(raw: string): ResultStatusCode | null {
  const s = norm(raw);
  return STATUS_WORDS.find(([re]) => re.test(s))?.[1] ?? null;
}

/** CSV cells of a line, « ; », « , » or tab separated, with "quoted" cells */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"' && !cur.trim()) quoted = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const COLUMNS: Record<'bib' | 'official' | 'net' | 'status', RegExp> = {
  bib: /^(dossard|bib|n° ?dossard|no ?dossard|num(ero)? ?dossard|dos)$/,
  official: /^(temps officiel|officiel|temps|official|official time|gun|gun time|temps brut)$/,
  net: /^(temps net|net|net time|chip|chip time|temps puce|puce|temps reel)$/,
  status: /^(statut|status|etat)$/,
};

/**
 * The timer's file: a header line naming the columns (dossard, temps officiel, temps net,
 * statut; in any order, others ignored), then one runner per line. Lines in error are returned
 * with their reason, never stop the others. A bib twice in the file is an error on each line:
 * which one is right cannot be told.
 */
export function readResultsCsv(content: string): { lines: ResultLine[]; errors: LineError[] } {
  const text = content.replace(/^﻿/, '');
  const raw = text.split(/\r\n|\n|\r/);
  while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
  if (raw.length < 2) throw new BadRequestException('Fichier vide : il faut une ligne d\'en-tête puis une ligne par coureur');
  if (raw.length > MAX_LINES + 1) throw new BadRequestException(`${MAX_LINES} lignes au plus par fichier`);

  const head = raw[0];
  const sep = [';', '\t', ','].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const names = cells(head, sep).map(norm);
  const col = (k: keyof typeof COLUMNS) => names.findIndex((n) => COLUMNS[k].test(n));
  const at = { bib: col('bib'), official: col('official'), net: col('net'), status: col('status') };
  if (at.bib < 0) throw new BadRequestException('Colonne « Dossard » introuvable dans la première ligne');
  if (at.official < 0 && at.net < 0) throw new BadRequestException('Colonne « Temps officiel » ou « Temps net » introuvable dans la première ligne');

  const lines: ResultLine[] = [];
  const errors: LineError[] = [];
  for (let i = 1; i < raw.length; i++) {
    if (!raw[i].trim()) continue;
    const c = cells(raw[i], sep);
    const get = (k: keyof typeof at) => (at[k] >= 0 ? c[at[k]] ?? '' : '');
    const bibRaw = get('bib');
    const fail = (message: string) => errors.push({ line: i + 1, bib: bibRaw, message });
    if (!/^\d{1,6}$/.test(bibRaw)) { fail(bibRaw ? 'Dossard invalide' : 'Dossard manquant'); continue; }

    const officialRaw = get('official'), netRaw = get('net'), statusRaw = get('status');
    const officialMs = officialRaw ? parseTime(officialRaw) : null;
    const netMs = netRaw ? parseTime(netRaw) : null;
    if (officialRaw && officialMs === null) { fail(`Temps officiel illisible : « ${officialRaw} »`); continue; }
    if (netRaw && netMs === null) { fail(`Temps net illisible : « ${netRaw} »`); continue; }
    // No status column, or an empty one: a time means arrived
    const status = statusRaw ? parseStatus(statusRaw) : officialMs !== null || netMs !== null ? 'FINISHED' : null;
    if (!status) { fail(statusRaw ? `Statut inconnu : « ${statusRaw} » (arrivé, abandon, non partant, disqualifié)` : 'Ni temps ni statut'); continue; }
    if (status === 'FINISHED' && officialMs === null && netMs === null) { fail('Arrivé sans temps'); continue; }
    lines.push({ line: i + 1, bib: Number(bibRaw), status, officialMs, netMs });
  }

  // Doubles: every line of that bib is set aside
  const count = new Map<number, number>();
  lines.forEach((l) => count.set(l.bib, (count.get(l.bib) ?? 0) + 1));
  const kept = lines.filter((l) => {
    if ((count.get(l.bib) ?? 0) < 2) return true;
    errors.push({ line: l.line, bib: String(l.bib), message: `Doublon : le dossard ${l.bib} figure ${count.get(l.bib)} fois dans le fichier` });
    return false;
  });
  errors.sort((a, b) => a.line - b.line);
  return { lines: kept, errors };
}

export interface RankInput {
  id: string;
  raceId: string;
  status: ResultStatusCode;
  officialMs: number | null;
  netMs: number | null;
  sex: string;
  age: number;
}

export interface Ranks {
  overallRank: number | null;
  sexRank: number | null;
  category: string;
  categoryRank: number | null;
}

/**
 * Ranks of the arrived runners of each race, by official time (or net time when the event says
 * so; the other time when one is missing). Equal times share a rank, the next one skips
 * (1, 2, 2, 4). The category rank is within the runner's sex and age category.
 */
export function rankResults(rows: RankInput[], scale: AgeCategory[], byNetTime: boolean): Map<string, Ranks> {
  const out = new Map<string, Ranks>();
  const timeOf = (r: RankInput) => (byNetTime ? r.netMs ?? r.officialMs : r.officialMs ?? r.netMs)!;
  for (const r of rows) out.set(r.id, { overallRank: null, sexRank: null, category: categoryOf(r.age, scale), categoryRank: null });

  const rank = (group: RankInput[], key: 'overallRank' | 'sexRank' | 'categoryRank') => {
    const sorted = [...group].sort((a, b) => timeOf(a) - timeOf(b));
    sorted.forEach((r, i) => {
      const prev = sorted[i - 1];
      out.get(r.id)![key] = prev && timeOf(prev) === timeOf(r) ? out.get(prev.id)![key] : i + 1;
    });
  };
  const groups = (key: (r: RankInput) => string) => {
    const m = new Map<string, RankInput[]>();
    for (const r of rows) if (r.status === 'FINISHED') m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return [...m.values()];
  };
  groups((r) => r.raceId).forEach((g) => rank(g, 'overallRank'));
  groups((r) => `${r.raceId}|${r.sex}`).forEach((g) => rank(g, 'sexRank'));
  groups((r) => `${r.raceId}|${r.sex}|${out.get(r.id)!.category}`).forEach((g) => rank(g, 'categoryRank'));
  return out;
}
