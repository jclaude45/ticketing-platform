import { Controller, Post, Req, Headers, HttpCode, HttpStatus, UnauthorizedException, Logger } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { WhatsappService } from './whatsapp.service';

const STATUS_EVENT = /^whatsapp\.message\.(sent|delivered|read|failed)$/;

/**
 * Kapso's webhook: Meta's reports on each WhatsApp message (sent, delivered, read, failed).
 * Signed with KAPSO_WEBHOOK_SECRET (HMAC-SHA256 of the raw body, hex, X-Webhook-Signature):
 * without it, anyone could mark messages failed or pause the sends.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('webhooks/kapso')
export class KapsoWebhookController {
  private readonly logger = new Logger(KapsoWebhookController.name);

  constructor(private readonly config: ConfigService, private readonly whatsapp: WhatsappService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(@Req() req: any, @Headers('x-webhook-signature') signature?: string, @Headers('x-webhook-event') event?: string) {
    const secret = this.config.get<string>('kapso.webhookSecret') ?? '';
    const raw: Buffer | undefined = req.rawBody;
    const expected = secret && raw ? createHmac('sha256', secret).update(raw).digest('hex') : '';
    const given = String(signature ?? '').trim().toLowerCase();
    if (!expected || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      throw new UnauthorizedException();
    }
    const body = req.body;
    // Grouped deliveries carry a list; a single one is the payload itself
    const payloads: any[] = Array.isArray(body?.data) ? body.data : [body];
    let kept = 0;
    for (const p of payloads.slice(0, 200)) {
      const report = KapsoWebhookController.report(p, event);
      if (!report) continue;
      kept++;
      await this.whatsapp.statusReport(report).catch((err) => this.logger.warn(`Kapso report not saved: ${err.message}`));
    }
    return { received: kept };
  }

  /** The message id, its status and Meta's error, from one Kapso payload; null when it is not a status report */
  static report(p: any, event?: string): { id: string; status: string; errorCode: number | null; errorTitle: string | null } | null {
    const msg = p?.message;
    const id = typeof msg?.id === 'string' ? msg.id : null;
    if (!id) return null;
    const statuses: any[] = Array.isArray(msg?.kapso?.statuses) ? msg.kapso.statuses : [];
    const fromEvent = STATUS_EVENT.exec(String(event ?? p?.event ?? ''))?.[1];
    const status = fromEvent ?? (typeof msg?.kapso?.status === 'string' ? msg.kapso.status : null);
    if (!status || !['sent', 'delivered', 'read', 'failed'].includes(status)) return null;
    const failed = statuses.find((s) => s?.status === 'failed' && Array.isArray(s?.errors) && s.errors.length);
    const error = failed?.errors?.[0];
    const code = Number(error?.code);
    return {
      id,
      status,
      errorCode: Number.isFinite(code) && code > 0 ? code : null,
      errorTitle: typeof error?.title === 'string' ? error.title : typeof error?.message === 'string' ? error.message : null,
    };
  }
}
