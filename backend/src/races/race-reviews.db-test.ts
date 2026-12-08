/**
 * Race reviews against a real PostgreSQL: only an arrived runner may leave one, and it is shown
 * once the organizer approves it. Local database only:  npm run test:db
 */
import { EventType, ParticipantStatus, PrismaClient, ResultStatus } from '@prisma/client';
import { RaceReviewsService } from './race-reviews.service';

const prisma = new PrismaClient();
const reviews = new RaceReviewsService(prisma as any);
const tag = Date.now();
const phone = `24381${String(tag).slice(-7)}`;
let eventId: string;
let organizerId: string;
let raceId: string;
let customer: any;
const ids: Record<string, string> = {};

async function runner(name: string, result: ResultStatus | null, over: Record<string, unknown> = {}) {
  const p = await prisma.participant.create({
    data: {
      raceId, eventId, orderRef: 'TEST', firstName: name, lastName: 'tshibangu', birthDate: new Date('1990-01-01'), sex: 'F', nationality: 'CD',
      email: `${name}-${tag}@example.com`, phone, emergencyName: 'C', emergencyPhone: '243810900002', rulesAcceptedAt: new Date(),
      price: 0, tierLabel: 'Gratuit', status: ParticipantStatus.CONFIRMED, customerId: customer.id, ...over,
    },
  });
  if (result) await prisma.raceResult.create({ data: { participantId: p.id, raceId, eventId, status: result, officialMs: result === 'FINISHED' ? 2400000 : null } });
  ids[name] = p.id;
}

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  organizerId = (await prisma.user.findFirstOrThrow({ where: { role: 'ORGANIZER' } })).id;
  customer = await prisma.customer.create({ data: { phone } });
  eventId = (await prisma.event.create({
    data: {
      name: `Test avis ${tag}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.RACE, startDate: new Date('2026-11-01T05:00:00Z'),
      endDate: new Date('2026-11-01T12:00:00Z'), totalCapacity: 100, status: 'PUBLISHED', organizerId, raceSettings: { create: {} },
    },
  })).id;
  raceId = (await prisma.race.create({
    data: { eventId, name: '10 km', distanceKm: 10, startAt: new Date('2026-11-01T06:00:00Z'), capacity: 10, availableCount: 5, bibStart: 1, bibEnd: 99 },
  })).id;
  await runner('aline', 'FINISHED');
  await runner('bruno', 'DNF');
  await runner('chloe', 'DNS');
  await runner('david', 'DSQ');
  await runner('eva', null);
  // Registered by this account for someone else (another number): arrived, but not theirs to review
  await runner('fanny', 'FINISHED', { phone: '243810000999' });
});

afterAll(async () => {
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.customer.delete({ where: { id: customer.id } });
  await prisma.$disconnect();
});

describe('race reviews (database)', () => {
  it('are refused to a runner not classed « arrivé », and before the results are published', async () => {
    await expect(reviews.submit(customer, ids.aline, { rating: 5 })).rejects.toThrow(/arrivé/);
    await prisma.raceSettings.update({ where: { eventId }, data: { resultsPublishedAt: new Date() } });
    for (const name of ['bruno', 'chloe', 'david', 'eva']) {
      await expect(reviews.submit(customer, ids[name], { rating: 5, comment: 'Super' })).rejects.toThrow(/Seuls les coureurs classés « arrivé »/);
    }
    await expect(reviews.submit(customer, ids.fanny, { rating: 5 })).rejects.toThrow(/introuvable/);
    expect(await prisma.raceReview.count({ where: { eventId } })).toBe(0);
  });

  it('from an arrived runner, waits for the organizer, then is shown with a short name', async () => {
    const sent = await reviews.submit(customer, ids.aline, { rating: 4, comment: '  Belle course,\u0007 bien organisée  ' });
    expect(sent).toMatchObject({ rating: 4, comment: 'Belle course, bien organisée', status: 'PENDING' });
    expect((await reviews.published(eventId)).count).toBe(0);

    const { reviews: list, counts } = await reviews.list(eventId, organizerId, 'ORGANIZER' as any);
    expect(counts).toMatchObject({ PENDING: 1, APPROVED: 0 });
    await reviews.moderate(eventId, list[0].id, organizerId, 'ORGANIZER' as any, { decision: 'APPROVED' });
    expect(await reviews.published(eventId)).toMatchObject({ count: 1, average: 4, reviews: [{ author: 'aline T.', rating: 4, race: '10 km' }] });

    // Changed by the runner: back to the organizer, no longer shown meanwhile
    await reviews.submit(customer, ids.aline, { rating: 2, comment: 'Ravitaillements vides au km 8' });
    expect((await reviews.published(eventId)).count).toBe(0);
    await reviews.moderate(eventId, list[0].id, organizerId, 'ORGANIZER' as any, { decision: 'REJECTED', note: 'Merci, nous corrigerons' });
    expect((await prisma.raceReview.findUniqueOrThrow({ where: { participantId: ids.aline } })).moderationNote).toBe('Merci, nous corrigerons');
    expect((await reviews.published(eventId)).count).toBe(0);
  });
});
