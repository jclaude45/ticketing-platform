/**
 * Places against a real PostgreSQL: an import written then rolled back, the team's hide,
 * correction and category change, and a hidden event gone from the public lists.
 * Local database only:  npm run test:db
 */
import { PrismaClient } from '@prisma/client';
import { applyPlan, planImport, rollbackPlan, SourceRecord } from './places.import';
import { PlacesService } from './places.service';

const prisma = new PrismaClient();
const service = new PlacesService(prisma as any);
const AREA = { south: -4.75, west: 15.05, north: -4.2, east: 16.0 };
const TAG = `dbtest-${Date.now()}`;
let userId: string;

const rec = (i: number, o: Partial<SourceRecord> = {}): SourceRecord => ({
  source: 'overture', sourceId: `${TAG}-${i}`, name: `Lounge Test ${TAG} ${i}`, sourceCategory: 'night_club',
  latitude: -4.31 - i * 0.01, longitude: 15.30, confidence: 0.9, updatedAt: '2026-12-01T00:00:00Z', license: 'CDLA-Permissive-2.0', raw: { i },
  ...o,
});
const mine = () => prisma.place.findMany({ where: { sources: { some: { sourceId: { startsWith: TAG } } } }, orderBy: { name: 'asc' } });

beforeAll(async () => {
  const u = await prisma.user.create({
    data: { email: `${TAG}@example.test`, password: 'x', firstName: 'Mod', lastName: 'Test', role: 'SUPER_ADMIN' },
  });
  userId = u.id;
  process.env.PLACES_ENABLED = 'true';
});

afterAll(async () => {
  await prisma.place.deleteMany({ where: { sources: { some: { sourceId: { startsWith: TAG } } } } });
  await prisma.categoryMapping.deleteMany({ where: { sourceCategory: `${TAG}-cat` } });
  await prisma.event.deleteMany({ where: { organizerId: userId } });
  await prisma.auditLog.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
  await prisma.$disconnect();
});

it('writes an import, then rolls it back to the places visible before', async () => {
  const first = planImport([rec(1), rec(2)], [], new Map(), AREA);
  await applyPlan(prisma, 'run-1', first.plan);
  expect((await mine()).map((p) => p.status)).toEqual(['ACTIVE', 'ACTIVE']);

  const existing = await prisma.place.findMany({
    where: { id: { in: first.plan.creates.map((c) => c.id) } },
    include: { sources: { select: { source: true, sourceId: true, missedImports: true } } },
  });
  const second = planImport([rec(1, { address: 'Av. du Test 1' }), rec(3)], existing as any, new Map(), AREA);
  await applyPlan(prisma, 'run-2', second.plan);
  let places = await mine();
  expect(places).toHaveLength(3);
  expect(places.find((p) => p.name.endsWith(' 1'))!.address).toBe('Av. du Test 1');

  await rollbackPlan(prisma, second.plan);
  places = await mine();
  expect(places.find((p) => p.name.endsWith(' 1'))!.address).toBeNull();
  expect(places.find((p) => p.name.endsWith(' 3'))!.status).toBe('HIDDEN');
  expect(places.filter((p) => p.status === 'ACTIVE')).toHaveLength(2);
});

it('hides a place from the app at once, with its reason in the audit log, and shows it again', async () => {
  const p = (await mine()).find((x) => x.status === 'ACTIVE')!;
  const near = { lat: p.latitude, lon: p.longitude };
  const before = await service.list({ ...near, radius: 200 });
  expect(before.data.map((x) => x.id)).toContain(p.id);

  await expect(service.hide(p.id, ' ', { id: userId })).rejects.toThrow('motif');
  await service.hide(p.id, 'Doublon', { id: userId });
  expect((await service.list({ ...near, radius: 200 })).data.map((x) => x.id)).not.toContain(p.id);
  await expect(service.get(p.id)).rejects.toThrow();
  expect(await service.searchPlaces(p.name)).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: p.id })]));
  const log = await prisma.auditLog.findFirst({ where: { userId, action: 'place.hide', entityId: p.id } });
  expect(log?.newValues).toMatchObject({ reason: 'Doublon' });

  await service.show(p.id, { id: userId });
  expect((await service.get(p.id)).id).toBe(p.id);
});

it('locks a corrected field against the next import', async () => {
  const p = (await mine()).find((x) => x.name.endsWith(' 1'))!;
  await service.update(p.id, { phone: '0812345678', category: 'bar' }, { id: userId });
  const fresh = await prisma.place.findUniqueOrThrow({ where: { id: p.id }, include: { sources: true } });
  expect(fresh.phone).toBe('+243812345678');
  expect(fresh.lockedFields).toEqual(expect.arrayContaining(['phone', 'category']));
  const next = planImport([rec(1, { phone: '0899999999' })], [fresh as any], new Map(), AREA);
  expect(next.plan.updates.flatMap((u) => Object.keys(u.after))).not.toContain('phone');
  expect(next.plan.updates.flatMap((u) => Object.keys(u.after))).not.toContain('category');
});

it('applies a category change to the existing places at once', async () => {
  const r = planImport([rec(9, { sourceCategory: `${TAG}-cat` })], [], new Map([[`overture|${TAG}-cat`, 'culture']]), AREA);
  await applyPlan(prisma, 'run-3', r.plan);
  const id = r.plan.creates[0].id;
  expect((await prisma.place.findUniqueOrThrow({ where: { id } })).category).toBe('culture');
  await service.setCategory({ source: 'overture', sourceCategory: `${TAG}-cat`, zayaCategory: 'hall' }, { id: userId });
  expect((await prisma.place.findUniqueOrThrow({ where: { id } })).category).toBe('hall');
  await service.setCategory({ source: 'overture', sourceCategory: `${TAG}-cat`, zayaCategory: null }, { id: userId });
  expect((await prisma.place.findUniqueOrThrow({ where: { id } })).status).toBe('HIDDEN');
});

it('takes a hidden event off the public lists and page', async () => {
  const { PublicService } = await import('../public/public.service');
  const { AdminService } = await import('../admin/admin.service');
  const pub = new PublicService(prisma as any, undefined as any, { get: () => undefined } as any, undefined as any);
  const admin = new AdminService(prisma as any);
  const event = await prisma.event.create({
    data: {
      name: `Concert ${TAG}`, venue: 'Salle Test', city: 'Kinshasa', country: 'CD', organizerId: userId, status: 'PUBLISHED',
      startDate: new Date(Date.now() + 86400000), endDate: new Date(Date.now() + 2 * 86400000), totalCapacity: 100,
    },
  });
  const listed = async () => (await pub.listEvents(1, 50, TAG)).data.map((e: any) => e.id);
  expect(await listed()).toContain(event.id);
  await admin.hideEvent(event.id, 'Contenu trompeur', userId);
  expect(await listed()).not.toContain(event.id);
  await expect(pub.getEvent(event.id)).rejects.toThrow();
  expect((await admin.getEvents(TAG, true)).data.map((e) => e.id)).toEqual([event.id]);
  await admin.showEvent(event.id, userId);
  expect(await listed()).toContain(event.id);
});
