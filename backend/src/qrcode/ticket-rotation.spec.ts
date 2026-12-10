import { eventRotationKey, rotationCode, rotationCodeValid, rotationStep, ticketRotationKey } from './ticket-rotation';

describe('ticket rotation codes', () => {
  process.env.ACCREDITATION_HMAC_SECRET = 'test-secret';

  it('makes 8-character codes that change every 30 seconds', () => {
    const key = ticketRotationKey('e1', 't1', 'SN-1');
    const at = new Date('2027-03-20T18:00:00Z');
    const code = rotationCode(key, rotationStep(at));
    expect(code).toMatch(/^[A-Z2-7]{8}$/);
    expect(rotationCode(key, rotationStep(new Date(at.getTime() + 29_000)))).toBe(code);
    expect(rotationCode(key, rotationStep(new Date(at.getTime() + 30_000)))).not.toBe(code);
  });

  it('accepts a minute behind and 30 seconds ahead, no more', () => {
    const key = ticketRotationKey('e1', 't1', 'SN-1');
    const at = new Date('2027-03-20T18:00:10Z');
    const shown = (ms: number) => rotationCode(key, rotationStep(new Date(at.getTime() + ms)));
    for (const ms of [0, -30_000, -60_000, 30_000]) expect(rotationCodeValid('e1', 't1', 'SN-1', shown(ms), at)).toBe(true);
    for (const ms of [-90_000, 60_000]) expect(rotationCodeValid('e1', 't1', 'SN-1', shown(ms), at)).toBe(false);
    expect(rotationCodeValid('e1', 't1', 'SN-1', undefined, at)).toBe(false);
    expect(rotationCodeValid('e1', 't1', 'SN-1', 'abc', at)).toBe(false);
  });

  it('gives each event, ticket and serial its own key', () => {
    const k = (e: string, t: string, s: string) => ticketRotationKey(e, t, s).toString('hex');
    expect(new Set([k('e1', 't1', 'A'), k('e2', 't1', 'A'), k('e1', 't2', 'A'), k('e1', 't1', 'B')]).size).toBe(4);
    expect(eventRotationKey('e1').equals(eventRotationKey('e2'))).toBe(false);
  });

  it('is the same derivation the phones use: HMAC(event key, "tkt:id:serial")', () => {
    const crypto = require('crypto');
    const fromEvent = crypto.createHmac('sha256', eventRotationKey('e1')).update('tkt:t1:SN-1').digest();
    expect(fromEvent.equals(ticketRotationKey('e1', 't1', 'SN-1'))).toBe(true);
  });
});
