import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeDrcPhone } from '../phone';
import { WHATSAPP_TEMPLATES, WhatsappTemplateKey } from './whatsapp-templates';

/** Values over this length are cut: Meta refuses long template parameters */
const PARAM_MAX = 120;

/** How long Meta's answer on the templates is kept before asking again */
const STATUS_TTL_MS = 10 * 60_000;

/** A message waiting for its template longer than this is dropped */
const PENDING_MAX_AGE_MS = 7 * 24 * 3600_000;

/** Meta's « template missing in this language or not approved » */
const TEMPLATE_NOT_READY = 132001;
/** Kapso balance too low for Meta's fee (402), too many sends (429) or Kapso down (5xx): kept, tried again */
const RETRY_LATER = 'retry-later' as const;

/** Meta's « spam rate limit »: too many people blocked or reported the number lately */
export const SPAM_LIMIT = 131048;
/** After it, nothing goes for a day: each more block lowers the number's rating */
const SPAM_PAUSE_MS = 24 * 3600_000;
/** Held messages sent per 10-minute round: no burst once a pause or a template wait ends */
const HELD_PER_ROUND = 60;
const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/**
 * Tickets and bibs on WhatsApp, through Kapso (official WhatsApp Business API). Off until
 * KAPSO_API_KEY and KAPSO_PHONE_NUMBER_ID are set. Only to numbers that opted in (Meta's
 * rule), and never in the way of an order: a message that cannot go is logged, the e-mail
 * already carries the ticket.
 */
@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);
  private statuses: { at: number; byName: Map<string, string> } | null = null;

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

  /** A bib; `participantId` dates its reception on the runner (now, or once Meta approves) */
  sendBib(phone: string | null | undefined, v: { name: string; event: string; race: string; bib: number | string; start: string }, participantId?: string) {
    return this.send(phone, 'bib', [v.name, v.event, v.race, String(v.bib), v.start], undefined, participantId);
  }

  /**
   * Status of each template as Meta has it (APPROVED, PENDING…), asked again every 10 minutes;
   * null when it cannot be known (no account id, Kapso unreachable): then the send is tried
   */
  private async templateStatuses(fresh = false): Promise<Map<string, string> | null> {
    if (!fresh && this.statuses && Date.now() - this.statuses.at < STATUS_TTL_MS) return this.statuses.byName;
    const waba = this.config.get<string>('kapso.businessAccountId');
    if (!waba) return null;
    try {
      const base = this.config.get<string>('kapso.baseUrl')!.replace(/\/+$/, '');
      const res = await fetch(`${base}/${encodeURIComponent(waba)}/message_templates?limit=100&fields=name,status,language`, {
        headers: { 'X-API-Key': this.config.get<string>('kapso.apiKey')!, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      const byName = new Map<string, string>(
        (json?.data ?? []).filter((t: any) => !t.language || t.language === 'fr').map((t: any) => [t.name, t.status]),
      );
      this.statuses = { at: Date.now(), byName };
      return byName;
    } catch {
      return null;
    }
  }

  /** Sends a template; true once Kapso took it. Never throws. */
  private async send(rawPhone: string | null | undefined, key: WhatsappTemplateKey, params: string[], buttonParam?: string, participantId?: string): Promise<boolean> {
    if (!this.enabled) return false;
    const phone = WhatsappService.phoneKey(rawPhone);
    if (!phone || !(await this.optedIn(phone).catch(() => false))) return false;
    const name = WHATSAPP_TEMPLATES[key].name;
    // Meta's spam limit hit lately: kept, and sent once the pause is over
    if (await this.pausedUntil()) {
      await this.hold(phone, name, params, buttonParam, participantId);
      return false;
    }
    // Not approved by Meta yet: kept, and sent by the 10-minute job once it is
    const status = (await this.templateStatuses())?.get(name);
    if (status && status !== 'APPROVED') {
      await this.hold(phone, name, params, buttonParam, participantId);
      return false;
    }
    const sent = await this.post(phone, name, params, buttonParam, participantId);
    if (sent === TEMPLATE_NOT_READY || sent === RETRY_LATER) {
      if (sent === TEMPLATE_NOT_READY) this.statuses = null;
      await this.hold(phone, name, params, buttonParam, participantId);
      return false;
    }
    if (sent === true) await this.received(participantId);
    return sent === true;
  }

  /** The runner got their bib on WhatsApp: dated for the runners list */
  private async received(participantId?: string | null) {
    if (participantId) await this.prisma.participant.update({ where: { id: participantId }, data: { confirmWhatsappAt: new Date() } }).catch(() => undefined);
  }

  /** When the sends start again after Meta's spam limit, or null when they are not paused */
  async pausedUntil(): Promise<Date | null> {
    const last = await this.prisma.whatsappMessage.findFirst({
      where: { errorCode: SPAM_LIMIT, updatedAt: { gt: new Date(Date.now() - SPAM_PAUSE_MS) } },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }).catch(() => null);
    return last ? new Date(last.updatedAt.getTime() + SPAM_PAUSE_MS) : null;
  }

  /**
   * A report from Meta on a message Kapso took (Kapso's webhook): delivered, read, or failed.
   * A failure undoes the runner's « reçu » date; the spam limit pauses the sends for a day
   * and keeps the message, to go once the pause is over.
   */
  async statusReport(r: { id: string; status: string; errorCode?: number | null; errorTitle?: string | null }) {
    const m = await this.prisma.whatsappMessage.findUnique({ where: { id: r.id } }).catch(() => null);
    if (!m) return;
    if (r.status !== 'failed') {
      // Reports can come out of order: never back from read to delivered, nor from failed
      if (m.status === 'failed' || (STATUS_RANK[r.status] ?? 0) <= (STATUS_RANK[m.status] ?? 0)) return;
      await this.prisma.whatsappMessage.update({ where: { id: m.id }, data: { status: r.status } });
      return;
    }
    if (m.status === 'failed') return;
    await this.prisma.whatsappMessage.update({
      where: { id: m.id },
      data: { status: 'failed', errorCode: r.errorCode ?? null, errorTitle: r.errorTitle?.slice(0, 200) ?? null },
    });
    this.logger.warn(`WhatsApp ${m.template} failed after the send (${r.errorCode ?? '?'} ${r.errorTitle ?? ''})`.trim());
    if (m.participantId) {
      await this.prisma.participant.updateMany({ where: { id: m.participantId, confirmWhatsappAt: { not: null } }, data: { confirmWhatsappAt: null } }).catch(() => undefined);
    }
    if (r.errorCode === SPAM_LIMIT) {
      this.logger.warn('WhatsApp : limite anti-spam de Meta atteinte, envois en pause 24 h');
      await this.hold(m.phone, m.template, m.params as string[], m.button ?? undefined, m.participantId ?? undefined);
    }
  }

  private async hold(phone: string, template: string, params: string[], button?: string, participantId?: string) {
    // Held once: a resend while it waits (« Renvoyer la confirmation ») must not queue a copy
    const already = await this.prisma.whatsappPending.findFirst({
      where: { template, OR: [{ phone, params: { equals: params } }, ...(participantId ? [{ participantId }] : [])] },
      select: { id: true },
    }).catch(() => null);
    if (already) return;
    await this.prisma.whatsappPending.create({ data: { phone, template, params, button: button ?? null, participantId: participantId ?? null } })
      .then(() => this.logger.log(`WhatsApp ${template} held, sent later`))
      .catch((err) => this.logger.warn(`WhatsApp ${template} not held: ${err.message}`));
  }

  /** Sends the messages held for templates Meta approved since; drops those over 7 days old */
  @Cron('*/10 * * * *')
  async sendHeld() {
    if (!this.enabled || this.sending || (await this.pausedUntil())) return;
    this.sending = true;
    try {
      await this.sendHeldRound();
    } finally {
      this.sending = false;
    }
  }

  /** One round at a time: a long one must not meet the next and send the same messages twice */
  private sending = false;

  private async sendHeldRound() {
    await this.prisma.whatsappPending.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - PENDING_MAX_AGE_MS) } } });
    const held = await this.prisma.whatsappPending.findMany({ orderBy: { createdAt: 'asc' }, take: HELD_PER_ROUND });
    if (!held.length) return;
    const statuses = await this.templateStatuses(true);
    if (!statuses) return;
    // A runner's bib goes once: copies held twice, or a bib they got meanwhile, are dropped
    const done = new Set<string>();
    const ids = [...new Set(held.map((m) => m.participantId).filter((id): id is string => !!id))];
    const runners: { id: string; confirmWhatsappAt: Date | null }[] = ids.length
      ? await this.prisma.participant.findMany({ where: { id: { in: ids } }, select: { id: true, confirmWhatsappAt: true } }).catch(() => [])
      : [];
    const got = new Map(runners.map((p) => [p.id, p.confirmWhatsappAt] as const));
    for (const m of held) {
      if (statuses.get(m.template) !== 'APPROVED') continue;
      const keys = [`${m.template}|${m.phone}|${JSON.stringify(m.params)}`, ...(m.participantId ? [`${m.template}|${m.participantId}`] : [])];
      const receivedAt = m.participantId ? got.get(m.participantId) : null;
      if (keys.some((k) => done.has(k)) || (receivedAt && receivedAt >= m.createdAt)) {
        await this.prisma.whatsappPending.delete({ where: { id: m.id } }).catch(() => undefined);
        continue;
      }
      keys.forEach((k) => done.add(k));
      // Gone since (opted out): dropped
      const result = (await this.optedIn(m.phone)) ? await this.post(m.phone, m.template, m.params as string[], m.button ?? undefined, m.participantId ?? undefined) : false;
      if (result === TEMPLATE_NOT_READY) continue;
      // Balance out or Kapso saturated: the rest waits for the next round
      if (result === RETRY_LATER) break;
      if (result === true) await this.received(m.participantId);
      await this.prisma.whatsappPending.delete({ where: { id: m.id } }).catch(() => undefined);
    }
  }

  /** The call to Kapso: true once taken, TEMPLATE_NOT_READY, or false for any other failure */
  private async post(phone: string, templateName: string, params: string[], buttonParam?: string, participantId?: string): Promise<true | false | typeof TEMPLATE_NOT_READY | typeof RETRY_LATER> {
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
        name: templateName,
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
        if (Number(err?.code) === TEMPLATE_NOT_READY) return TEMPLATE_NOT_READY;
        // The spam limit told at once (not by a later report): same pause
        if (Number(err?.code) === SPAM_LIMIT) {
          this.logger.warn('WhatsApp : limite anti-spam de Meta atteinte, envois en pause 24 h');
          await this.prisma.whatsappMessage.create({
            data: { id: `refused-${Date.now()}`, phone, template: templateName, params, status: 'failed', errorCode: SPAM_LIMIT, errorTitle: 'Spam rate limit hit' },
          }).catch(() => undefined);
          return RETRY_LATER;
        }
        this.logger.warn(`WhatsApp ${templateName} not sent (${res.status}): ${typeof err === 'string' ? err : err?.message ?? ''}`.trim());
        return res.status === 402 || res.status === 429 || res.status >= 500 ? RETRY_LATER : false;
      }
      const id: string | undefined = json?.messages?.[0]?.id;
      this.logger.log(`WhatsApp ${templateName} sent (${id ?? 'no id'})`);
      // Kept to match Meta's later reports on it (Kapso's webhook)
      if (id) {
        await this.prisma.whatsappMessage.create({
          data: { id, phone, template: templateName, params, button: buttonParam ?? null, participantId: participantId ?? null },
        }).catch((err) => this.logger.warn(`WhatsApp message ${id} not recorded: ${err.message}`));
      }
      return true;
    } catch (err) {
      this.logger.warn(`WhatsApp ${templateName} not sent: ${(err as Error).message}`);
      return false;
    }
  }
}
