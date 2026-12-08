/**
 * Results import against a real PostgreSQL: a 500-line file whose lines in error are reported
 * one by one without stopping the others. Local database only:  npm run test:db
 */
import { EventType, ParticipantStatus, PrismaClient } from '@prisma/client';
import { RaceResultsService } from './race-results.service';

const prisma = new PrismaClient();
const results = new RaceResultsService(prisma as any);
let eventId: string;
let organizerId: string;
let raceId: string;

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  organizerId = (await prisma.user.findFirstOrThrow({ where: { role: 'ORGANIZER' } })).id;
  const event = await prisma.event.create({
    data: {
      name: `Test résultats ${Date.now()}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.RACE, timeZone: 'Africa/Kinshasa',
      startDate: new Date('2027-06-13T04:00:00Z'), endDate: new Date('2027-06-13T14:00:00Z'), totalCapacity: 1000, status: 'PUBLISHED', organizerId,
    },
  });
  eventId = event.id;
  raceId = (await prisma.race.create({
    data: { eventId, name: '10 km', distanceKm: 10, startAt: new Date('2027-06-13T06:00:00Z'), capacity: 600, availableCount: 100, bibStart: 1, bibEnd: 999 },
  })).id;
  // 490 runners with bibs 1 to 490; the 490th cancelled (its bib is no longer a runner's)
  await prisma.participant.createMany({
    data: Array.from({ length: 490 }, (_, i) => ({
      raceId, eventId, orderRef: 'TEST', firstName: `R${i + 1}`, lastName: 'Résultat', birthDate: new Date(Date.UTC(1960 + (i % 45), 0, 1)),
      sex: i % 2 ? 'F' : 'M', nationality: 'CD', email: `r${i + 1}@example.com`, phone: '243810900001', emergencyName: 'C', emergencyPhone: '243810900002',
      rulesAcceptedAt: new Date(), price: 0, tierLabel: 'Gratuit', bibNumber: i + 1,
      status: i === 489 ? ParticipantStatus.CANCELLED : ParticipantStatus.CONFIRMED,
    })),
  });
});

afterAll(async () => {
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.$disconnect();
});

const time = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

describe('results import (database)', () => {
  it('imports a 500-line file, reporting each line in error without stopping the others', async () => {
    const lines = ['Dossard;Temps officiel;Temps net;Statut'];
    // 480 good lines: bibs 1 to 480, every tenth abandoned
    for (let b = 1; b <= 480; b++) lines.push(b % 10 === 0 ? `${b};;;Abandon` : `${b};${time(2400 + b * 3)};${time(2390 + b * 3)};Arrivé`);
    for (let b = 900; b < 909; b++) lines.push(`${b};0:50:00;;Arrivé`); // 9 unknown bibs
    lines.push('490;0:50:00;;Arrivé'); //                                   cancelled runner
    for (let b = 481; b <= 485; b++) lines.push(`${b};0:5x:00;;Arrivé`); // 5 unreadable times
    lines.push('486;0:51:00;;Arrivé', '486;0:52:00;;Arrivé'); //           a double
    for (let b = 487; b <= 489; b++) lines.push(`${b};0:53:00;;Blessé`); // 3 unknown statuses
    expect(lines.length - 1).toBe(500);

    const buffer = Buffer.from(lines.join('\r\n'), 'utf8');
    const report = await results.importCsv(eventId, organizerId, 'ORGANIZER' as any, { buffer, size: buffer.length });
    expect(report.imported).toBe(480);
    expect(report.rejected).toBe(20);
    const why = (m: RegExp) => report.errors.filter((e) => m.test(e.message)).length;
    expect([why(/Dossard inconnu/), why(/illisible/), why(/Doublon/), why(/Statut inconnu/)]).toEqual([10, 5, 2, 3]);
    // Each error names its line of the file
    expect(report.errors.find((e) => e.bib === '490')!.line).toBe(491);

    expect(await prisma.raceResult.count({ where: { eventId, status: 'FINISHED' } })).toBe(432);
    const first = await prisma.raceResult.findFirstOrThrow({ where: { eventId, overallRank: 1 }, include: { participant: true } });
    expect(first.participant.bibNumber).toBe(1);
    expect(await prisma.raceResult.count({ where: { eventId, overallRank: null } })).toBe(48);
  });

  it('replaces a runner already imported, then ranks again', async () => {
    const buffer = Buffer.from('Dossard;Temps officiel;Statut\n2;0:30:00;Arrivé\n1;;Disqualifié\n', 'utf8');
    const report = await results.importCsv(eventId, organizerId, 'ORGANIZER' as any, { buffer, size: buffer.length });
    expect(report).toMatchObject({ imported: 2, rejected: 0 });
    const winner = await prisma.raceResult.findFirstOrThrow({ where: { eventId, overallRank: 1 }, include: { participant: true } });
    expect(winner.participant.bibNumber).toBe(2);
    expect(await prisma.raceResult.count({ where: { eventId } })).toBe(480);
  });
});
