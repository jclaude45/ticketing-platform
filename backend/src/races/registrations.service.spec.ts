import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RegistrationsService } from './registrations.service';
import { ageOn, parseDay } from './runner-form';

jest.mock('../common/email/mail-domain', () => ({ assertMailDomain: jest.fn() }));

const NOW = new Date('2027-02-10T10:00:00Z');
const tier = (amount: number) => ({ label: amount ? 'Normal' : 'Gratuit', amount: new Prisma.Decimal(amount), startsAt: new Date('2027-01-01T00:00:00Z'), endsAt: new Date('2027-06-13T05:00:00Z') });
const races = [
  { id: 'marathon', name: 'Marathon', minAge: 18, startAt: new Date('2027-06-13T05:00:00Z'), priceTiers: [tier(40)] },
  { id: 'kids', name: '1 km enfants', minAge: null, startAt: new Date('2027-06-13T08:00:00Z'), priceTiers: [tier(0)] },
];
const customer: any = { id: 'cust', phone: '243810000001', firstName: 'Paul', lastName: 'Kasa', email: null };

const runner = (over: any = {}) => ({
  raceId: 'marathon', firstName: 'Grâce', lastName: 'Mbuyi', birthDate: '1994-05-21', sex: 'F', nationality: 'cd',
  email: 'grace@example.com', phone: '0891234567', emergencyName: 'Paul', emergencyPhone: '+33 6 12 34 56 78',
  tshirtSize: 'm', rulesAccepted: true, ...over,
});

function setup(opts: { others?: any[]; maxFree?: number } = {}) {
  const prisma: any = {
    event: { findUnique: jest.fn().mockResolvedValue({ id: 'ev', name: 'Marathon de Kinshasa', type: 'RACE', status: 'PUBLISHED', timeZone: 'Africa/Kinshasa', currency: 'USD', feePayer: 'BUYER' }) },
    raceSettings: { findUnique: jest.fn().mockResolvedValue({ tshirtSizes: ['S', 'M', 'L'], customFields: [], maxFreePerOrder: opts.maxFree ?? 10 }) },
    race: { findMany: jest.fn().mockResolvedValue(races), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    participant: {
      findMany: jest.fn().mockResolvedValue(opts.others ?? []),
      createMany: jest.fn(),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ bibStart: 1, bibEnd: 999, name: 'x' }]),
  };
  prisma.participant.update = jest.fn();
  prisma.participantHistory = { create: jest.fn() };
  prisma.emailSuppression = { findMany: jest.fn().mockResolvedValue([]) };
  prisma.$transaction = jest.fn((fn: any) => fn(prisma));
  const payments: any = { initiateRaceOrder: jest.fn().mockResolvedValue({ reference: 'ZAYA-1', status: 'pending_validation' }) };
  const config: any = { get: () => undefined };
  const service = new RegistrationsService(prisma, payments, {} as any, config, { add: jest.fn().mockResolvedValue({}) } as any);
  return { service, prisma, payments };
}

beforeAll(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }));
afterAll(() => jest.useRealTimers());

describe('runner age', () => {
  it('is counted on the race day, from the birth date', () => {
    const born = parseDay('2009-06-13')!;
    expect(ageOn(born, '2027-06-12')).toBe(17);
    expect(ageOn(born, '2027-06-13')).toBe(18);
    expect(parseDay('2027-02-30')).toBeNull();
  });
});

describe('RegistrationsService.register', () => {
  it('refuses a runner too young for the race', async () => {
    const { service, payments } = setup();
    await expect(service.register(customer, 'ev', { runners: [runner({ birthDate: '2010-01-01' })], paymentMethod: 'mobile_money' } as any))
      .rejects.toThrow(/aura 17 ans le jour de la course : « Marathon » est ouverte à partir de 18 ans/);
    expect(payments.initiateRaceOrder).not.toHaveBeenCalled();
  });

  it('registers several runners on several races in one order and one payment (the free race included)', async () => {
    const { service, prisma, payments } = setup();
    const res = await service.register(customer, 'ev', {
      runners: [runner(), runner({ firstName: 'Jean', sex: 'M', birthDate: '1990-03-01' }), runner({ raceId: 'kids', firstName: 'Léa', birthDate: '2019-04-02' })],
      paymentMethod: 'mobile_money',
    } as any);
    expect(res).toMatchObject({ status: 'PENDING', holdMinutes: 15 });
    const o = payments.initiateRaceOrder.mock.calls[0][0];
    // Two paid runners at 40 $, ZAYA's 9 % added (the buyer pays it); the free runner adds nothing
    expect(o).toMatchObject({ amount: 87.2, ticketAmount: 80, feeAmount: 7.2, netAmount: 80, holder: { name: 'Paul Kasa', email: 'grace@example.com' } });

    await o.createRunners(prisma, { id: 'pay', reference: 'ZAYA-1' });
    expect(prisma.race.updateMany.mock.calls.map((c: any) => [c[0].where.id, c[0].data.availableCount.decrement])).toEqual([['marathon', 2], ['kids', 1]]);
    const rows = prisma.participant.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ paymentId: 'pay', orderRef: 'ZAYA-1', nationality: 'CD', phone: '243891234567', emergencyPhone: '+33612345678', tshirtSize: 'M', price: new Prisma.Decimal(40) });
  });

  it('confirms an order of free races at once, without payment', async () => {
    const { service, prisma, payments } = setup();
    prisma.participant.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([]);
    const res = await service.register(customer, 'ev', { runners: [runner({ raceId: 'kids', birthDate: '2018-01-01' })] } as any);
    expect(res.status).toBe('CONFIRMED');
    expect(payments.initiateRaceOrder).not.toHaveBeenCalled();
    expect(prisma.participant.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ bibNumber: 1, status: 'CONFIRMED' }) }));
  });

  it('limits the free registrations of one order', async () => {
    const { service } = setup({ maxFree: 1 });
    const kids = [runner({ raceId: 'kids', birthDate: '2018-01-01' }), runner({ raceId: 'kids', firstName: 'Léa', birthDate: '2019-01-01' })];
    await expect(service.register(customer, 'ev', { runners: kids } as any)).rejects.toThrow(/1 inscription gratuite au plus par commande/);
  });

  it('refuses the same runner twice on a race, in the order or already registered', async () => {
    await expect(setup().service.register(customer, 'ev', { runners: [runner(), runner({ firstName: 'GRACE' })], paymentMethod: 'card' } as any))
      .rejects.toThrow(ConflictException);
    const { service } = setup({ others: [{ id: 'p', raceId: 'marathon', firstName: 'Grace', lastName: 'MBUYI', birthDate: new Date('1994-05-21') }] });
    await expect(service.register(customer, 'ev', { runners: [runner()], paymentMethod: 'card' } as any)).rejects.toThrow(/déjà inscrit/);
  });

  it('asks the t-shirt size from the list, the race rules accepted, and the payment method', async () => {
    await expect(setup().service.register(customer, 'ev', { runners: [runner({ tshirtSize: 'XXL' })], paymentMethod: 'card' } as any)).rejects.toThrow(/taille de t-shirt/);
    await expect(setup().service.register(customer, 'ev', { runners: [runner({ rulesAccepted: false })], paymentMethod: 'card' } as any)).rejects.toThrow(/règlement/);
    await expect(setup().service.register(customer, 'ev', { runners: [runner()] } as any)).rejects.toThrow(BadRequestException);
  });
});

describe('RegistrationsService.registerWithoutAccount', () => {
  it('registers without an SMS code: the order goes to the first runner\'s number, the account made if new', async () => {
    const { service, prisma, payments } = setup();
    prisma.customer = { upsert: jest.fn().mockResolvedValue({ id: 'new', phone: '243891234567', firstName: null, lastName: null, email: null }) };
    await service.registerWithoutAccount('ev', { runners: [runner()], paymentMethod: 'mobile_money' } as any);
    expect(prisma.customer.upsert).toHaveBeenCalledWith({ where: { phone: '243891234567' }, update: {}, create: { phone: '243891234567' } });
    expect(prisma.participant.createMany).not.toHaveBeenCalled(); // created in the payment's transaction
    const order = payments.initiateRaceOrder.mock.calls[0][0];
    expect(order.holder).toMatchObject({ name: 'Grâce Mbuyi', email: 'grace@example.com', phone: '243891234567' });
  });

  it('asks to sign in for a waiting-list invitation, and a valid number', async () => {
    const { service, prisma } = setup();
    prisma.customer = { upsert: jest.fn() };
    await expect(service.registerWithoutAccount('ev', { runners: [runner()], waitlistToken: 'tok' } as any)).rejects.toThrow(/Connecte-toi/);
    await expect(service.registerWithoutAccount('ev', { runners: [runner({ phone: '12' })] } as any)).rejects.toThrow(BadRequestException);
    expect(prisma.customer.upsert).not.toHaveBeenCalled();
  });
});

describe('RegistrationsService.sendConfirmations', () => {
  it('e-mails each runner their bib, with the number to sign in with to find it', async () => {
    const prisma: any = {
      participant: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([{
        id: 'p1', eventId: 'ev', email: 'grace@example.com', phone: '243891234567', firstName: 'Grâce', bibNumber: 8004, tshirtSize: null,
        race: { name: '5 km', distanceKm: 5, startAt: new Date('2027-06-13T07:30:00Z') },
      }]) },
      event: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Marathon de Kinshasa', venue: 'Boulevard', city: 'Kinshasa', timeZone: 'Africa/Kinshasa', raceSettings: null }) },

      emailSuppression: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new RegistrationsService(prisma, {} as any, { generateQRCodeBuffer: jest.fn().mockResolvedValue(Buffer.from('qr')) } as any, { get: () => undefined } as any);
    const sendMail = jest.fn().mockResolvedValue({});
    (service as any).mailer = { sendMail };
    await service.sendConfirmations(['p1']);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe('grace@example.com');
    expect(mail.subject).toBe('Dossard n° 8004 — Marathon de Kinshasa');
    expect(mail.html).toContain('+243 89 123 4567');
    expect(mail.text).toContain('avec le numéro +243 89 123 4567');
    expect(mail.text).toContain('/r/');
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { confirmEmailAt: expect.any(Date) } });
  });

  it('texts each confirmed runner their bib, what is included, the pickup and their own link, within 2 SMS', async () => {
    process.env.ACCREDITATION_HMAC_SECRET = 'test-secret';
    const { smsSegments, toGsm } = jest.requireActual('../common/sms/gsm');
    const { runnerLinkToken } = jest.requireActual('./runner-link');
    const prisma: any = {
      participant: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([
        { id: '3f2b9c1e-0d4a-4b6c-8e7f-1a2b3c4d5e6f', eventId: 'ev', email: 'g@example.com', phone: '243891234567', firstName: 'Grâce', bibNumber: 2045, race: { name: 'Semi-marathon', startAt: new Date('2027-06-13T04:30:00Z') } },
        { id: 'p2', eventId: 'ev', email: 'x@example.com', phone: '243891234568', firstName: 'Paul', bibNumber: null, race: { name: '10 km', startAt: new Date() } },
      ]) },
      event: { findUniqueOrThrow: jest.fn().mockResolvedValue({
        name: 'Marathon de Kinshasa', venue: 'Boulevard', city: 'Kinshasa', timeZone: 'Africa/Kinshasa',
        raceSettings: { included: ['MEDAL', 'TIMING_CHIP', 'TSHIRT', 'REFRESHMENTS'], pickupPlace: 'Stade des Martyrs, porte 4', pickupHours: 'Vendredi 11 et samedi 12 juin, 10 h – 18 h' },
      }) },
    };
    const sms: any = { enabled: true, send: jest.fn().mockResolvedValue(undefined) };
    const config: any = { get: (k: string) => (k === 'frontend.publicUrl' ? 'https://zaya.live' : undefined) };
    const service = new RegistrationsService(prisma, {} as any, {} as any, config, undefined, undefined, sms);
    jest.spyOn(service, 'pause').mockResolvedValue();
    const outcome = await service.sendConfirmations(['3f2b9c1e-0d4a-4b6c-8e7f-1a2b3c4d5e6f', 'p2'], ['sms']);
    expect(outcome.sms).toEqual({ sent: 1, failed: 0 });
    expect(prisma.participant.update).toHaveBeenCalledWith({ where: { id: '3f2b9c1e-0d4a-4b6c-8e7f-1a2b3c4d5e6f' }, data: { confirmSmsAt: expect.any(Date) } });

    expect(sms.send).toHaveBeenCalledTimes(1); // no bib yet: nothing to say
    const [to, text] = sms.send.mock.calls[0];
    expect(to).toBe('+243891234567');
    expect(text).toBe(
      'Grâce, dossard 2045 (Semi-marathon) confirmé pour Marathon de Kinshasa. Inclus : médaille, puce de chronométrage, t-shirt, ravitaillements. '
      + `Retrait : Stade des Martyrs, porte 4, Vendredi 11 et samedi 12 juin, 10 h – 18 h. Dossard et QR : https://zaya.live/r/${runnerLinkToken('3f2b9c1e-0d4a-4b6c-8e7f-1a2b3c4d5e6f')}`,
    );
    expect(smsSegments(toGsm(text))).toBe(2);
  });

  it('a refused SMS does not stop the e-mail', async () => {
    const prisma: any = {
      participant: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', eventId: 'ev', email: 'g@example.com', phone: '243891234567', firstName: 'G', bibNumber: 1, tshirtSize: null, race: { name: '5 km', distanceKm: 5, startAt: new Date() } }]) },
      event: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'M', venue: 'B', city: 'K', timeZone: 'Africa/Kinshasa', raceSettings: null }) },
      emailSuppression: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const sms: any = { enabled: true, send: jest.fn().mockRejectedValue(new Error('Crédits SMS épuisés')) };
    const service = new RegistrationsService(prisma, {} as any, { generateQRCodeBuffer: jest.fn().mockResolvedValue(Buffer.from('qr')) } as any, { get: () => undefined } as any, undefined, undefined, sms);
    const sendMail = jest.fn().mockResolvedValue({});
    (service as any).mailer = { sendMail };
    await service.sendConfirmations(['p1']);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('waits when the SMS gateway is saturated, stops when the credits are out, and tells which', async () => {
    const { SmsUnavailableError } = jest.requireActual('../common/sms/sms.service');
    const runner = (i: number) => ({ id: `p${i}`, eventId: 'ev', email: '', phone: `24389123456${i}`, firstName: 'G', bibNumber: i, race: { name: '5 km', startAt: new Date() } });
    const prisma: any = {
      participant: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([runner(1), runner(2), runner(3), runner(4)]) },
      event: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'M', venue: 'B', city: 'K', timeZone: 'Africa/Kinshasa', raceSettings: null }) },
    };
    const send = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new SmsUnavailableError('Trop d’envois SMS en même temps', 60_000))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new SmsUnavailableError('Crédits SMS épuisés : l’envoi reprendra après la recharge du compte SMS'));
    const service = new RegistrationsService(prisma, {} as any, {} as any, { get: () => undefined } as any, undefined, undefined, { enabled: true, send } as any);
    const pauses: number[] = [];
    jest.spyOn(service, 'pause').mockImplementation(async (ms) => { pauses.push(ms); });
    const outcome = await service.sendConfirmations(['p1', 'p2', 'p3', 'p4'], ['sms']);
    expect(outcome.sms.sent).toBe(2);
    expect(outcome.sms.failed).toBe(1);
    expect(outcome.sms.error).toContain('Crédits');
    expect(send).toHaveBeenCalledTimes(4); // runner 4 not tried: credits out
    expect(pauses).toContain(60_000);
  });
});

describe('RegistrationsService: runners\' addresses (bounces got ZAYA\'s mail suspended)', () => {
  const runner = (id: string, email: string) => ({ id, eventId: 'ev', email, phone: null, firstName: 'G', bibNumber: 1, tshirtSize: null, race: { name: '5 km', distanceKm: 5, startAt: new Date() } });
  const make = (suppressed: string[], verdicts?: Record<string, string>) => {
    const prisma: any = {
      participant: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([runner('p1', 'ok@example.com'), runner('p2', 'Bounced@example.com'), runner('p3', 'fake@example.com')]) },
      event: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'M', venue: 'B', city: 'K', timeZone: 'Africa/Kinshasa', raceSettings: null }) },
      emailSuppression: { findMany: jest.fn().mockResolvedValue(suppressed.map((email) => ({ email }))) },
    };
    const verifier: any = verdicts ? { enabled: true, verify: jest.fn(async (e: string[]) => new Map(e.map((x) => [x, verdicts[x] ?? 'unknown']))) } : undefined;
    const service = new RegistrationsService(prisma, {} as any, { generateQRCodeBuffer: jest.fn().mockResolvedValue(Buffer.from('qr')) } as any, { get: () => undefined } as any, undefined, undefined, undefined, verifier);
    const sendMail = jest.fn().mockResolvedValue({});
    (service as any).mailer = { sendMail };
    return { service, sendMail, verifier };
  };

  it('never e-mails an address that bounced', async () => {
    const { service, sendMail } = make(['bounced@example.com']);
    const outcome = await service.sendConfirmations(['p1', 'p2', 'p3'], ['email']);
    expect(sendMail.mock.calls.map((c: any) => c[0].to)).toEqual(['ok@example.com', 'fake@example.com']);
    expect(outcome.email).toMatchObject({ sent: 2, failed: 1 });
  });

  it('with Mails.so on, e-mails only the addresses found deliverable', async () => {
    const { service, sendMail } = make([], { 'ok@example.com': 'deliverable', 'bounced@example.com': 'risky', 'fake@example.com': 'undeliverable' });
    const outcome = await service.sendConfirmations(['p1', 'p2', 'p3'], ['email']);
    expect(sendMail.mock.calls.map((c: any) => c[0].to)).toEqual(['ok@example.com']);
    expect(outcome.email).toMatchObject({ sent: 1, failed: 2 });
  });

  it('refuses at registration an address that does not exist, so the runner corrects it', async () => {
    const { service } = make([], { 'fake@example.com': 'undeliverable' });
    await expect((service as any).assertMailboxes(['ok@example.com', 'Fake@example.com'])).rejects.toThrow('fake@example.com n’existe pas');
    await expect((service as any).assertMailboxes(['ok@example.com'])).resolves.toBeUndefined();
  });

  it('refuses at registration an address that bounced before', async () => {
    const { service } = make(['bounced@example.com']);
    await expect((service as any).assertMailboxes(['bounced@example.com'])).rejects.toThrow('bounced@example.com');
  });
});
