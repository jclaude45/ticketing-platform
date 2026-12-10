import * as crypto from 'crypto';

/**
 * Personal link to one ticket (zaya.live/b/<token>), sent by SMS from the ZAYA app: the
 * ticket's id (32 hex characters) and a 60-bit HMAC of its id and serial. A transferred
 * ticket gets a new serial, so the links sent before stop working.
 */
const TOKEN = /^([0-9a-f]{32})([a-z2-7]{12})$/;

/** 60-bit HMAC (12 base32 characters) of `message` for a kind of personal link */
export function linkMac(purpose: string, message: string): string {
  const secret = process.env.ACCREDITATION_HMAC_SECRET
    ?? (process.env.NODE_ENV === 'production' ? null : 'zaya-dev-ticket-link');
  if (!secret) throw new Error('ACCREDITATION_HMAC_SECRET manquant : lien personnel impossible');
  const key = crypto.createHmac('sha256', secret).update(purpose).digest();
  const bytes = crypto.createHmac('sha256', key).update(message).digest().subarray(0, 8);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5 && out.length < 12) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

function mac(ticketId: string, serialNumber: string): string {
  return linkMac('ticket-link', `${ticketId}:${serialNumber}`);
}

/** A uuid from the 32 hex characters of a link, or null */
export function uuidFromHex(h: string): string {
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function ticketLinkToken(ticketId: string, serialNumber: string): string {
  return `${ticketId.replace(/-/g, '')}${mac(ticketId, serialNumber)}`;
}

/** The ticket id a token names (still to be checked with its serial), or null */
export function ticketIdFromToken(token: string): string | null {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const h = m[1];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function ticketLinkValid(token: string, ticketId: string, serialNumber: string): boolean {
  const expected = ticketLinkToken(ticketId, serialNumber);
  return token.length === expected.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
