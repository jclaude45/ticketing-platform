import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_AGE_CATEGORIES, RankInput, categoryOf, checkedCategories, formatTime, parseStatus, parseTime, rankResults, readResultsCsv,
} from './race-results';

const t = (s: string) => parseTime(s)!;

/**
 * Example data, ranked by hand (default scale, official time):
 *
 *   10 km   time     sex age  overall  sex   category (within sex)
 *   A       0:35:10  M   25   1        M1    20-39 ans  1
 *   B       0:38:00  F   42   2        F1    40-49 ans  1
 *   C       0:38:00  M   45   2 (tie)  M2    40-49 ans  1
 *   D       0:40:30  M   19   4        M3    Moins de 20 ans 1
 *   E       0:41:00  F   30   5        F2    20-39 ans  1
 *   F       0:43:15  F   44   6        F3    40-49 ans  2
 *   G       0:44:00  M   38   7        M4    20-39 ans  2
 *   H       abandon  M   61   —        —     60 ans et plus —
 *   Semi J  1:30:00  M   25   1        M1    20-39 ans  1   (another race: ranked apart)
 */
const example: RankInput[] = [
  { id: 'A', raceId: '10', status: 'FINISHED', officialMs: t('0:35:10'), netMs: t('0:35:05'), sex: 'M', age: 25 },
  { id: 'B', raceId: '10', status: 'FINISHED', officialMs: t('0:38:00'), netMs: t('0:37:40'), sex: 'F', age: 42 },
  { id: 'C', raceId: '10', status: 'FINISHED', officialMs: t('0:38:00'), netMs: t('0:37:55'), sex: 'M', age: 45 },
  { id: 'D', raceId: '10', status: 'FINISHED', officialMs: t('0:40:30'), netMs: t('0:40:00'), sex: 'M', age: 19 },
  { id: 'E', raceId: '10', status: 'FINISHED', officialMs: t('0:41:00'), netMs: t('0:40:20'), sex: 'F', age: 30 },
  { id: 'F', raceId: '10', status: 'FINISHED', officialMs: t('0:43:15'), netMs: t('0:43:00'), sex: 'F', age: 44 },
  { id: 'G', raceId: '10', status: 'FINISHED', officialMs: t('0:44:00'), netMs: t('0:41:00'), sex: 'M', age: 38 },
  { id: 'H', raceId: '10', status: 'DNF', officialMs: null, netMs: null, sex: 'M', age: 61 },
  { id: 'J', raceId: '21', status: 'FINISHED', officialMs: t('1:30:00'), netMs: null, sex: 'M', age: 25 },
];

describe('race rankings', () => {
  it('match the hand-made rankings: overall, by sex, by age category within sex', () => {
    const r = rankResults(example, DEFAULT_AGE_CATEGORIES, false);
    const row = (id: string) => { const x = r.get(id)!; return [x.overallRank, x.sexRank, x.category, x.categoryRank]; };
    expect(row('A')).toEqual([1, 1, '20-39 ans', 1]);
    expect(row('B')).toEqual([2, 1, '40-49 ans', 1]);
    expect(row('C')).toEqual([2, 2, '40-49 ans', 1]);
    expect(row('D')).toEqual([4, 3, 'Moins de 20 ans', 1]);
    expect(row('E')).toEqual([5, 2, '20-39 ans', 1]);
    expect(row('F')).toEqual([6, 3, '40-49 ans', 2]);
    expect(row('G')).toEqual([7, 4, '20-39 ans', 2]);
    expect(row('H')).toEqual([null, null, '60 ans et plus', null]);
    expect(row('J')).toEqual([1, 1, '20-39 ans', 1]);
  });

  it('rank by net time when the event says so', () => {
    // By hand, net times: A 35:05, B 37:40, C 37:55, D 40:00, E 40:20, G 41:00, F 43:00
    const r = rankResults(example, DEFAULT_AGE_CATEGORIES, true);
    expect(['A', 'B', 'C', 'D', 'E', 'G', 'F'].map((id) => r.get(id)!.overallRank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(['A', 'C', 'D', 'G'].map((id) => r.get(id)!.sexRank)).toEqual([1, 2, 3, 4]);
    expect([r.get('A')!.categoryRank, r.get('G')!.categoryRank]).toEqual([1, 2]);
    // A runner without net time is ranked on the official one
    expect(r.get('J')!.overallRank).toBe(1);
  });

  it('follow the organizer\'s scale', () => {
    const scale = checkedCategories([{ label: 'Vétérans', min: 40 }, { label: 'Open', min: 0 }]);
    expect(scale.map((c) => c.label)).toEqual(['Open', 'Vétérans']);
    expect([categoryOf(39, scale), categoryOf(40, scale)]).toEqual(['Open', 'Vétérans']);
    const r = rankResults(example, scale, false);
    // Men 40 and over: C only; women 40 and over: B then F
    expect([r.get('C')!.categoryRank, r.get('B')!.categoryRank, r.get('F')!.categoryRank]).toEqual([1, 1, 2]);
    expect(() => checkedCategories([{ label: 'Adultes', min: 18 }])).toThrow(/commence à 0/);
    expect(() => checkedCategories([{ label: 'A', min: 0 }, { label: 'a', min: 10 }])).toThrow(/même nom/);
    expect(() => checkedCategories([])).toThrow(BadRequestException);
  });
});

describe('timer\'s file', () => {
  it('reads times in the usual forms', () => {
    expect(parseTime('2:05:31')).toBe((2 * 3600 + 5 * 60 + 31) * 1000);
    expect(parseTime('42:07')).toBe((42 * 60 + 7) * 1000);
    expect(parseTime('1:02:03,4')).toBe(3723400);
    expect(parseTime('01h02m03s')).toBe(3723000);
    expect([parseTime('1:75:00'), parseTime('abc'), parseTime('0:00:00')]).toEqual([null, null, null]);
    expect(formatTime(3723400)).toBe('1:02:03.4');
    expect(formatTime(2520000)).toBe('0:42:00');
    expect(['Arrivé', 'ABANDON', 'Non partant', 'disqualifiée', 'DNF', 'x'].map(parseStatus)).toEqual(['FINISHED', 'DNF', 'DNS', 'DSQ', 'DNF', null]);
  });

  it('keeps the good lines and reports each bad one with its reason', () => {
    const csv = '﻿Dossard;Nom;Temps officiel;Temps net;Statut\r\n'
      + '1;Aline;0:35:10;0:35:05;Arrivé\r\n'
      + '2;Bruno;;;Abandon\r\n'
      + '3;Chloé;0:38:00;;\r\n'          // no status, a time: arrived
      + '4;David;0:3x:00;;Arrivé\r\n'   // unreadable time
      + 'A5;Eva;0:39:00;;Arrivé\r\n'    // bad bib
      + '6;Fanny;0:40:00;;Blessée\r\n'  // unknown status
      + '7;Gabriel;0:41:00;;Arrivé\r\n'
      + '7;Gabriel bis;0:41:30;;Arrivé\r\n' // double: both set aside
      + '8;Hugo;;;Arrivé\r\n'           // arrived without time
      + '\r\n';
    const { lines, errors } = readResultsCsv(csv);
    expect(lines.map((l) => [l.bib, l.status])).toEqual([[1, 'FINISHED'], [2, 'DNF'], [3, 'FINISHED']]);
    expect(errors.map((e) => [e.line, e.bib])).toEqual([[5, '4'], [6, 'A5'], [7, '6'], [8, '7'], [9, '7'], [10, '8']]);
    expect(errors[0].message).toMatch(/illisible/);
    expect(errors[2].message).toMatch(/Statut inconnu/);
    expect(errors[3].message).toMatch(/Doublon/);
    expect(errors[5].message).toBe('Arrivé sans temps');
  });

  it('finds its columns in any order, with commas, and refuses a file without bib or time', () => {
    const { lines } = readResultsCsv('status,chip time,bib\nfinished,1:30:00,21\n');
    expect(lines).toEqual([{ line: 2, bib: 21, status: 'FINISHED', officialMs: null, netMs: 5400000 }]);
    expect(() => readResultsCsv('Nom;Temps\nA;0:30:00')).toThrow(/Dossard/);
    expect(() => readResultsCsv('Dossard;Nom\n1;A')).toThrow(/Temps/);
    expect(() => readResultsCsv('Dossard;Temps')).toThrow(/vide/);
  });
});
