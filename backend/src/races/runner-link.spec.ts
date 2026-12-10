import { participantIdFromRunnerLink, runnerLinkToken } from './runner-link';
import { ticketLinkToken } from '../customer/ticket-link';

describe('runner personal link', () => {
  process.env.ACCREDITATION_HMAC_SECRET = 'test-secret';
  const id = '3f2b9c1e-0d4a-4b6c-8e7f-1a2b3c4d5e6f';

  it('names the registration, and only ours', () => {
    const token = runnerLinkToken(id);
    expect(token).toMatch(/^[0-9a-f]{32}[a-z2-7]{12}$/);
    expect(participantIdFromRunnerLink(token)).toBe(id);
    expect(participantIdFromRunnerLink(token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a'))).toBeNull();
    expect(participantIdFromRunnerLink('3f2b9c1e0d4a4b6c8e7f1a2b3c4d5e6faaaaaaaaaaaa')).toBeNull();
    expect(participantIdFromRunnerLink('nimportequoi')).toBeNull();
  });

  it('is not a ticket link: the two kinds never open each other', () => {
    expect(runnerLinkToken(id)).not.toBe(ticketLinkToken(id, ''));
    expect(participantIdFromRunnerLink(ticketLinkToken(id, 'SN-1'))).toBeNull();
  });
});
