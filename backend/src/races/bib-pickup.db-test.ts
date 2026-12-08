/**
 * Bib pickup desk against a real PostgreSQL. Local database only:  npm run test:db
 */
import { CertificateStatus, EventType, ParticipantStatus, PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import { BibPickupService } from './bib-pickup.service';
import { bibQrContent } from './race-qr';

// QR tags are checked against this secret (without one, development accepts any QR)
process.env.ACCREDITATION_HMAC_SECRET = 'test-secret';

const prisma = new PrismaClient();
const desk = new BibPickupService(prisma as any);
let eventId: string;
let controllerId: string;
let raceId: string;

async function runner(first: string, over: Record<string, unknown> = {}) {
  return prisma.participant.create({
    data: {
      raceId, eventId, orderRef: 'TEST', firstName: first, lastName: 'Retrait', birthDate: new Date('1990-01-01'), sex: 'F',
      nationality: 'CD', email: `${first}@example.com`, phone: '243810900001', emergencyName: 'C', emergencyPhone: '243810900002',
      rulesAcceptedAt: new Date(), price: 0, tierLabel: 'Gratuit', status: ParticipantStatus.CONFIRMED, tshirtSize: 'M', ...over,
    },
  });
}

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  const organizer = await prisma.user.findFirstOrThrow({ where: { role: 'ORGANIZER' } });
  const event = await prisma.event.create({
    data: {
      name: `Test retrait ${Date.now()}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.RACE,
      startDate: new Date('2027-06-13T04:00:00Z'), endDate: new Date('2027-06-13T14:00:00Z'), totalCapacity: 100,
      status: 'PUBLISHED', organizerId: organizer.id, raceSettings: { create: { certificateRequired: true } },
    },
  });
  eventId = event.id;
  raceId = (await prisma.race.create({
    data: { eventId, name: '10 km', distanceKm: 10, startAt: new Date('2027-06-13T06:00:00Z'), capacity: 10, availableCount: 10, bibStart: 1, bibEnd: 99 },
  })).id;
  const controller = await prisma.controller.create({
    data: { name: 'Table retrait', email: `retrait-${crypto.randomUUID()}@example.com`, organizerId: organizer.id, isActive: true },
  });
  controllerId = controller.id;
  await prisma.controllerEvent.create({ data: { controllerId, eventId, acceptedAt: new Date() } });
});

afterAll(async () => {
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.controller.delete({ where: { id: controllerId } });
  await prisma.$disconnect();
});

describe('bib pickup desk (database)', () => {
  it('blocks the hand-over until the certificate is validated, then flags a second pickup with its time', async () => {
    const r = await runner('Aline', { bibNumber: 1, certificateStatus: CertificateStatus.PENDING });
    const card = await desk.lookup(controllerId, eventId, bibQrContent(r.id));
    expect(card).toMatchObject({ bibNumber: 1, name: 'Aline Retrait', race: '10 km', tshirtSize: 'M', canHandOver: false });
    expect(card.refusal).toMatch(/pas encore vérifié/);
    expect((await desk.handOver(controllerId, eventId, r.id)).handedNow).toBe(false);

    await prisma.participant.update({ where: { id: r.id }, data: { certificateStatus: CertificateStatus.APPROVED } });
    const given = await desk.handOver(controllerId, eventId, r.id);
    expect(given).toMatchObject({ handedNow: true, canHandOver: false, refusal: 'Dossard déjà retiré' });

    const again = await desk.lookup(controllerId, eventId, bibQrContent(r.id));
    expect(again.refusal).toBe('Dossard déjà retiré');
    expect(again.checkedInAt?.getTime()).toBe(given.checkedInAt?.getTime());
    expect(await prisma.participantHistory.count({ where: { participantId: r.id, action: 'bib_picked_up', actorType: 'controller' } })).toBe(1);
  });

  it('refuses a QR that is not ZAYA\'s and the old QR of a transferred bib', async () => {
    const old = await runner('Bruno', { status: ParticipantStatus.TRANSFERRED, certificateStatus: CertificateStatus.APPROVED });
    await expect(desk.lookup(controllerId, eventId, JSON.stringify({ r: old.id, v: 'bib', t: 'AAAAAAAAAAAAAAAA' }))).rejects.toThrow(/pas un QR de retrait/);
    expect((await desk.lookup(controllerId, eventId, bibQrContent(old.id))).refusal).toMatch(/transmis/);
  });

  it('applies offline hand-overs at their time; the second desk handing the same bib is a conflict', async () => {
    const r = await runner('Carine', { bibNumber: 3, certificateStatus: CertificateStatus.APPROVED });
    const first = new Date(Date.now() - 10 * 60_000).toISOString();
    const { results } = await desk.sync(controllerId, eventId, [
      { participantId: r.id, handedAt: first },
      { participantId: r.id, handedAt: new Date().toISOString() },
    ], new Date().toISOString());
    expect(results.map((x: any) => x.result)).toEqual(['HANDED', 'ALREADY']);
    // The phone's clock correction may move it by the milliseconds the call took
    const at = (await prisma.participant.findUniqueOrThrow({ where: { id: r.id } })).checkedInAt!.getTime();
    expect(Math.abs(at - new Date(first).getTime())).toBeLessThan(1000);
  });

  it('only lets an assigned controller in, and the pack lists the confirmed runners', async () => {
    await expect(desk.pack(crypto.randomUUID(), eventId)).rejects.toThrow(/assigné/);
    const pack = await desk.pack(controllerId, eventId);
    expect(pack.certificateRequired).toBe(true);
    expect(pack.runners.map((x) => x.name)).toEqual(expect.arrayContaining(['Aline Retrait', 'Carine Retrait']));
    expect(pack.runners.some((x) => x.name === 'Bruno Retrait')).toBe(false);
  });
});
