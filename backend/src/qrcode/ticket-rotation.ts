import * as crypto from 'crypto';

/**
 * Rotating QR of the tickets of an « app only » event: the ZAYA app shows a code that changes
 * every 30 seconds, so a screenshot or a forwarded picture stops working at the door.
 *
 *   event key   = HMAC(secret, "rot-event:" + eventId)         given to the event's controllers
 *   ticket key  = HMAC(event key, "tkt:" + id + ":" + serial)  given to the ticket's holder
 *   code        = 8 base32 characters of HMAC(ticket key, 30-second step)
 *
 * The serial is in the ticket key: a transferred ticket gets a new serial, so the former
 * holder's key no longer makes valid codes. ZCONTRÔLE checks codes offline with the event key.
 */
export const ROTATION_STEP_SECONDS = 30;

/** Steps accepted around the scan time: 1 minute behind (scan and network delays), 30 s ahead (clocks) */
const STEPS_BEHIND = 2;
const STEPS_AHEAD = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function secret(): Buffer {
  const s = process.env.ACCREDITATION_HMAC_SECRET;
  if (s) return crypto.createHmac('sha256', s).update('ticket-rotation').digest();
  // A known key would let anyone make codes: development only
  if (process.env.NODE_ENV === 'production') throw new Error('ACCREDITATION_HMAC_SECRET manquant : QR tournant impossible');
  return crypto.createHash('sha256').update('zaya-dev-ticket-rotation').digest();
}

export function eventRotationKey(eventId: string): Buffer {
  return crypto.createHmac('sha256', secret()).update(`rot-event:${eventId}`).digest();
}

export function ticketRotationKey(eventId: string, ticketId: string, serialNumber: string): Buffer {
  return crypto.createHmac('sha256', eventRotationKey(eventId)).update(`tkt:${ticketId}:${serialNumber}`).digest();
}

export function rotationStep(at: Date | number = Date.now()): number {
  return Math.floor(new Date(at).getTime() / 1000 / ROTATION_STEP_SECONDS);
}

export function rotationCode(ticketKey: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha256', ticketKey).update(counter).digest().subarray(0, 5);
  let bits = 0, value = 0, out = '';
  for (const byte of mac) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/** Whether `code` was this ticket's code around `at` (the scan time) */
export function rotationCodeValid(eventId: string, ticketId: string, serialNumber: string, code: unknown, at: Date = new Date()): boolean {
  if (typeof code !== 'string' || !/^[A-Z2-7]{8}$/.test(code)) return false;
  const key = ticketRotationKey(eventId, ticketId, serialNumber);
  const now = rotationStep(at);
  const given = Buffer.from(code);
  for (let step = now - STEPS_BEHIND; step <= now + STEPS_AHEAD; step++) {
    if (crypto.timingSafeEqual(Buffer.from(rotationCode(key, step)), given)) return true;
  }
  return false;
}

/** Tickets bought for an « app only » event enter with the rotating code; invitations keep a fixed QR */
export function rotationRequired(event: { appOnlyTickets: boolean }, ticket: { source: string }): boolean {
  return event.appOnlyTickets && ticket.source === 'ONLINE';
}
