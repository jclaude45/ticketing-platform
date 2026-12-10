/** Background jobs of race orders (BullMQ) */
export const RACE_QUEUE = 'races';

/**
 * Injection token of the queue (getQueueToken(RACE_QUEUE), written out): @nestjs/bullmq is an
 * ES module Jest cannot load, and the payment service, tested with Jest, injects this queue
 */
export const RACE_QUEUE_TOKEN = 'BullQueue_races';

export const RaceJob = {
  /** An order not paid 15 minutes after its creation gives its places back */
  EXPIRE_HOLD: 'expire-hold',
  /** Bib and pickup QR sent to each confirmed runner */
  CONFIRMATION: 'confirmation',
  /** A transfer or deferral applied once its fee is paid: the runners are told */
  REQUEST_DONE: 'request-done',
} as const;

export const HOLD_MINUTES = 15;

export interface ExpireHoldJob {
  paymentId: string;
}

export interface ConfirmationJob {
  participantIds: string[];
  /** Only these ways (a resend from the runners list); all of them otherwise */
  channels?: ('sms' | 'email' | 'whatsapp')[];
}

export interface RequestDoneJob {
  kind: 'transfer' | 'deferral';
  /** Transfer: the old and new records */
  oldId?: string;
  newId?: string;
  /** Deferral */
  participantId?: string;
}
