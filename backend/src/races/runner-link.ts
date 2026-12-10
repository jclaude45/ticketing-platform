import * as crypto from 'crypto';
import { linkMac, uuidFromHex } from '../customer/ticket-link';

/**
 * A runner's personal link (zaya.live/r/<token>), sent in the race messages (SMS, e-mail): the
 * bib, its pickup QR, what the registration includes and the pickup, without signing in (no
 * SMS code to pay for). The registration id (32 hex characters) and a 60-bit HMAC of it.
 * A transfer or a deferral makes a new registration: the links of the old one stop working.
 */
const TOKEN = /^([0-9a-f]{32})([a-z2-7]{12})$/;

export function runnerLinkToken(participantId: string): string {
  return `${participantId.replace(/-/g, '')}${linkMac('runner-link', participantId)}`;
}

/** The registration a token names, or null when it is not one of ours */
export function participantIdFromRunnerLink(token: string): string | null {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const id = uuidFromHex(m[1]);
  const expected = runnerLinkToken(id);
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected)) ? id : null;
}
