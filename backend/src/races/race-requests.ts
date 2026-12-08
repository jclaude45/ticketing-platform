import { BadRequestException } from '@nestjs/common';
import { CertificateStatus, ParticipantStatus, Prisma, RaceRequestStatus } from '@prisma/client';
import { Actor, addHistory } from './race-history';
import { freeRacePlaces } from './race-waitlist';

/**
 * Transfers and deferrals, applied inside the caller's transaction: at once when they cost
 * nothing, or by the payment flow once their fee is paid (completeRaceRequestPayment).
 */

type Tx = Prisma.TransactionClient;

/** A newcomer's record as stored on the transfer while its fee is paid */
export interface NewRunnerRecord {
  firstName: string;
  lastName: string;
  birthDate: string;
  sex: string;
  nationality: string;
  email: string;
  phone: string;
  emergencyName: string;
  emergencyPhone: string;
  tshirtSize: string | null;
  club: string | null;
  customValues: Record<string, string | boolean>;
}

/** The runner can still hand over or defer their place: confirmed, bib not collected */
export function assertTransferable(p: { status: ParticipantStatus; checkedInAt: Date | null }) {
  if (p.status !== ParticipantStatus.CONFIRMED) throw new BadRequestException('Cette inscription n\'est pas (ou plus) confirmée');
  if (p.checkedInAt) throw new BadRequestException('Le dossard a déjà été retiré');
}

/**
 * The bib changes hands: the old record is kept as TRANSFERRED without bib (its pickup QR stops
 * working), a new record holds the same number for the newcomer, who sends their own medical
 * certificate. Both histories tell the story.
 */
export async function applyTransfer(tx: Tx, transferId: string, actor: Actor) {
  const t = await tx.raceTransfer.findUniqueOrThrow({ where: { id: transferId }, include: { participant: true } });
  if (t.status !== RaceRequestStatus.PENDING || !t.newRunner) throw new BadRequestException('Ce transfert n\'est plus en cours');
  const old = t.participant;
  assertTransferable(old);
  const done = await tx.raceTransfer.updateMany({
    where: { id: t.id, status: RaceRequestStatus.PENDING },
    data: { status: RaceRequestStatus.DONE, completedAt: new Date() },
  });
  if (!done.count) throw new BadRequestException('Ce transfert n\'est plus en cours');

  const n = t.newRunner as unknown as NewRunnerRecord;
  await tx.participant.update({ where: { id: old.id }, data: { status: ParticipantStatus.TRANSFERRED, bibNumber: null } });
  const created = await tx.participant.create({
    data: {
      raceId: old.raceId,
      eventId: old.eventId,
      customerId: t.newCustomerId,
      paymentId: old.paymentId,
      orderRef: old.orderRef,
      firstName: n.firstName,
      lastName: n.lastName,
      birthDate: new Date(n.birthDate),
      sex: n.sex,
      nationality: n.nationality,
      email: n.email,
      phone: n.phone,
      emergencyName: n.emergencyName,
      emergencyPhone: n.emergencyPhone,
      tshirtSize: n.tshirtSize,
      club: n.club,
      customValues: n.customValues as Prisma.InputJsonValue,
      rulesAcceptedAt: new Date(),
      price: old.price,
      tierLabel: old.tierLabel,
      bibNumber: old.bibNumber,
      status: ParticipantStatus.CONFIRMED,
      confirmedAt: new Date(),
      certificateStatus: CertificateStatus.TO_PROVIDE,
      transferredFromId: old.id,
    },
  });
  await tx.raceTransfer.update({ where: { id: t.id }, data: { newParticipantId: created.id } });
  await addHistory(tx, old.id, 'transferred', {
    to: created.id, name: `${n.firstName} ${n.lastName}`, bibNumber: old.bibNumber, fee: Number(t.fee),
  }, actor);
  await addHistory(tx, created.id, 'transferred_from', {
    from: old.id,
    previous: { firstName: old.firstName, lastName: old.lastName, birthDate: old.birthDate, email: old.email, phone: old.phone },
    bibNumber: old.bibNumber,
  }, actor);
  return { oldId: old.id, newId: created.id };
}

/** The runner is deferred (to a later edition): no bib any more, the place goes to the waiting list or back on sale */
export async function applyDeferral(tx: Tx, deferralId: string, actor: Actor) {
  const d = await tx.raceDeferral.findUniqueOrThrow({ where: { id: deferralId }, include: { participant: true } });
  const p = d.participant;
  assertTransferable(p);
  const done = await tx.raceDeferral.updateMany({
    where: { id: d.id, status: RaceRequestStatus.PENDING },
    data: { status: RaceRequestStatus.DONE, completedAt: new Date() },
  });
  if (!done.count) throw new BadRequestException('Ce report n\'est plus en cours');
  await tx.participant.update({ where: { id: p.id }, data: { status: ParticipantStatus.DEFERRED, bibNumber: null } });
  await freeRacePlaces(tx, p.raceId, 1);
  await addHistory(tx, p.id, 'deferred', { reason: d.reason, bibNumber: p.bibNumber, fee: Number(d.fee) }, actor);
  return { participantId: p.id };
}

/**
 * A paid fee of a transfer or a deferral: applies it. Null when the payment is neither (the
 * payment flow then handles it as a ticket order).
 */
export async function completeRaceRequestPayment(tx: Tx, paymentId: string) {
  const transfer = await tx.raceTransfer.findUnique({ where: { paymentId }, select: { id: true } });
  if (transfer) return { kind: 'transfer' as const, ...(await applyTransfer(tx, transfer.id, { type: 'customer' })) };
  const deferral = await tx.raceDeferral.findUnique({ where: { paymentId }, select: { id: true } });
  if (deferral) return { kind: 'deferral' as const, ...(await applyDeferral(tx, deferral.id, { type: 'customer' })) };
  return null;
}
