import { BadRequestException } from '@nestjs/common';
import { ParticipantStatus, Prisma } from '@prisma/client';
import { freeRacePlaces } from './race-waitlist';
import { addHistory } from './race-history';

/**
 * Places and bibs of race orders, inside the caller's transaction. Used by the registration
 * (free orders) and by the payment flow (paid orders), which knows nothing else of races.
 */

type Tx = Prisma.TransactionClient;

/**
 * Takes the places of an order: all of them or none. Each race is decremented only while
 * enough places are left, in one statement, so two orders on the last place never both pass.
 */
export async function takeRacePlaces(tx: Tx, perRace: Map<string, { name: string; count: number }>) {
  for (const [raceId, { name, count }] of perRace) {
    const taken = await tx.race.updateMany({
      where: { id: raceId, availableCount: { gte: count } },
      data: { availableCount: { decrement: count } },
    });
    if (!taken.count) {
      const left = (await tx.race.findUnique({ where: { id: raceId }, select: { availableCount: true } }))?.availableCount ?? 0;
      throw new BadRequestException(
        left > 0
          ? `Il ne reste que ${left} place${left > 1 ? 's' : ''} sur « ${name} » : elles viennent d'être prises en partie`
          : `« ${name} » est complète : les dernières places viennent d'être prises`,
      );
    }
  }
}

/**
 * An order not paid in time (or refused): its runners are cancelled and their places go to
 * the waiting list, or back on sale. Returns how many runners it concerned (0 for tickets).
 */
export async function releaseRacePlaces(tx: Tx, paymentId: string): Promise<number> {
  const waiting = await tx.participant.findMany({
    where: { paymentId, status: ParticipantStatus.PENDING_PAYMENT },
    select: { id: true, raceId: true },
  });
  if (!waiting.length) return 0;
  const cancelled = await tx.participant.updateMany({
    where: { id: { in: waiting.map((p) => p.id) }, status: ParticipantStatus.PENDING_PAYMENT },
    data: { status: ParticipantStatus.CANCELLED },
  });
  // Only the runners this call cancelled give back a place
  if (cancelled.count !== waiting.length) throw new Error('Runners of the order changed while releasing it');
  for (const [raceId, count] of countBy(waiting.map((p) => p.raceId))) await freeRacePlaces(tx, raceId, count);
  return waiting.length;
}

/** Whether a payment is a race order (its runners, whatever their status) */
export async function isRaceOrder(tx: Tx, paymentId: string) {
  return (await tx.participant.count({ where: { paymentId } })) > 0;
}

/**
 * Confirms the runners of a paid order and gives them their bibs. `placesHeld`: the order
 * still holds its places; otherwise it was released (paid after the 15 minutes) and takes
 * them again, if some are left — else it throws and the payment flow alerts the organizer.
 */
export async function confirmRaceOrder(tx: Tx, paymentId: string, placesHeld: boolean) {
  const runners = await tx.participant.findMany({
    where: {
      paymentId,
      status: placesHeld ? ParticipantStatus.PENDING_PAYMENT : { in: [ParticipantStatus.PENDING_PAYMENT, ParticipantStatus.CANCELLED] },
      bibNumber: null,
    },
    select: { id: true, raceId: true, status: true, race: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const released = runners.filter((r) => r.status === ParticipantStatus.CANCELLED);
  if (released.length) {
    const perRace = new Map<string, { name: string; count: number }>();
    for (const r of released) perRace.set(r.raceId, { name: r.race.name, count: (perRace.get(r.raceId)?.count ?? 0) + 1 });
    await takeRacePlaces(tx, perRace);
  }
  await confirmRunners(tx, runners.map((r) => ({ id: r.id, raceId: r.raceId })));
  return runners.map((r) => r.id);
}

/** Confirms runners whose places are held, each with the lowest free bib of their race */
export async function confirmRunners(tx: Tx, runners: { id: string; raceId: string }[]) {
  const now = new Date();
  for (const [raceId, ids] of groupBy(runners, (r) => r.raceId)) {
    const bibs = await freeBibs(tx, raceId, ids.length);
    for (let i = 0; i < ids.length; i++) {
      await tx.participant.update({
        where: { id: ids[i].id },
        data: { bibNumber: bibs[i], status: ParticipantStatus.CONFIRMED, confirmedAt: now },
      });
      await addHistory(tx, ids[i].id, 'confirmed', { bibNumber: bibs[i] }, { type: 'system' });
    }
  }
}

/**
 * The `count` lowest bibs of the race's range nobody holds. The race row is locked until the
 * transaction ends: two orders confirmed at the same moment never get the same number.
 */
export async function freeBibs(tx: Tx, raceId: string, count: number): Promise<number[]> {
  const [race] = await tx.$queryRaw<{ bibStart: number; bibEnd: number; name: string }[]>`
    SELECT "bibStart", "bibEnd", "name" FROM "Race" WHERE "id" = ${raceId} FOR UPDATE`;
  if (!race) throw new Error(`Race ${raceId} not found`);
  const used = new Set(
    (await tx.participant.findMany({ where: { raceId, bibNumber: { not: null } }, select: { bibNumber: true } }))
      .map((p) => p.bibNumber as number),
  );
  const bibs: number[] = [];
  for (let n = race.bibStart; n <= race.bibEnd && bibs.length < count; n++) {
    if (!used.has(n)) bibs.push(n);
  }
  if (bibs.length < count) throw new Error(`No bib left in ${race.bibStart}–${race.bibEnd} for « ${race.name} »`);
  return bibs;
}

function countBy(keys: string[]) {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

function groupBy<T>(items: T[], key: (t: T) => string) {
  const m = new Map<string, T[]>();
  for (const t of items) m.set(key(t), [...(m.get(key(t)) ?? []), t]);
  return m;
}
