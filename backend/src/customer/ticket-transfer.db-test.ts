/**
 * Ticket transfer from the ZAYA app, against a real PostgreSQL.
 * Local database only:  npm run test:db  (creates its own event, removes what it made)
 */
import { EventType, PrismaClient, TicketStatus } from '@prisma/client';
import { CustomerService } from './customer.service';
import { QrcodeService } from '../qrcode/qrcode.service';
import { ticketLinkToken } from './ticket-link';

const prisma = new PrismaClient();
let eventId: string;
let templateId: string;
const customers: string[] = [];
const sent: { to: string; text: string }[] = [];
const sms: any = { enabled: true, send: jest.fn(async (to: string, text: string) => { sent.push({ to, text }); }) };
const counters = new Map<string, number>();
const redis: any = {
  incr: jest.fn(async (k: string) => { counters.set(k, (counters.get(k) ?? 0) + 1); return counters.get(k)!; }),
  incrBy: jest.fn(async (k: string, n: number) => { counters.set(k, (counters.get(k) ?? 0) + n); return counters.get(k)!; }),
  expire: jest.fn(),
};
const service = new CustomerService(prisma as any, {} as any, sms, redis);
let seq = 0;

async function customer(phone: string, firstName = 'Client') {
  const c = await prisma.customer.create({ data: { phone, firstName, lastName: 'Test' } });
  customers.push(c.id);
  return c;
}

async function ticket(phone: string, data: Partial<{ source: string; status: TicketStatus; checkedInAt: Date }> = {}) {
  return prisma.ticket.create({
    data: {
      serialNumber: `TT${Date.now()}-${++seq}`, holderPhone: phone, holderName: 'Ancien', holderEmail: 'ancien@exemple.com',
      status: TicketStatus.VALID, price: 10, source: 'ONLINE', eventId, templateId, ...data,
    },
  });
}

beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ces tests ne tournent que sur la base locale`);
  const user = await prisma.user.findFirst({ where: { role: 'ORGANIZER' } });
  if (!user) throw new Error('Il faut un compte organisateur dans la base locale');
  const event = await prisma.event.create({
    data: {
      name: `Test transfert ${Date.now()}`, venue: 'Test', city: 'Kinshasa', country: 'RDC', type: EventType.CONCERT,
      startDate: new Date(Date.now() + 30 * 86400_000), endDate: new Date(Date.now() + 31 * 86400_000), totalCapacity: 100,
      status: 'PUBLISHED', organizerId: user.id,
    },
  });
  eventId = event.id;
  const template = await prisma.ticketTemplate.create({ data: { eventId, name: 'Standard', price: 10, quantity: 100, availableCount: 100 } });
  templateId = template.id;
});

afterAll(async () => {
  await prisma.ticket.deleteMany({ where: { eventId } });
  await prisma.ticketTemplate.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } });
  await prisma.customer.deleteMany({ where: { id: { in: customers } } });
  await prisma.$disconnect();
});

describe('ticket transfer', () => {
  it('moves the ticket to the new number with a new serial, and tells them by SMS', async () => {
    const owner = await customer('243810200001', 'Grâce');
    const t = await ticket(owner.phone);
    const res = await service.transferTicket(owner, t.id, { phone: '0820200002', name: '  Paul   Kabeya ' });

    expect(res).toMatchObject({ to: '+243820200002', name: 'Paul Kabeya', smsSent: true });
    const after = await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(after).toMatchObject({ holderPhone: '243820200002', holderName: 'Paul Kabeya', holderEmail: null });
    expect(after.serialNumber).toMatch(new RegExp(`^${t.serialNumber}-T[A-Z0-9]{4}$`));
    expect((after.metadata as any).transfers).toEqual([expect.objectContaining({ from: '243810200001', to: '243820200002', serial: t.serialNumber })]);
    expect(sent.at(-1)).toMatchObject({ to: '+243820200002' });
    expect(sent.at(-1)!.text).toContain('Grâce Test');

    // The QR shown until now no longer matches; the wallets follow
    expect(QrcodeService.ticketQrContent(t.id, t.serialNumber)).not.toEqual(QrcodeService.ticketQrContent(t.id, after.serialNumber));
    expect((await service.wallet(owner)).map((x) => x.id)).not.toContain(t.id);
    const receiver = await customer('243820200002');
    const wallet = await service.wallet(receiver);
    expect(wallet.find((x) => x.id === t.id)).toMatchObject({ transferable: true, serialNumber: after.serialNumber });

    // Given on again: one ending replaces the other
    await service.transferTicket(receiver, t.id, { phone: '0810200001', name: 'Grâce Test' });
    const back = await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(back.serialNumber).toMatch(new RegExp(`^${t.serialNumber}-T[A-Z0-9]{4}$`));
    expect((back.metadata as any).transfers).toHaveLength(2);
  });

  it('refuses used tickets, invitations, someone else\'s ticket and one\'s own number', async () => {
    const owner = await customer('243810200003');
    const used = await ticket(owner.phone, { status: TicketStatus.USED, checkedInAt: new Date() });
    await expect(service.transferTicket(owner, used.id, { phone: '0820200004', name: 'Paul' })).rejects.toThrow('déjà utilisé');
    const invitation = await ticket(owner.phone, { source: 'INVITATION' });
    await expect(service.transferTicket(owner, invitation.id, { phone: '0820200004', name: 'Paul' })).rejects.toThrow('invitation');
    const mine = await ticket(owner.phone);
    await expect(service.transferTicket(owner, mine.id, { phone: '+243 810 200 003', name: 'Paul' })).rejects.toThrow('déjà à ton numéro');
    const other = await customer('243810200005');
    await expect(service.transferTicket(other, mine.id, { phone: '0820200004', name: 'Paul' })).rejects.toThrow('introuvable');
    expect((await service.wallet(owner)).find((x) => x.id === invitation.id)).toMatchObject({ transferable: false });
  });

  it('stops once the event has started', async () => {
    const owner = await customer('243810200006');
    const t = await ticket(owner.phone);
    await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() - 3600_000) } });
    try {
      await expect(service.transferTicket(owner, t.id, { phone: '0820200007', name: 'Paul' })).rejects.toThrow('a commencé');
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() + 30 * 86400_000) } });
    }
  });

  it('keeps the transfer when the SMS cannot go', async () => {
    const owner = await customer('243810200008');
    const t = await ticket(owner.phone);
    sms.send.mockRejectedValueOnce(new Error('Crédits SMS épuisés'));
    const res = await service.transferTicket(owner, t.id, { phone: '0820200009', name: 'Paul' });
    expect(res.smsSent).toBe(false);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).holderPhone).toBe('243820200009');
  });
});

describe('ticket copy by SMS', () => {
  it('sends the account its ticket link, which opens the ticket with its QR', async () => {
    const owner = await customer('243810200010', 'Grâce');
    const t = await ticket(owner.phone);
    const res = await service.sendTicketBySms(owner, t.id);
    expect(res).toEqual({ sentTo: '+243810200010', left: 2 });
    const { to, text } = sent.at(-1)!;
    expect(to).toBe('+243810200010');
    const token = ticketLinkToken(t.id, t.serialNumber);
    expect(text).toContain(`/b/${token}`);
    expect(text).toContain('Standard');
    expect(text.length).toBeLessThan(200);

    const page = await service.ticketByLink(token);
    expect(page).toMatchObject({ ticketId: t.id, serialNumber: t.serialNumber, appOnly: false, qrTag: QrcodeService.ticketQrTag(t.id), phone: null });
    await expect(service.ticketByLink(token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a'))).rejects.toThrow('plus valable');
    await expect(service.ticketByLink('nimportequoi')).rejects.toThrow('plus valable');
  });

  it('a transfer ends the links sent before', async () => {
    const owner = await customer('243810200011');
    const t = await ticket(owner.phone);
    const token = ticketLinkToken(t.id, t.serialNumber);
    await service.transferTicket(owner, t.id, { phone: '0820200012', name: 'Paul' });
    await expect(service.ticketByLink(token)).rejects.toThrow('plus valable');
  });

  it('three copies a day per ticket; an SMS that fails does not count', async () => {
    const owner = await customer('243810200013');
    const t = await ticket(owner.phone);
    sms.send.mockRejectedValueOnce(new Error('Crédits SMS épuisés'));
    await expect(service.sendTicketBySms(owner, t.id)).rejects.toThrow('Crédits SMS épuisés');
    for (let i = 0; i < 3; i++) await service.sendTicketBySms(owner, t.id);
    await expect(service.sendTicketBySms(owner, t.id)).rejects.toThrow('3 copies');
    const used = await ticket(owner.phone, { status: TicketStatus.USED });
    await expect(service.sendTicketBySms(owner, used.id)).rejects.toThrow('ne peut plus servir');
  });

  it('an « app only » ticket page has no QR, only the app\'s number half hidden', async () => {
    const owner = await customer('243810200014');
    const t = await ticket(owner.phone);
    await prisma.event.update({ where: { id: eventId }, data: { appOnlyTickets: true } });
    try {
      const page = await service.ticketByLink(ticketLinkToken(t.id, t.serialNumber));
      expect(page).toMatchObject({ appOnly: true, qrTag: null, phone: '+24381…014' });
      // The wallet gives the app the rotating key
      expect((await service.wallet(owner)).find((x) => x.id === t.id)).toMatchObject({ rotation: { step: 30 } });
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { appOnlyTickets: false } });
    }
  });
});

