import { WhatsappService } from './whatsapp.service';

describe('WhatsappService', () => {
  const contacts = new Map<string, { optedInAt: Date | null; optedOutAt: Date | null }>();
  const prisma: any = {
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
});
