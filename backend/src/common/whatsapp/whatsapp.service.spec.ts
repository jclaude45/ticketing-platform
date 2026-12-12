import { WhatsappService } from './whatsapp.service';

describe('WhatsappService', () => {
  const contacts = new Map<string, { optedInAt: Date | null; optedOutAt: Date | null }>();
  const pending: any[] = [];
  const messages = new Map<string, any>();
  const prisma: any = {
    whatsappPending: {
      create: jest.fn(async ({ data }) => { pending.push({ id: `p${pending.length}`, createdAt: new Date(), ...data }); }),
      findMany: jest.fn(async () => [...pending]),
      findFirst: jest.fn(async ({ where }) => pending.find((p) => p.template === where.template && where.OR.some((o: any) =>
        o.participantId ? p.participantId === o.participantId : p.phone === o.phone && JSON.stringify(p.params) === JSON.stringify(o.params.equals))) ?? null),
      delete: jest.fn(async ({ where }) => { pending.splice(pending.findIndex((p) => p.id === where.id), 1); }),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    participant: { findMany: jest.fn(async () => []), update: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })) },
    whatsappMessage: {
      create: jest.fn(async ({ data }) => { messages.set(data.id, { status: 'sent', errorCode: null, button: null, participantId: null, updatedAt: new Date(), ...data }); }),
      findUnique: jest.fn(async ({ where }) => messages.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }) => { messages.set(where.id, { ...messages.get(where.id), ...data, updatedAt: new Date() }); }),
      findFirst: jest.fn(async ({ where }) => [...messages.values()].find((m) => m.errorCode === where.errorCode && m.updatedAt > where.updatedAt.gt) ?? null),
    },
    whatsappContact: {
      findUnique: jest.fn(async ({ where }) => contacts.get(where.phone) ?? null),
      upsert: jest.fn(async ({ where, create, update }) => {
        const c = contacts.get(where.phone);
        contacts.set(where.phone, c ? { ...c, ...update } : { optedInAt: null, optedOutAt: null, ...create });
      }),
    },
  };
  const settings: Record<string, string> = { 'kapso.apiKey': 'key', 'kapso.phoneNumberId': '1109', 'kapso.baseUrl': 'https://api.kapso.ai/meta/whatsapp/v24.0' };
  const config: any = { get: (k: string) => settings[k] };
  const service = new WhatsappService(config, prisma);
  const fetchMock = jest.fn();

  beforeEach(() => {
    contacts.clear();
    pending.length = 0;
    messages.clear();
    fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) });
    global.fetch = fetchMock as any;
  });

  it('sends nothing to a number that did not opt in, or opted out since', async () => {
    expect(await service.sendBib('0812345678', { name: 'Grâce', event: 'Marathon', race: '10 km', bib: 8004, start: 'dimanche' })).toBe(false);
    await service.optIn('0812345678', 'race');
    await service.optOut('+243 812 345 678');
    expect(await service.sendBib('0812345678', { name: 'Grâce', event: 'Marathon', race: '10 km', bib: 8004, start: 'dimanche' })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the ticket template with its link, to the stored number', async () => {
    await service.optIn('+243 812 345 678', 'site');
    const ok = await service.sendTicket('0812345678', { name: 'Grâce', event: 'Kinshasa\nLive   Festival', when: 'samedi 20 mars à 18:00', category: 'VIP', linkToken: 'tok123' });
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.kapso.ai/meta/whatsapp/v24.0/1109/messages');
    expect(init.headers['X-API-Key']).toBe('key');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ to: '243812345678', type: 'template', template: { name: 'zaya_billet_v1', language: { code: 'fr' } } });
    expect(body.template.components[0].parameters.map((p: any) => p.text)).toEqual(['Grâce', 'Kinshasa Live Festival', 'samedi 20 mars à 18:00', 'VIP']);
    expect(body.template.components[1]).toEqual({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok123' }] });
  });

  it('an « app only » ticket gets the app template, without link', async () => {
    await service.optIn('0812345678', 'app');
    await service.sendTicket('0812345678', { name: 'Grâce', event: 'Fête', when: 'samedi', category: 'VIP', linkToken: 'tok', appOnly: true });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.template.name).toBe('zaya_billet_app_v2');
    expect(body.template.components).toHaveLength(1);
  });

  it('a refusal or a network error never throws', async () => {
    await service.optIn('0812345678', 'site');
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: { message: 'Template not approved' } }) });
    expect(await service.sendBib('0812345678', { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' })).toBe(false);
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    expect(await service.sendBib('0812345678', { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' })).toBe(false);
  });

  it('is off without the Kapso keys', async () => {
    const off = new WhatsappService({ get: () => '' } as any, prisma);
    await off.optIn('0812345678', 'site');
    expect(off.enabled).toBe(false);
    expect(await off.sendBib('0812345678', { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('templates not approved yet', () => {
    const withWaba: any = { get: (k: string) => ({ ...settings, 'kapso.businessAccountId': '1500' } as Record<string, string>)[k] };
    const templates = (status: string) => ({ ok: true, json: async () => ({ data: [{ name: 'zaya_dossard_v1', status, language: 'fr' }] }) });

    it('holds the message while Meta reviews the template, then sends it once approved', async () => {
      const wa = new WhatsappService(withWaba, prisma);
      await wa.optIn('0812345678', 'race');
      fetchMock.mockReset().mockResolvedValueOnce(templates('PENDING'));
      expect(await wa.sendBib('0812345678', { name: 'Grâce', event: 'Marathon', race: '10 km', bib: 8004, start: 'dimanche' })).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1); // only the templates' status, no send
      expect(pending).toEqual([expect.objectContaining({ phone: '243812345678', template: 'zaya_dossard_v1', params: ['Grâce', 'Marathon', '10 km', '8004', 'dimanche'] })]);

      fetchMock.mockResolvedValueOnce(templates('APPROVED'))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [{ id: 'wamid.2' }] }) });
      await wa.sendHeld();
      const body = JSON.parse(fetchMock.mock.calls[2][1].body);
      expect(body.template.name).toBe('zaya_dossard_v1');
      expect(pending).toHaveLength(0);
    });

    it('holds it too when Meta answers « not approved » (132001), and keeps it until approved', async () => {
      const wa = new WhatsappService(withWaba, prisma);
      await wa.optIn('0812345678', 'race');
      fetchMock.mockReset()
        .mockResolvedValueOnce({ ok: false, json: async () => ({}) }) // statuses unknown: the send is tried
        .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: { code: 132001, message: 'Template name does not exist in the translation' } }) });
      expect(await wa.sendBib('0812345678', { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' })).toBe(false);
      expect(pending).toHaveLength(1);
      fetchMock.mockResolvedValueOnce(templates('PENDING'));
      await wa.sendHeld();
      expect(pending).toHaveLength(1);
    });

    it('keeps the held messages when the Kapso balance does not cover Meta\'s fee (402), and stops the round', async () => {
      const wa = new WhatsappService(withWaba, prisma);
      await wa.optIn('0812345678', 'race');
      await wa.optIn('0899999999', 'race');
      fetchMock.mockReset().mockResolvedValueOnce(templates('PENDING'));
      await wa.sendBib('0812345678', { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' });
      await wa.sendBib('0899999999', { name: 'H', event: 'E', race: 'R', bib: 2, start: 'S' });
      expect(pending).toHaveLength(2);
      fetchMock.mockResolvedValueOnce(templates('APPROVED'))
        .mockResolvedValueOnce({ ok: false, status: 402, json: async () => ({ error: 'Your Kapso balance doesn\'t cover Meta\'s fee' }) });
      await wa.sendHeld();
      expect(pending).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(3); // the second one waits for the next round
      fetchMock.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid.3' }] }) });
      fetchMock.mockResolvedValueOnce(templates('APPROVED'));
      await wa.sendHeld();
      expect(pending).toHaveLength(0);
    });

    it('holds a runner\'s bib once, even when « Renvoyer la confirmation » is clicked while it waits', async () => {
      const wa = new WhatsappService(withWaba, prisma);
      await wa.optIn('0812345678', 'race');
      fetchMock.mockReset().mockResolvedValueOnce(templates('PENDING'));
      const bib = { name: 'G', event: 'E', race: 'R', bib: 1, start: 'S' };
      await wa.sendBib('0812345678', bib, 'runner-1');
      await wa.sendBib('0812345678', bib, 'runner-1');
      await wa.sendBib('0812345678', bib);
      expect(pending).toHaveLength(1);
    });

    it('sends copies held before the fix only once', async () => {
      const wa = new WhatsappService(withWaba, prisma);
      await wa.optIn('0812345678', 'race');
      const row = { phone: '243812345678', template: 'zaya_dossard_v1', params: ['G', 'E', 'R', '1', 'S'], createdAt: new Date() };
      pending.push({ id: 'a', ...row, participantId: null }, { id: 'b', ...row, participantId: 'runner-1' }, { id: 'c', ...row, participantId: 'runner-1' });
      fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid.4' }] }) });
      fetchMock.mockResolvedValueOnce(templates('APPROVED'));
      await wa.sendHeld();
      expect(fetchMock).toHaveBeenCalledTimes(2); // the statuses, then one message
      expect(pending).toHaveLength(0);
    });
  });

  describe('Meta reports (Kapso webhook)', () => {
    const bib = { name: 'Grâce', event: 'Marathon', race: '10 km', bib: 8004, start: 'dimanche' };

    it('records the message, then a later failure undoes the runner\'s « reçu »', async () => {
      await service.optIn('0812345678', 'race');
      expect(await service.sendBib('0812345678', bib, 'runner-1')).toBe(true);
      expect(messages.get('wamid.1')).toMatchObject({ phone: '243812345678', template: 'zaya_dossard_v1', participantId: 'runner-1' });
      await service.statusReport({ id: 'wamid.1', status: 'delivered' });
      expect(messages.get('wamid.1').status).toBe('delivered');
      await service.statusReport({ id: 'wamid.1', status: 'sent' });
      expect(messages.get('wamid.1').status).toBe('delivered');
      await service.statusReport({ id: 'wamid.1', status: 'failed', errorCode: 131026, errorTitle: 'Message undeliverable' });
      expect(messages.get('wamid.1')).toMatchObject({ status: 'failed', errorCode: 131026 });
      expect(prisma.participant.updateMany).toHaveBeenCalledWith({ where: { id: 'runner-1', confirmWhatsappAt: { not: null } }, data: { confirmWhatsappAt: null } });
      expect(await service.pausedUntil()).toBeNull();
      expect(pending).toHaveLength(0);
    });

    it('the spam limit pauses every send for a day and keeps the message', async () => {
      await service.optIn('0812345678', 'race');
      await service.sendBib('0812345678', bib, 'runner-1');
      await service.statusReport({ id: 'wamid.1', status: 'failed', errorCode: 131048, errorTitle: 'Spam rate limit hit' });
      const until = await service.pausedUntil();
      expect(until!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ phone: '243812345678', participantId: 'runner-1' });
      fetchMock.mockClear();
      await service.optIn('0899999999', 'race');
      expect(await service.sendBib('0899999999', bib, 'runner-2')).toBe(false);
      await service.sendHeld();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(pending).toHaveLength(2);
    });

    it('a spam limit told at once by Kapso pauses too', async () => {
      await service.optIn('0812345678', 'race');
      fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: { code: 131048, message: 'Spam rate limit hit' } }) });
      expect(await service.sendBib('0812345678', bib, 'runner-1')).toBe(false);
      expect(await service.pausedUntil()).not.toBeNull();
      expect(pending).toHaveLength(1);
    });
  });
});
