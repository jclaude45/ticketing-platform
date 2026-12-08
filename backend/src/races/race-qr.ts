import * as crypto from 'crypto';

/**
 * QR code of a bib pickup: the runner's id and an HMAC proving ZAYA issued it. Its own key and
 * format (`v: 'bib'`): a pickup QR never passes for a ticket, nor a ticket for a pickup QR.
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 80-bit HMAC of the runner id in base32, or null without a secret (development only) */
export function bibQrTag(participantId: string): string | null {
  const secret = process.env.ACCREDITATION_HMAC_SECRET;
  if (!secret) return null;
  const key = crypto.createHmac('sha256', secret).update('race-bib-qr').digest();
  const mac = crypto.createHmac('sha256', key).update(`bib:${participantId}`).digest().subarray(0, 10);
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

export function bibQrContent(participantId: string): string {
  const t = bibQrTag(participantId);
  return JSON.stringify(t ? { r: participantId, v: 'bib', t } : { r: participantId, v: 'bib' });
}

/** The runner id of a pickup QR ZAYA issued, or null */
export function participantIdFromBibQr(content: string): string | null {
  let data: any;
  try {
    data = JSON.parse(content);
  } catch {
    return null;
  }
  if (!data || data.v !== 'bib' || typeof data.r !== 'string') return null;
  const expected = bibQrTag(data.r);
  if (!expected) return data.r; // development without a secret
  return typeof data.t === 'string' && data.t.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(data.t), Buffer.from(expected)) ? data.r : null;
}
