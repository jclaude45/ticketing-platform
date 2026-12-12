import { UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { KapsoWebhookController } from './kapso-webhook.controller';

describe('KapsoWebhookController', () => {
  const whatsapp: any = { statusReport: jest.fn(async () => undefined) };
  const config: any = { get: (k: string) => (k === 'kapso.webhookSecret' ? 'secret' : undefined) };
  const controller = new KapsoWebhookController(config, whatsapp);
  // Kapso's documented « message failed » payload
  const failed = {
    message: {
      id: 'wamid.789', to: '243812345678', type: 'template',
      kapso: {
        direction: 'outbound', status: 'failed',
        statuses: [
          { id: 'wamid.789', status: 'sent', recipient_id: '243812345678' },
          { id: 'wamid.789', status: 'failed', recipient_id: '243812345678', errors: [{ code: 131048, title: 'Spam rate limit hit' }] },
        ],
      },
    },
    phone_number_id: '1109',
  };
  const request = (body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    return { req: { rawBody: raw, body }, sig: createHmac('sha256', 'secret').update(raw).digest('hex') };
  };

  beforeEach(() => whatsapp.statusReport.mockClear());

  it('refuses a report without the right signature', async () => {
    const { req, sig } = request(failed);
    await expect(controller.receive(req, undefined, 'whatsapp.message.failed')).rejects.toThrow(UnauthorizedException);
    await expect(controller.receive(req, sig.replace(/.$/, (c) => (c === '0' ? '1' : '0')), 'whatsapp.message.failed')).rejects.toThrow(UnauthorizedException);
    await expect(controller.receive({ body: failed }, sig, 'whatsapp.message.failed')).rejects.toThrow(UnauthorizedException);
    expect(whatsapp.statusReport).not.toHaveBeenCalled();
  });

  it('passes on a failure with Meta\'s error', async () => {
    const { req, sig } = request(failed);
    expect(await controller.receive(req, sig, 'whatsapp.message.failed')).toEqual({ received: 1 });
    expect(whatsapp.statusReport).toHaveBeenCalledWith({ id: 'wamid.789', status: 'failed', errorCode: 131048, errorTitle: 'Spam rate limit hit' });
  });

  it('passes on a delivery, and ignores what is not a report on a message', async () => {
    const delivered = { message: { id: 'wamid.790', kapso: { status: 'delivered', statuses: [{ id: 'wamid.790', status: 'delivered' }] } } };
    const { req, sig } = request({ data: [delivered, { conversation: { id: 'c1' } }] });
    expect(await controller.receive(req, sig, 'whatsapp.message.delivered')).toEqual({ received: 1 });
    expect(whatsapp.statusReport).toHaveBeenCalledWith({ id: 'wamid.790', status: 'delivered', errorCode: null, errorTitle: null });
    const inbound = request({ message: { id: 'wamid.900', kapso: { direction: 'inbound' } } });
    expect(await controller.receive(inbound.req, inbound.sig, 'whatsapp.message.received')).toEqual({ received: 0 });
  });
});
