import { SecurityMiddleware } from './security.middleware';

describe('SecurityMiddleware', () => {
  const run = (url: string) => {
    const res: any = { setHeader: jest.fn(), removeHeader: jest.fn(), status: jest.fn(() => res), json: jest.fn() };
    const next = jest.fn();
    new SecurityMiddleware().use({ url, headers: {}, ip: '1.2.3.4', method: 'GET' } as any, res, next);
    return next.mock.calls.length ? 'passed' : 'blocked';
  };

  it('blocks event attributes, scripts and path traversal', () => {
    expect(run('/api/v1/public/events?q=<img src=x onerror=alert(1)>')).toBe('blocked');
    expect(run('/api/v1/x?onload=1')).toBe('blocked');
    expect(run('/api/v1/x?a=<script>')).toBe('blocked');
    expect(run('/api/v1/../../etc/passwd')).toBe('blocked');
  });

  it('lets ordinary query words ending in « on…= » through', () => {
    expect(run('/api/v1/public/races?month=2027-05')).toBe('passed');
    expect(run('/api/v1/x?location=Kinshasa&duration=3&mention=1')).toBe('passed');
  });
});
