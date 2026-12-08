import * as PDFDocument from 'pdfkit';

export interface FinisherData {
  eventName: string;
  date: Date;
  timeZone: string;
  city: string;
  runner: string;
  sex: string;
  bib: number | null;
  race: string;
  distanceKm: number;
  officialTime: string;
  netTime: string;
  rankByNetTime: boolean;
  /** Rank and number of arrived runners */
  overall: [number, number];
  sexRank: [number, number];
  category: { label: string; rank: number; of: number } | null;
}

const BLACK = '#111111';
const GREY = '#6b6b6b';
const LINE = '#DDDDDD';
const YELLOW = '#FFDD00';

/** 1er / 1re, 2e, 3e… */
export const ordinal = (n: number, female: boolean) => (n === 1 ? (female ? '1re' : '1er') : `${n}e`);

const km = (d: number) => `${d.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} km`;

/** A4 landscape: the race, the runner's name, their time and their ranks */
export function finisherCertificate(d: FinisherData): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Certificat de finisher — ${d.runner}`, Author: 'ZAYA' } });
  const W = doc.page.width;
  const H = doc.page.height;
  const female = d.sex === 'F';
  const center = { width: W - 160, align: 'center' as const };

  doc.rect(0, 0, W, 14).fill(YELLOW);
  doc.rect(0, H - 14, W, 14).fill(YELLOW);
  doc.rect(36, 44, W - 72, H - 88).lineWidth(1).strokeColor(LINE).stroke();

  doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(18).text('ZAYA', 80, 70);
  doc.font('Helvetica').fontSize(10).fillColor(GREY).text('zaya.live', W - 280, 76, { width: 200, align: 'right' });

  doc.font('Helvetica-Bold').fontSize(11).fillColor(GREY).text('CERTIFICAT DE FINISHER', 80, 120, { ...center, characterSpacing: 3 });
  doc.font('Helvetica-Bold').fontSize(24).fillColor(BLACK).text(d.eventName, 80, 142, center);
  const day = d.date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: d.timeZone });
  doc.font('Helvetica').fontSize(12).fillColor(GREY).text(`${day} · ${d.city}`, 80, doc.y + 4, center);

  doc.font('Helvetica').fontSize(12).fillColor(GREY).text('Nous certifions que', 80, 222, center);
  doc.font('Helvetica-Bold').fontSize(36).fillColor(BLACK).text(d.runner, 80, 242, center);
  doc.font('Helvetica').fontSize(13).fillColor(BLACK)
    .text(`a terminé ${d.race} (${km(d.distanceKm)})${d.bib ? `, dossard n° ${d.bib}` : ''}`, 80, doc.y + 6, center);

  // The time the ranking uses, in large; the other one beside it
  const main = d.rankByNetTime ? d.netTime || d.officialTime : d.officialTime || d.netTime;
  const mainLabel = d.rankByNetTime && d.netTime ? 'Temps net' : d.officialTime ? 'Temps officiel' : 'Temps net';
  const other = mainLabel === 'Temps officiel' ? (d.netTime ? `Temps net : ${d.netTime}` : '') : (d.officialTime ? `Temps officiel : ${d.officialTime}` : '');
  doc.font('Helvetica-Bold').fontSize(10).fillColor(GREY).text(mainLabel.toUpperCase(), 80, 336, { ...center, characterSpacing: 2 });
  doc.font('Helvetica-Bold').fontSize(40).fillColor(BLACK).text(main, 80, 350, center);
  if (other) doc.font('Helvetica').fontSize(11).fillColor(GREY).text(other, 80, doc.y + 2, center);

  // Ranks: three columns
  const cols: [string, string][] = [
    ['Classement général', `${ordinal(d.overall[0], female)} sur ${d.overall[1]}`],
    [female ? 'Classement femmes' : 'Classement hommes', `${ordinal(d.sexRank[0], female)} sur ${d.sexRank[1]}`],
    ...(d.category ? [[`Catégorie ${d.category.label}`, `${ordinal(d.category.rank, female)} sur ${d.category.of}`] as [string, string]] : []),
  ];
  const y = 440;
  const colW = (W - 160) / cols.length;
  doc.moveTo(80, y - 12).lineTo(W - 80, y - 12).strokeColor(LINE).lineWidth(1).stroke();
  cols.forEach(([label, value], i) => {
    const x = 80 + i * colW;
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(label.toUpperCase(), x, y, { width: colW, align: 'center', characterSpacing: 1 });
    doc.font('Helvetica-Bold').fontSize(18).fillColor(BLACK).text(value, x, y + 16, { width: colW, align: 'center' });
  });

  doc.font('Helvetica').fontSize(8).fillColor(GREY)
    .text('Résultats officiels publiés par l\'organisateur sur zaya.live · Certificat établi par ZAYA (BACK2NEXT, Kinshasa)', 80, H - 70, center);

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
