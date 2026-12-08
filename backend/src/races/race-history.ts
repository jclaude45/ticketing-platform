import { Prisma } from '@prisma/client';

export type Actor = { type: 'customer' | 'organizer' | 'controller' | 'system'; id?: string | null };

/** One line of a runner's history (shown to the organizer on the runner's record) */
export function addHistory(
  tx: Prisma.TransactionClient,
  participantId: string,
  action: string,
  data: Record<string, unknown>,
  actor: Actor,
) {
  return tx.participantHistory.create({
    data: { participantId, action, data: data as Prisma.InputJsonValue, actorType: actor.type, actorId: actor.id ?? null },
  });
}
