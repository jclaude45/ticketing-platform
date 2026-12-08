import { BadRequestException } from '@nestjs/common';
import { Prisma, WaitlistStatus } from '@prisma/client';
import * as crypto from 'crypto';

/**
 * Waiting list of a full race, inside the caller's transaction. A freed place first goes to the
 * oldest waiting account, held for it 48 hours (Race.waitlistHeld); without anyone waiting it
 * goes back on sale. The invitation itself is sent by the waiting-list sweep (notifiedAt).
 */

type Tx = Prisma.TransactionClient;

export const INVITE_HOURS = 48;

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** A link secret: 32 random bytes, only its hash is stored */
export const newToken = () => crypto.randomBytes(32).toString('base64url');

/**
 * Places freed on a race (failed payment, deferral, refund, cancellation): held for the first
 * waiting accounts, the rest back on sale. Locks the race row, so two places freed at the same
 * moment never invite the same account twice. Returns how many went to the waiting list.
 */
export async function freeRacePlaces(tx: Tx, raceId: string, count: number): Promise<number> {
  if (count <= 0) return 0;
  await tx.$queryRaw`SELECT "id" FROM "Race" WHERE "id" = ${raceId} FOR UPDATE`;
  const waiting = await tx.raceWaitlistEntry.findMany({
    where: { raceId, status: WaitlistStatus.WAITING },
    orderBy: { createdAt: 'asc' },
    take: count,
    select: { id: true },
  });
  const now = new Date();
  for (const entry of waiting) {
    await tx.raceWaitlistEntry.update({
      where: { id: entry.id },
      // The link's secret is drawn when the invitation is sent (only its hash is stored)
      data: { status: WaitlistStatus.INVITED, invitedAt: now, inviteExpiresAt: new Date(now.getTime() + INVITE_HOURS * 3600_000), notifiedAt: null, inviteTokenHash: null },
    });
  }
  await tx.race.update({
    where: { id: raceId },
    data: { waitlistHeld: { increment: waiting.length }, availableCount: { increment: count - waiting.length } },
  });
  return waiting.length;
}

/**
 * An invitation not used within 48 hours: the entry expires and its held place goes to the
 * next waiting account (or back on sale). Returns whether the entry was still invited.
 */
export async function expireInvitation(tx: Tx, entryId: string): Promise<boolean> {
  const expired = await tx.raceWaitlistEntry.updateMany({
    where: { id: entryId, status: WaitlistStatus.INVITED },
    data: { status: WaitlistStatus.EXPIRED },
  });
  if (!expired.count) return false;
  const entry = await tx.raceWaitlistEntry.findUniqueOrThrow({ where: { id: entryId }, select: { raceId: true } });
  await tx.race.update({ where: { id: entry.raceId }, data: { waitlistHeld: { decrement: 1 } } });
  await freeRacePlaces(tx, entry.raceId, 1);
  return true;
}

/**
 * A registration made with an invitation link takes the place held for it: the entry must be
 * this account's, invited, not expired, on this race. Returns the entry id.
 */
export async function takeWaitlistPlace(tx: Tx, token: string, customerId: string, raceId: string): Promise<string> {
  const entry = await tx.raceWaitlistEntry.findUnique({ where: { inviteTokenHash: hashToken(token) } });
  if (!entry || entry.customerId !== customerId || entry.raceId !== raceId) {
    throw new BadRequestException('Ce lien de liste d\'attente n\'est pas valable pour cette inscription');
  }
  const used = await tx.raceWaitlistEntry.updateMany({
    where: { id: entry.id, status: WaitlistStatus.INVITED, inviteExpiresAt: { gt: new Date() } },
    data: { status: WaitlistStatus.REGISTERED },
  });
  if (!used.count) throw new BadRequestException('Cette invitation a expiré ou a déjà servi');
  await tx.race.update({ where: { id: raceId }, data: { waitlistHeld: { decrement: 1 } } });
  return entry.id;
}
