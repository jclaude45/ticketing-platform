/**
 * Certificates, transfers, deferrals, waiting list and runner refunds against a real PostgreSQL.
 * Local database only:  npm run test:db  (creates its own event, removes what it made)
 */
import { CertificateStatus, EventType, ParticipantStatus, PrismaClient, WaitlistStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { RunnerRequestsService } from './runner-requests.service';
import { OrganizerRunnersService } from './organizer-runners.service';
import { RefundsService } from '../billing/refunds.service';
import { PayoutsService } from '../billing/payouts.service';
import { confirmRunners, releaseRacePlaces } from './race-orders';
import { hashToken, takeWaitlistPlace } from './race-waitlist';

const prisma = new PrismaClient();
let eventId: string;
let organizerId: string;
const customers: string[] = [];
const payments: string[] = [];

const mails: { to: string; subject: string; html: string }[] = [];
const notify: any = { site: 'https://zaya.live', mail: jest.fn(async (to, subject, html) => { mails.push({ to, subject, html }); return true; }), text: jest.fn(async () => true) };
const files: any = { save: jest.fn(async (_b, e, p, purpose) => `race-files/${e}/${p}/${purpose}-x.pdf`), read: jest.fn() };
const pdf = { buffer: Buffer.from('%PDF-1.4 test') } as Express.Multer.File;

const requests = new RunnerRequestsService(prisma as any, {} as any, files, notify);
const organizer = new OrganizerRunnersService(prisma as any, files, notify, {} as any, { enabled: false } as any, {} as any);

async function customer(phone: string) {
  const c = await prisma.customer.create({ data: { phone, firstName: 'Client', lastName: phone.slice(-3) } });
  customers.push(c.id);
  return c;
}

async function race(name: string, capacity: number, bibStart: number) {
  return prisma.race.create({
    data: {
      eventId, name, distanceKm: 10, startAt: new Date('2027-06-13T06:00:00Z'), capacity, availableCount: capacity,
      bibStart, bibEnd: bibStart + 99,
      priceTiers: { create: { label: 'Normal', amount: 20, startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2027-06-13T06:00:00Z') } },
    },
  });
}

/** A paid order with its runners confirmed (bibs given), as after FlexPay's confirmation */
async function paidRunners(raceId: string, owner: { id: string; phone: string }, names: string[]) {
  const pay = await prisma.payment.create({
    data: {
      reference: `TEST-${crypto.randomUUID()}`, eventId, holderName: 'Acheteur', holderEmail: 'acheteur@example.com',
      amount: 20 * names.length, netAmount: 18.2 * names.length, feeAmount: 1.8 * names.length, feePayer: 'ORGANIZER',
      currency: 'USD', paymentMethod: 'mobile_money', items: [], status: 'COMPLETED',
    },
  });
  payments.push(pay.id);
  const rows = names.map((n) => ({
    id: crypto.randomUUID(), raceId, eventId, customerId: owner.id, paymentId: pay.id, orderRef: pay.reference,
    firstName: n, lastName: 'Test', birthDate: new Date('1990-01-01'), sex: 'F', nationality: 'CD',
    email: `${n.toLowerCase()}@example.com`, phone: owner.phone, emergencyName: 'Contact', emergencyPhone: '243810000009',
    rulesAcceptedAt: new Date(), price: 20, tierLabel: 'Normal',
  }));
  await prisma.$transaction(async (tx) => {
    await tx.race.update({ where: { id: raceId }, data: { availableCount: { decrement: names.length } } });
    await tx.participant.createMany({ data: rows });
    await confirmRunners(tx, rows.map((r) => ({ id: r.id, raceId })));
  });
  return { pay, ids: rows.map((r) => r.id) };
}

const left = async (raceId: string) => prisma.race.findUniqueOrThrow({ where: { id: raceId }, select: { availableCount: true, waitlistHeld: true } });

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  const user = await prisma.user.findFirst({ where: { role: 'ORGANIZER' } });
  if (!user) throw new Error('Il faut un compte organisateur dans la base locale');
  organizerId = user.id;
  const event = await prisma.event.create({
    data: {
      name: `Test courses 1c ${Date.now()}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.RACE,
      startDate: new Date('2027-06-13T04:00:00Z'), endDate: new Date('2027-06-13T14:00:00Z'), totalCapacity: 100,
      status: 'PUBLISHED', organizerId,
      raceSettings: { create: {
        certificateRequired: true, certificateDeadline: new Date('2027-06-01T00:00:00Z'),
        transferDeadline: new Date('2027-06-01T00:00:00Z'), transferFee: 0,
        deferralDeadline: new Date('2027-06-01T00:00:00Z'), deferralFee: 0, tshirtSizes: ['S', 'M', 'L'],
      } },
    },
  });
  eventId = event.id;
});

afterAll(async () => {
  await prisma.refund.deleteMany({ where: { eventId } });
  await prisma.raceTransfer.deleteMany({ where: { participant: { eventId } } });
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.payment.deleteMany({ where: { id: { in: payments } } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.customer.deleteMany({ where: { id: { in: customers } } });
  await prisma.$disconnect();
});

describe('certificate', () => {
  it('a refused certificate can be sent again; the runner is told why', async () => {
    const r = await race('Certificat', 10, 100);
    const owner = await customer('243810100001');
    const { ids: [id] } = await paidRunners(r.id, owner, ['Amani']);

    await requests.uploadCertificate(owner, id, pdf);
    await organizer.reviewCertificate(eventId, id, organizerId, 'ORGANIZER' as any, 'REJECTED', 'Certificat de plus d\'un an');
    let p = await prisma.participant.findUniqueOrThrow({ where: { id } });
    expect([p.certificateStatus, p.certificateNote]).toEqual([CertificateStatus.REJECTED, 'Certificat de plus d\'un an']);
    expect(mails.at(-1)?.html).toContain('Certificat de plus d&#39;un an');

    await requests.uploadCertificate(owner, id, pdf);
    p = await prisma.participant.findUniqueOrThrow({ where: { id } });
    expect([p.certificateStatus, p.certificateNote]).toEqual([CertificateStatus.PENDING, null]);
    await organizer.reviewCertificate(eventId, id, organizerId, 'ORGANIZER' as any, 'APPROVED');
    await expect(requests.uploadCertificate(owner, id, pdf)).rejects.toThrow(/déjà validé/);
    const actions = (await prisma.participantHistory.findMany({ where: { participantId: id }, orderBy: { createdAt: 'asc' } })).map((h) => h.action);
    expect(actions).toEqual(['confirmed', 'certificate_sent', 'certificate_rejected', 'certificate_sent', 'certificate_approved']);
  });
});

describe('transfer', () => {
  it('keeps the bib number, changes the holder, keeps the old one in the history', async () => {
    const r = await race('Transfert', 10, 200);
    const holder = await customer('243810200001');
    const { ids: [id] } = await paidRunners(r.id, holder, ['Bisimwa']);
    const bib = (await prisma.participant.findUniqueOrThrow({ where: { id } })).bibNumber;

    await requests.startTransfer(holder, id, { email: 'repreneur@example.com' });
    const link = mails.at(-1)!.html.match(/courses\/transfert\/([\w-]+)/)![1];
    const newcomer = await customer('243810200002');
    const res: any = await requests.acceptTransfer(newcomer, link, {
      firstName: 'Chanelle', lastName: 'Kabila', birthDate: '1995-02-02', sex: 'F', nationality: 'CD', email: 'chanelle@example.com',
      phone: '0810200002', emergencyName: 'Contact', emergencyPhone: '0810200009', tshirtSize: 'M', rulesAccepted: true,
    } as any, {});

    expect(res).toMatchObject({ status: 'DONE', bibNumber: bib });
    const [old, fresh] = await Promise.all([
      prisma.participant.findUniqueOrThrow({ where: { id }, include: { history: true } }),
      prisma.participant.findUniqueOrThrow({ where: { id: res.participantId }, include: { history: true } }),
    ]);
    expect([old.status, old.bibNumber]).toEqual([ParticipantStatus.TRANSFERRED, null]);
    expect([fresh.status, fresh.bibNumber, fresh.firstName, fresh.customerId, fresh.certificateStatus])
      .toEqual([ParticipantStatus.CONFIRMED, bib, 'Chanelle', newcomer.id, CertificateStatus.TO_PROVIDE]);
    expect(fresh.history.find((h) => h.action === 'transferred_from')?.data).toMatchObject({ previous: { firstName: 'Bisimwa', lastName: 'Test' } });
    expect(old.history.some((h) => h.action === 'transferred')).toBe(true);
    // The link served once
    await expect(requests.acceptTransfer(newcomer, link, {} as any, {})).rejects.toThrow(/plus valable/);
  });
});

describe('waiting list', () => {
  it('a freed place goes to the first waiting account for 48 hours, then to the next one', async () => {
    const r = await race('Complète', 1, 300);
    const holder = await customer('243810300001');
    const { pay } = await paidRunners(r.id, holder, ['Dorcas']);
    const first = await customer('243810300002');
    const second = await customer('243810300003');
    expect(await requests.joinWaitlist(first, r.id)).toMatchObject({ position: 1 });
    expect(await requests.joinWaitlist(second, r.id)).toMatchObject({ position: 2 });

    // The organizer refunds the runner: the place is held for the first waiting account
    const refunds = new RefundsService(prisma as any, { get: () => undefined } as any);
    const runner = await prisma.participant.findFirstOrThrow({ where: { paymentId: pay.id } });
    await refunds.refundRunner(eventId, pay.id, runner.id, organizerId, 'ORGANIZER' as any, 'Blessure');
    expect(await left(r.id)).toEqual({ availableCount: 0, waitlistHeld: 1 });

    await requests.sweepWaitlist();
    const invited = await prisma.raceWaitlistEntry.findUniqueOrThrow({ where: { raceId_customerId: { raceId: r.id, customerId: first.id } } });
    expect(invited.status).toBe(WaitlistStatus.INVITED);
    expect(invited.inviteExpiresAt!.getTime() - invited.invitedAt!.getTime()).toBe(48 * 3600_000);
    expect(notify.text).toHaveBeenCalledWith('243810300002', expect.stringContaining('réservée pour vous'));

    // 48 hours later, unused: the next one is invited, the place still held
    await prisma.raceWaitlistEntry.update({ where: { id: invited.id }, data: { inviteExpiresAt: new Date(Date.now() - 1000) } });
    await requests.sweepWaitlist();
    const after = await prisma.raceWaitlistEntry.findMany({ where: { raceId: r.id }, orderBy: { createdAt: 'asc' } });
    expect(after.map((e) => e.status)).toEqual([WaitlistStatus.EXPIRED, WaitlistStatus.INVITED]);
    expect(await left(r.id)).toEqual({ availableCount: 0, waitlistHeld: 1 });

    // The second one registers with their link: the held place becomes theirs
    const token = 'jeton-de-test';
    await prisma.raceWaitlistEntry.update({ where: { id: after[1].id }, data: { inviteTokenHash: hashToken(token) } });
    await expect(prisma.$transaction((tx) => takeWaitlistPlace(tx, token, first.id, r.id))).rejects.toThrow(/pas valable/);
    await prisma.$transaction((tx) => takeWaitlistPlace(tx, token, second.id, r.id));
    expect(await left(r.id)).toEqual({ availableCount: 0, waitlistHeld: 0 });
    expect((await prisma.raceWaitlistEntry.findUniqueOrThrow({ where: { id: after[1].id } })).status).toBe(WaitlistStatus.REGISTERED);

    // The runner refund comes off what the organizer is owed
    const payouts = new PayoutsService(prisma as any);
    const row = (await (payouts as any).summaries({ organizerId })).find((x: any) => x.eventId === eventId);
    expect(row.refunded).toBeGreaterThanOrEqual(20);
  });

  it('a deferral and an unpaid order free their places too, to the list first', async () => {
    const r = await race('Report', 2, 400);
    const holder = await customer('243810400001');
    const { ids: [id] } = await paidRunners(r.id, holder, ['Esther']);
    // The other place: held by an order being paid
    const pending = await prisma.payment.create({ data: { reference: `TEST-${crypto.randomUUID()}`, eventId, holderName: 'X', holderEmail: 'x@example.com', amount: 20, currency: 'USD', paymentMethod: 'mobile_money', items: [] } });
    payments.push(pending.id);
    await prisma.race.update({ where: { id: r.id }, data: { availableCount: { decrement: 1 } } });
    await prisma.participant.create({ data: {
      raceId: r.id, eventId, paymentId: pending.id, orderRef: pending.reference, firstName: 'Fiston', lastName: 'Test', birthDate: new Date('1990-01-01'),
      sex: 'M', nationality: 'CD', email: 'f@example.com', phone: '243810400009', emergencyName: 'C', emergencyPhone: '243810400008', rulesAcceptedAt: new Date(), price: 20, tierLabel: 'Normal',
    } });
    const waiting = await customer('243810400002');
    await requests.joinWaitlist(waiting, r.id);

    await requests.requestDeferral(holder, id, 'INJURY', {}, pdf);
    expect((await prisma.participant.findUniqueOrThrow({ where: { id } })).status).toBe(ParticipantStatus.DEFERRED);
    expect(await left(r.id)).toEqual({ availableCount: 0, waitlistHeld: 1 });

    // Nobody else waiting: the unpaid order's place goes back on sale
    await prisma.$transaction((tx) => releaseRacePlaces(tx, pending.id));
    expect(await left(r.id)).toEqual({ availableCount: 1, waitlistHeld: 1 });
  });
});

describe('certificate reminders', () => {
  it('reminds 14 then 7 days before the deadline the runners without a validated certificate, once each', async () => {
    const r = await race('Relances', 10, 500);
    const owner = await customer('243810500001');
    const { ids: [missing, approved] } = await paidRunners(r.id, owner, ['Gloire', 'Hortense']);
    await prisma.participant.update({ where: { id: approved }, data: { certificateStatus: CertificateStatus.APPROVED } });
    const deadline = new Date('2027-06-01T00:00:00Z');
    const day = 86_400_000;
    const sentTo = () => mails.filter((m) => m.subject.startsWith('Certificat médical à déposer')).map((m) => m.to);

    mails.length = 0;
    await requests.remindCertificates(new Date(deadline.getTime() - 15 * day));
    expect(sentTo()).not.toContain('gloire@example.com');
    await requests.remindCertificates(new Date(deadline.getTime() - 14 * day + 3600_000));
    await requests.remindCertificates(new Date(deadline.getTime() - 14 * day + 7200_000)); // same day again
    expect(sentTo().filter((t) => t === 'gloire@example.com')).toHaveLength(1);
    expect(sentTo()).not.toContain('hortense@example.com');
    await requests.remindCertificates(new Date(deadline.getTime() - 7 * day + 3600_000));
    expect(sentTo().filter((t) => t === 'gloire@example.com')).toHaveLength(2);
    expect((await prisma.participantHistory.findMany({ where: { participantId: missing, action: 'certificate_reminder' } })).map((h) => (h.data as any).days).sort())
      .toEqual([14, 7]);
  });
});
