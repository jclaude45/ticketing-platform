import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { RacesService } from './races.service';

const event = {
  id: 'ev', organizerId: 'org', type: 'RACE', currency: 'USD', status: 'PUBLISHED', feePayer: 'ORGANIZER', showAfterEnd: true,
  startDate: new Date('2027-03-14T05:00:00Z'), endDate: new Date('2027-03-14T16:00:00Z'),
};
const race = (over: any = {}) => ({
  id: 'r1', eventId: 'ev', name: 'Marathon', distanceKm: new Prisma.Decimal(42.195), surface: 'ROAD',
  startAt: new Date('2027-03-14T06:00:00Z'), capacity: 100, availableCount: 100, minAge: 18,
  bibStart: 1, bibEnd: 999, position: 0,
  priceTiers: [
    { id: 't1', label: 'Early bird', amount: new Prisma.Decimal(20), startsAt: new Date('2027-01-01T00:00:00Z'), endsAt: new Date('2027-02-01T00:00:00Z') },
    { id: 't2', label: 'Normal', amount: new Prisma.Decimal(30), startsAt: new Date('2027-02-01T00:00:00Z'), endsAt: new Date('2027-03-14T06:00:00Z') },
  ],
  ...over,
});

function setup(opts: { event?: any; races?: any[]; settings?: any } = {}) {
  const races = opts.races ?? [race()];
  const prisma: any = {
    event: { findUnique: jest.fn().mockResolvedValue(opts.event === undefined ? event : opts.event), update: jest.fn() },
    race: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { capacity: 650 } }),
      findMany: jest.fn().mockResolvedValue(races),
      findFirst: jest.fn().mockResolvedValue(races[0] ?? null),
      findUnique: jest.fn().mockResolvedValue(races[0] ?? null),
      findUniqueOrThrow: jest.fn().mockResolvedValue(races[0]),
      create: jest.fn(({ data }) => Promise.resolve({ id: 'new', ...data, priceTiers: data.priceTiers.create })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    racePriceTier: { deleteMany: jest.fn(), createMany: jest.fn() },
    raceSettings: {
      findUnique: jest.fn().mockResolvedValue(opts.settings ?? null),
      upsert: jest.fn(({ create }) => Promise.resolve(create)),
    },
    $transaction: jest.fn((arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
  };
  return { service: new RacesService(prisma, {} as any), prisma };
}

const newRace = {
  name: '10 km', distanceKm: 10, startAt: '2027-03-14T07:00:00Z', capacity: 300, bibStart: 1000, bibEnd: 1299,
  priceTiers: [{ label: 'Normal', amount: 0, startsAt: '2027-01-01T00:00:00Z', endsAt: '2027-03-14T07:00:00Z' }],
};

describe('RacesService (organizer)', () => {
  it('only sets races on a « Course » event, of the organizer', async () => {
    await expect(setup({ event: { ...event, type: 'CONCERT' } }).service.createRace('ev', 'org', Role.ORGANIZER, newRace as any))
      .rejects.toThrow(/« Course »/);
    await expect(setup().service.createRace('ev', 'other', Role.ORGANIZER, newRace as any)).rejects.toThrow(/Accès refusé/);
  });

  it('creates a race with all its places free', async () => {
    const { service, prisma } = setup();
    const res = await service.createRace('ev', 'org', Role.ORGANIZER, newRace as any);
    const data = prisma.race.create.mock.calls[0][0].data;
    // The event holds as many runners as its races
    expect(prisma.event.update).toHaveBeenCalledWith({ where: { id: 'ev' }, data: { totalCapacity: 650 } });
    expect(data).toMatchObject({ capacity: 300, availableCount: 300, bibStart: 1000, bibEnd: 1299 });
    expect(res.priceTiers[0]).toMatchObject({ label: 'Normal', amount: 0 });
  });

  it('refuses a race starting outside the event, or crossing another race\'s bibs', async () => {
    await expect(setup().service.createRace('ev', 'org', Role.ORGANIZER, { ...newRace, startAt: '2027-03-15T07:00:00Z' } as any))
      .rejects.toThrow(/pendant l'événement/);
    await expect(setup().service.createRace('ev', 'org', Role.ORGANIZER, { ...newRace, bibStart: 900, bibEnd: 1299 } as any))
      .rejects.toThrow(/Marathon/);
  });

  it('never lowers the quota below the places taken', async () => {
    const { service, prisma } = setup({ races: [race({ capacity: 100, availableCount: 40 })] });
    prisma.race.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateRace('ev', 'r1', 'org', Role.ORGANIZER, { capacity: 50 } as any)).rejects.toThrow(ConflictException);
    // Only the free places move, in the same update as the orders taking them
    expect(prisma.race.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'r1', availableCount: { gte: 50 } },
      data: { capacity: 50, availableCount: { increment: -50 } },
    });
  });

  it('deletes a race only while no place is taken', async () => {
    const { service, prisma } = setup({ races: [race({ availableCount: 99 })] });
    prisma.race.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.deleteRace('ev', 'r1', 'org', Role.ORGANIZER)).rejects.toThrow(/déjà inscrits/);
  });

  it('checks the organizer questions, DATE and FILE included, against the races', async () => {
    const { service } = setup();
    const saved = await service.saveSettings('ev', 'org', Role.ORGANIZER, {
      certificateRequired: true,
      tshirtSizes: ['S', 'M', 'L'],
      customFields: [
        { id: 'licen', type: 'FILE', label: 'Licence FFA', required: false, templateIds: ['r1'] },
        { id: 'pastm', type: 'DATE', label: 'Dernier marathon', required: false },
      ],
    } as any);
    expect(saved.customFields).toHaveLength(2);
    expect(saved.certificateRequired).toBe(true);
    await expect(service.saveSettings('ev', 'org', Role.ORGANIZER, {
      customFields: [{ id: 'licen', type: 'TEXT', label: 'A', required: false, templateIds: ['autre'] }],
    } as any)).rejects.toThrow(/épreuve inconnue/);
    await expect(service.saveSettings('ev', 'org', Role.ORGANIZER, { tshirtSizes: ['M', 'm'] } as any)).rejects.toThrow(BadRequestException);
  });
});

describe('RacesService (public)', () => {
  it('shows today\'s price, the next one and the places left', async () => {
    const { service } = setup({ races: [race({ availableCount: 12 })] });
    const res = await service.getPublic('ev', new Date('2027-01-15T00:00:00Z'));
    expect(res.races[0]).toMatchObject({
      placesLeft: 12, full: false, open: true,
      price: { label: 'Early bird', amount: 20, free: false }, nextPrice: { label: 'Normal', amount: 30 },
    });
    expect(res.conditions.transfer.allowed).toBe(false);
  });

  it('adds ZAYA\'s fee when the buyer pays it, never on a free race', async () => {
    const free = race({ priceTiers: [{ label: 'Gratuit', amount: new Prisma.Decimal(0), startsAt: new Date('2027-01-01T00:00:00Z'), endsAt: new Date('2027-03-14T06:00:00Z') }] });
    const { service } = setup({ event: { ...event, feePayer: 'BUYER' }, races: [race(), { ...free, id: 'r2' }] });
    const res = await service.getPublic('ev', new Date('2027-02-10T00:00:00Z'));
    expect(res.races[0].price).toMatchObject({ amount: 32.7 });
    expect(res.races[1].price).toMatchObject({ amount: 0, free: true });
    // One paid race: the refund rule is shown
    expect(res.conditions.refund).not.toBeNull();
  });

  it('shows no refund rule when every race is free (nobody pays)', async () => {
    const free = race({ priceTiers: [{ label: 'Gratuit', amount: new Prisma.Decimal(0), startsAt: new Date('2027-01-01T00:00:00Z'), endsAt: new Date('2027-03-14T06:00:00Z') }] });
    const { service } = setup({ races: [free, { ...free, id: 'r2' }] });
    const res = await service.getPublic('ev', new Date('2027-02-10T00:00:00Z'));
    expect(res.conditions.refund).toBeNull();
  });

  it('closes a full race, and hides drafts and other event types', async () => {
    const { service } = setup({ races: [race({ availableCount: 0 })] });
    expect((await service.getPublic('ev', new Date('2027-01-15T00:00:00Z'))).races[0]).toMatchObject({ full: true, open: false });
    await expect(setup({ event: { ...event, status: 'DRAFT' } }).service.getPublic('ev')).rejects.toThrow(NotFoundException);
    await expect(setup({ event: { ...event, type: 'CONCERT' } }).service.getPublic('ev')).rejects.toThrow(NotFoundException);
  });
});

describe('RacesService (race page)', () => {
  it('saves what is included, labels, FAQ, video and the bib pickup', async () => {
    const { service } = setup();
    const saved: any = await service.saveSettings('ev', 'org', Role.ORGANIZER, {
      included: ['medal', 'TIMING_CHIP', 'MEDAL'],
      labels: [' Parcours plat ', 'Course officielle'],
      faq: [{ q: 'Y a-t-il un vestiaire ?', a: 'Oui, au départ.' }],
      videoUrl: 'https://www.youtube.com/watch?v=abc',
      pickupPlace: 'Stade des Martyrs',
      pickupHours: 'Samedi 12 juin, 10 h – 18 h',
      pickupMapUrl: 'https://maps.google.com/?q=Stade+des+Martyrs',
    } as any);
    expect(saved.included).toEqual(['MEDAL', 'TIMING_CHIP']);
    expect(saved.labels).toEqual(['Parcours plat', 'Course officielle']);
    expect(saved.faq).toEqual([{ q: 'Y a-t-il un vestiaire ?', a: 'Oui, au départ.' }]);
    expect(saved.pickupPlace).toBe('Stade des Martyrs');
  });

  it('refuses an unknown item, a video from elsewhere, twice the same label and a half FAQ entry', async () => {
    const save = (dto: any) => setup().service.saveSettings('ev', 'org', Role.ORGANIZER, dto);
    await expect(save({ included: ['PIZZA'] })).rejects.toThrow(/inconnu/);
    await expect(save({ videoUrl: 'https://example.com/video.mp4' })).rejects.toThrow(/YouTube/);
    await expect(save({ videoUrl: 'http://youtube.com/watch?v=a' })).rejects.toThrow(/https/);
    await expect(save({ labels: ['Plat', 'plat'] })).rejects.toThrow(/une seule fois/);
    await expect(save({ faq: [{ q: 'Question ?', a: '' }] })).rejects.toThrow(/question et réponse/);
  });
});

describe('RacesService (related races)', () => {
  it('lists the organizer\'s other races, and similar ones by city or close distance', async () => {
    const { service, prisma } = setup();
    const tierNow = [{ label: 'N', amount: new Prisma.Decimal(10), startsAt: new Date('2027-01-01T00:00:00Z'), endsAt: new Date('2027-12-01T00:00:00Z') }];
    const other = (id: string, organizerId: string, city: string, km: number) => ({
      id, name: id, startDate: new Date('2027-07-01T06:00:00Z'), timeZone: 'Africa/Kinshasa', city, bannerUrl: null,
      currency: 'USD', feePayer: 'ORGANIZER', organizerId, races: [{ distanceKm: new Prisma.Decimal(km), startAt: new Date('2027-07-01T06:00:00Z'), priceTiers: tierNow }],
    });
    prisma.event.findUnique.mockResolvedValue({ organizerId: 'org', city: 'Kinshasa', races: [{ distanceKm: new Prisma.Decimal(42.195) }] });
    prisma.event.findMany = jest.fn().mockResolvedValue([
      other('mine', 'org', 'Lubumbashi', 10),
      other('same-city', 'x', ' kinshasa ', 5),
      other('close-distance', 'y', 'Goma', 38),
      other('unrelated', 'z', 'Goma', 10),
    ]);
    const res = await service.related('ev', new Date('2027-02-01T00:00:00Z'));
    expect(res.sameOrganizer.map((e) => e.id)).toEqual(['mine']);
    expect(res.similar.map((e) => e.id)).toEqual(['same-city', 'close-distance']);
    expect(res.similar[0]).toMatchObject({ distances: [5], minPrice: 10, currency: 'USD' });
  });
});
