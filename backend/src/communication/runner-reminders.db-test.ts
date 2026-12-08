/**
 * A race's J-7 and J-1 messages against a real PostgreSQL: they go to every confirmed runner,
 * and to them only. Local database only:  npm run test:db
 */
import { CampaignStatus, CampaignType, EventType, ParticipantStatus, PrismaClient, RecipientStatus } from '@prisma/client';
import { CommunicationService, reminderTime } from './communication.service';

const prisma = new PrismaClient();
const config: any = { get: (k: string) => ({ 'frontend.publicUrl': 'https://zaya.live', 'email.from': 'test@zaya.live' } as any)[k] };
const svc: any = new CommunicationService(
  prisma as any, config, { getEffectivePlan: async () => ({ plan: { code: 'FREE', allowCommunication: false } }) } as any,
  {} as any, { enabled: false } as any, {} as any,
);
const mails: { to: string; subject: string; html: string }[] = [];
let refuse: (to: string) => boolean = () => false;
svc.sendEmail = jest.fn(async (to: string, subject: string, html: string) => {
  if (refuse(to)) throw Object.assign(new Error('Daily sending limit reached'), { quota: true });
  mails.push({ to, subject, html });
});

let eventId: string;
let organizerId: string;
let raceId: string;
const start = new Date(Date.now() + 10 * 24 * 3600 * 1000);
const tag = Date.now();
const email = (n: string) => `${n}-${tag}@example.com`;

async function runner(first: string, status: ParticipantStatus, bibNumber: number | null) {
  return prisma.participant.create({
    data: {
      raceId, eventId, orderRef: 'TEST', firstName: first, lastName: 'Coureur', birthDate: new Date('1990-01-01'), sex: 'F',
      nationality: 'CD', email: email(first), phone: '243810900001', emergencyName: 'C', emergencyPhone: '243810900002',
      rulesAcceptedAt: new Date(), price: 0, tierLabel: 'Gratuit', status, bibNumber,
    },
  });
}

async function send(type: CampaignType) {
  const campaign = await prisma.notificationCampaign.findFirstOrThrow({ where: { eventId, type }, include: { event: true } });
  const recipients = await svc.buildRecipients(campaign);
  await svc.assertSendAllowed(campaign, recipients);
  await svc.dispatchCampaign(campaign, recipients);
  return prisma.notificationCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
}

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  organizerId = (await prisma.user.findFirstOrThrow({ where: { role: 'ORGANIZER' } })).id;
  const event = await prisma.event.create({
    data: {
      name: `Test messages coureurs ${tag}`, venue: 'Stade des Martyrs', city: 'Kinshasa', country: 'RDC', type: EventType.RACE,
      timeZone: 'Africa/Kinshasa', startDate: start, endDate: new Date(start.getTime() + 8 * 3600 * 1000), totalCapacity: 100,
      status: 'PUBLISHED', organizerId,
      raceSettings: { create: { pickupPlace: 'Salle polyvalente', pickupHours: 'Vendredi 10 h – 18 h', pickupMapUrl: 'https://maps.example.com/?q=1&z=2' } },
    },
  });
  eventId = event.id;
  raceId = (await prisma.race.create({
    data: { eventId, name: 'Semi-marathon', distanceKm: 21.1, startAt: new Date(start.getTime() + 3600 * 1000), capacity: 10, availableCount: 10, bibStart: 1, bibEnd: 99 },
  })).id;
  await prisma.emailUnsubscribe.create({ data: { organizerId, email: email('gabriel') } });
});

afterAll(async () => {
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.emailUnsubscribe.deleteMany({ where: { organizerId, email: email('gabriel') } });
  await prisma.$disconnect();
});

describe('runners\' J-7 and J-1 messages (database)', () => {
  it('are scheduled once at 8:00 where the race is, and sent to the confirmed runners only, with their bib and the pickup', async () => {
    const aline = await runner('aline', ParticipantStatus.CONFIRMED, 1);
    await runner('bruno', ParticipantStatus.CONFIRMED, null);
    await runner('chloe', ParticipantStatus.PENDING_PAYMENT, null);
    await runner('david', ParticipantStatus.CANCELLED, 3);
    await runner('eva', ParticipantStatus.TRANSFERRED, null);
    await runner('fanny', ParticipantStatus.DEFERRED, null);
    await runner('gabriel', ParticipantStatus.CONFIRMED, 4); // unsubscribed from this organizer's messages

    expect(await svc.createReminders(await prisma.event.findUniqueOrThrow({ where: { id: eventId } }), organizerId)).toEqual(['REMINDER_7D', 'REMINDER_1D']);
    const j7 = await prisma.notificationCampaign.findFirstOrThrow({ where: { eventId, type: CampaignType.REMINDER_7D } });
    expect(j7.scheduledAt).toEqual(reminderTime(start, 'Africa/Kinshasa', 7));
    expect(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Kinshasa', hour: '2-digit', minute: '2-digit' }).format(j7.scheduledAt!)).toBe('08:00');
    // Asked again: nothing more
    expect(await svc.createReminders(await prisma.event.findUniqueOrThrow({ where: { id: eventId } }), organizerId)).toEqual([]);

    // The free plan without campaigns does not hold them
    const sent = await send(CampaignType.REMINDER_7D);
    expect(sent.status).toBe(CampaignStatus.SENT);
    expect(mails.map(m => m.to).sort()).toEqual([email('aline'), email('bruno')]);

    const toAline = mails.find(m => m.to === email('aline'))!;
    expect(toAline.subject).toContain('J-7');
    expect(toAline.html).toContain('N° 1');
    expect(toAline.html).toContain('Semi-marathon');
    expect(toAline.html).toContain('Salle polyvalente');
    expect(toAline.html).toContain('href="https://maps.example.com/?q=1&amp;z=2"');
    expect(toAline.html).toContain(`https://zaya.live/courses/${eventId}`);
    expect(toAline.html).not.toMatch(/\{\{|<!--if:/);
    // No bib yet: no bib line
    expect(mails.find(m => m.to === email('bruno'))!.html).not.toContain('Votre dossard :');
    expect(await prisma.campaignRecipient.count({ where: { campaignId: sent.id, participantId: aline.id } })).toBe(1);
  });

  it('when the quota is reached, goes on an hour later to the runners confirmed by then, and no longer to one who cancelled', async () => {
    mails.length = 0;
    refuse = (to) => to !== email('aline');
    const stopped = await send(CampaignType.REMINDER_1D);
    // Spread: rescheduled by itself, not failed nor waiting for « Reprendre »
    expect(stopped.status).toBe(CampaignStatus.SCHEDULED);
    expect(stopped.scheduledAt!.getTime()).toBeGreaterThan(Date.now() + 55 * 60 * 1000);
    expect(mails.map(m => m.to)).toEqual([email('aline')]);

    // Meanwhile Bruno cancels and Hugo's registration is confirmed
    await prisma.participant.updateMany({ where: { eventId, firstName: 'bruno' }, data: { status: ParticipantStatus.CANCELLED } });
    await runner('hugo', ParticipantStatus.CONFIRMED, 7);
    refuse = () => false;
    const done = await send(CampaignType.REMINDER_1D);
    expect(done.status).toBe(CampaignStatus.SENT);
    expect(mails.map(m => m.to)).toEqual([email('aline'), email('hugo')]);
    // Bruno is out of the audience: not a failed send
    expect(await prisma.campaignRecipient.count({ where: { campaignId: done.id, email: email('bruno') } })).toBe(0);
    expect(await prisma.campaignRecipient.count({ where: { campaignId: done.id, status: { not: RecipientStatus.SENT } } })).toBe(0);
  });
});
