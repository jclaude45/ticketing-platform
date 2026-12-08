/**
 * Race orders against a real PostgreSQL (what mocks cannot show: two orders at the same moment).
 * Local database only:  npm run test:db
 * It creates its own organizer event and removes everything it made.
 */
import { EventType, ParticipantStatus, PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import { PaymentService } from '../payment/payment.service';
import { confirmRaceOrder, confirmRunners, releaseRacePlaces, takeRacePlaces } from './race-orders';

const prisma = new PrismaClient();
let eventId: string;
let organizerId: string;
const made: { payments: string[] } = { payments: [] };

const day = new Date('2027-06-13T05:00:00Z');

async function race(name: string, capacity: number, bibStart: number, bibEnd: number) {
  return prisma.race.create({
    data: { eventId, name, distanceKm: 10, startAt: day, capacity, availableCount: capacity, bibStart, bibEnd },
  });
}

function runner(raceId: string, n: number, paymentId: string | null = null) {
  return {
    id: crypto.randomUUID(), raceId, eventId, paymentId, orderRef: `TEST-${n}`,
    firstName: `Coureur${n}`, lastName: 'Test', birthDate: new Date('1990-01-01'), sex: 'F', nationality: 'CD',
    email: `coureur${n}@example.com`, phone: '243810000001', emergencyName: 'Contact', emergencyPhone: '243810000002',
    rulesAcceptedAt: new Date(), price: 10, tierLabel: 'Normal',
  };
}

/** One order: places taken and runners created together, as the registration does */
function order(raceId: string, raceName: string, runners: ReturnType<typeof runner>[]) {
  return prisma.$transaction(async (tx) => {
    await takeRacePlaces(tx, new Map([[raceId, { name: raceName, count: runners.length }]]));
    await tx.participant.createMany({ data: runners });
  });
}

async function payment(status = 'PENDING') {
  const p = await prisma.payment.create({
    data: {
      reference: `TEST-${crypto.randomUUID()}`, eventId, holderName: 'Test', holderEmail: 't@example.com',
      amount: 10, currency: 'USD', paymentMethod: 'mobile_money', items: [], status: status as any,
    },
  });
  made.payments.push(p.id);
  return p;
}

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  const organizer = await prisma.user.findFirst({ where: { role: 'ORGANIZER' } });
  if (!organizer) throw new Error('Il faut un compte organisateur dans la base locale');
  organizerId = organizer.id;
  const event = await prisma.event.create({
    data: {
      name: `Test courses ${Date.now()}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.RACE,
      startDate: new Date('2027-06-13T04:00:00Z'), endDate: new Date('2027-06-13T14:00:00Z'), totalCapacity: 100,
      status: 'PUBLISHED', organizerId,
    },
  });
  eventId = event.id;
});

afterAll(async () => {
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.payment.deleteMany({ where: { id: { in: made.payments } } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.$disconnect();
});

describe('race orders (database)', () => {
  it('two orders on the last place at the same moment: one passes, the other is told why', async () => {
    const r = await race('Dernière place', 1, 1, 10);
    const results = await Promise.allSettled([order(r.id, r.name, [runner(r.id, 1)]), order(r.id, r.name, [runner(r.id, 2)])]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason.message).toMatch(/« Dernière place » est complète/);
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(0);
    expect(await prisma.participant.count({ where: { raceId: r.id } })).toBe(1);
  });

  it('gives each runner the lowest free bib of their race, never twice, even confirmed at once', async () => {
    const a = await race('10 km', 50, 101, 150);
    const b = await race('5 km', 50, 201, 250);
    const first = [runner(a.id, 3), runner(a.id, 4), runner(b.id, 5)];
    const second = [runner(a.id, 6), runner(b.id, 7)];
    await order(a.id, a.name, first.filter((x) => x.raceId === a.id));
    await order(b.id, b.name, first.filter((x) => x.raceId === b.id));
    await order(a.id, a.name, second.filter((x) => x.raceId === a.id));
    await order(b.id, b.name, second.filter((x) => x.raceId === b.id));

    await Promise.all([first, second].map((rs) => prisma.$transaction((tx) => confirmRunners(tx, rs.map((x) => ({ id: x.id, raceId: x.raceId }))))));

    const bibs = await prisma.participant.findMany({ where: { raceId: { in: [a.id, b.id] } }, select: { raceId: true, bibNumber: true, status: true } });
    expect(bibs.every((x) => x.status === ParticipantStatus.CONFIRMED)).toBe(true);
    expect(bibs.filter((x) => x.raceId === a.id).map((x) => x.bibNumber).sort()).toEqual([101, 102, 103]);
    expect(bibs.filter((x) => x.raceId === b.id).map((x) => x.bibNumber).sort()).toEqual([201, 202]);
  });

  it('frees the places of an order not paid, and takes them again if it is paid late', async () => {
    const r = await race('Semi', 2, 301, 310);
    const pay = await payment();
    await order(r.id, r.name, [runner(r.id, 8, pay.id), runner(r.id, 9, pay.id)]);
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(0);

    await prisma.$transaction((tx) => releaseRacePlaces(tx, pay.id));
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(2);
    expect(await prisma.participant.count({ where: { paymentId: pay.id, status: ParticipantStatus.CANCELLED } })).toBe(2);

    // Paid after the release, the places still free: confirmed with bibs
    await prisma.$transaction((tx) => confirmRaceOrder(tx, pay.id, false));
    const runners = await prisma.participant.findMany({ where: { paymentId: pay.id } });
    expect(runners.map((x) => x.status)).toEqual([ParticipantStatus.CONFIRMED, ParticipantStatus.CONFIRMED]);
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(0);
  });

  it('paid late when the places were taken by others: nothing confirmed (the payment flow then alerts the organizer)', async () => {
    const r = await race('Marathon', 1, 401, 410);
    const late = await payment();
    await order(r.id, r.name, [runner(r.id, 10, late.id)]);
    await prisma.$transaction((tx) => releaseRacePlaces(tx, late.id));
    await order(r.id, r.name, [runner(r.id, 11)]); // someone else takes the freed place

    await expect(prisma.$transaction((tx) => confirmRaceOrder(tx, late.id, false))).rejects.toThrow(/complète/);
    expect((await prisma.participant.findFirstOrThrow({ where: { paymentId: late.id } })).status).toBe(ParticipantStatus.CANCELLED);
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(0);
  });

  it('releases an order still unpaid 15 minutes after it was made (job of the queue)', async () => {
    const r = await race('Relais', 3, 501, 510);
    const pay = await payment();
    await order(r.id, r.name, [runner(r.id, 12, pay.id)]);
    const alerts: any = { paidWithoutTickets: jest.fn(), saleCompleted: jest.fn() };
    const shop: any = { cancelForPayment: jest.fn() };
    const payments = new PaymentService(prisma as any, { get: () => undefined } as any, {} as any, {} as any, shop, alerts);

    await payments.expireRaceHold(pay.id); // never sent to FlexPay (no order number): released
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: pay.id } })).status).toBe('FAILED');
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(3);
    await payments.expireRaceHold(pay.id); // run twice (a retried job): nothing more given back
    expect((await prisma.race.findUniqueOrThrow({ where: { id: r.id } })).availableCount).toBe(3);
  });
});
