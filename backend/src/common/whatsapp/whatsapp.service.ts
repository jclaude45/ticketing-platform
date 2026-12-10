import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeDrcPhone } from '../phone';
import { WHATSAPP_TEMPLATES, WhatsappTemplateKey } from './whatsapp-templates';

/** Values over this length are cut: Meta refuses long template parameters */
const PARAM_MAX = 120;

/**
 * Tickets and bibs on WhatsApp, through Kapso (official WhatsApp Business API). Off until
 * KAPSO_API_KEY and KAPSO_PHONE_NUMBER_ID are set. Only to numbers that opted in (Meta's
 * rule), and never in the way of an order: a message that cannot go is logged, the e-mail
 * already carries the ticket.
 */
@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  get enabled() {
    return !!this.config.get<string>('kapso.apiKey') && !!this.config.get<string>('kapso.phoneNumberId');
  }

  /** The stored form of a number (243…), or null when it is not one */
  static phoneKey(raw: string | null | undefined): string | null {
    const digits = (raw ?? '').replace(/\D/g, '');
    if (!digits) return null;
    return normalizeDrcPhone(raw) ?? (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0') ? digits : null);
  }

  /** Records the number's opt-in (checkout, registration, app); a later « STOP » undoes it */
  async optIn(rawPhone: string | null | undefined, source: string) {
    const phone = WhatsappService.phoneKey(rawPhone);
    if (!phone) return;
    const now = new Date();
    await this.prisma.whatsappContact.upsert({
      where: { phone },
      create: { phone, optedInAt: now, source },
      update: { optedInAt: now, optedOutAt: null, source },
    }).catch((err) => this.logger.warn(`WhatsApp opt-in not saved: ${err.message}`));
  }

  async optOut(rawPhone: string | null | undefined) {
    const phone = WhatsappService.phoneKey(rawPhone);
    if (!phone) return;
    await this.prisma.whatsappContact.upsert({
      where: { phone },
      create: { phone, optedOutAt: new Date() },
      update: { optedOutAt: new Date() },
    });
  }

  async optedIn(phone: string): Promise<boolean> {
    const c = await this.prisma.whatsappContact.findUnique({ where: { phone }, select: { optedInAt: true, optedOutAt: true } });
    return !!c?.optedInAt && (!c.optedOutAt || c.optedOutAt < c.optedInAt);
  }

  /** A ticket: its personal link, or the app for an « app only » event */
  sendTicket(phone: string | null | undefined, v: { name: string; event: string; when: string; category: string; linkToken?: string | null; appOnly?: boolean }) {
    const params = [v.name, v.event, v.when, v.category];
    return v.appOnly || !v.linkToken
      ? this.send(phone, 'appOnlyTicket', params)
      : this.send(phone, 'ticket', params, v.linkToken);
  }

  sendBib(phone: string | null | undefined, v: { name: string; event: string; race: string; bib: number | string; start: string }) {
    return this.send(phone, 'bib', [v.name, v.event, v.race, String(v.bib), v.start]);
  }

  /** Sends a template; true once Kapso took it. Never throws. */
  private async send(rawPhone: string | null | undefined, key: WhatsappTemplateKey, params: string[], buttonParam?: string): Promise<boolean> {
    if (!this.enabled) return false;
    const phone = WhatsappService.phoneKey(rawPhone);
    if (!phone || !(await this.optedIn(phone).catch(() => false))) return false;
    const template = WHATSAPP_TEMPLATES[key];
    const clean = (v: string) => {
      // Meta refuses new lines, tabs and runs of spaces in parameters
      const t = (v || '—').replace(/[\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
      return t.length > PARAM_MAX ? `${t.slice(0, PARAM_MAX - 1)}…` : t;
    };
    const body = {
      messaging_product: 'whatsapp',
      to: phone,
      type: 'template',
      template: {
        name: template.name,
        language: { code: 'fr' },
        components: [
          { type: 'body', parameters: params.map((p) => ({ type: 'text', text: clean(p) })) },
          ...(buttonParam ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: buttonParam }] }] : []),
        ],
      },
    };
    try {
      const base = this.config.get<string>('kapso.baseUrl')!.replace(/\/+$/, '');
      const res = await fetch(`${base}/${encodeURIComponent(this.config.get<string>('kapso.phoneNumberId')!)}/messages`, {
        method: 'POST',
        headers: { 'X-API-Key': this.config.get<string>('kapso.apiKey')!, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        const err = json?.error;
        this.logger.warn(`WhatsApp ${template.name} not sent (${res.status}): ${typeof err === 'string' ? err : err?.message ?? ''}`.trim());
        return false;
      }
      this.logger.log(`WhatsApp ${template.name} sent (${json?.messages?.[0]?.id ?? 'no id'})`);
      return true;
    } catch (err) {
      this.logger.warn(`WhatsApp ${template.name} not sent: ${(err as Error).message}`);
      return false;
    }
  }
}

@Global()
@Module({ providers: [WhatsappService], exports: [WhatsappService] })
export class WhatsappModule {}
