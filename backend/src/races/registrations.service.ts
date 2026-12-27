import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Customer, EventType, ParticipantStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import * as crypto from 'crypto';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService } from '../payment/payment.service';
import { QrcodeService } from '../qrcode/qrcode.service';
import { ticketFeeSplit, roundMoney } from '../billing/pricing';
import { WhatsappService } from '../common/whatsapp/whatsapp.service';
import { formatDrcPhone, normalizeDrcPhone } from '../common/phone';
import { CustomerAuthService } from '../customer/customer-auth.service';
import { flexPayReference } from '../common/flexpay-reference';
import { assertMailDomain } from '../common/email/mail-domain';
import { EmailVerifierService } from '../common/email/email-verifier.service';
import { details, emailLayout, emailText, esc, note, p } from '../common/email/layout';
import { countTaken, FormField } from '../invitations/guest-form';
import { activeTier } from './race-rules';
import { confirmRunners, takeRacePlaces } from './race-orders';
import { hashToken, takeWaitlistPlace } from './race-waitlist';
import { formatTime } from './race-results';
import { bibQrContent } from './race-qr';
import { participantIdFromRunnerLink, runnerLinkToken } from './runner-link';
import { fillRunnerSms, runnerExtras } from './runner-sms';
import { SmsService, SmsUnavailableError } from '../common/sms/sms.service';
import { ConfirmationJob, HOLD_MINUTES, RACE_QUEUE_TOKEN, RaceJob } from './race-queue';
import { cleanRunner, CleanRunner, runnerKey } from './runner-form';
import { RaceRegisterDto } from './dto/race.dto';

/** The ways a runner gets their bib details */
export type RunnerChannel = 'sms' | 'email' | 'whatsapp';

/** Runners still holding a place or registered: the ones a duplicate is checked against */
const ACTIVE = [ParticipantStatus.PENDING_PAYMENT, ParticipantStatus.CONFIRMED];

/**
 * Registration to a « Course »: an account signed in by SMS registers one or several runners
 * (a family, a club) on one or several races, in one order. Places are taken with the order;
 * a free order is confirmed at once, a paid one when FlexPay confirms the payment (within
 * 15 minutes, or its places go back on sale). Each runner then gets a bib and a pickup QR.
 */
@Injectable()
export class RegistrationsService {
  private readonly logger = new Logger(RegistrationsService.name);
  private readonly mailer: nodemailer.Transporter | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly qrcode: QrcodeService,
    private readonly config: ConfigService,
    @Optional() @Inject(RACE_QUEUE_TOKEN) private readonly queue?: Queue,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly sms?: SmsService,
    @Optional() private readonly verifier?: EmailVerifierService,
  ) {
    const host = this.config.get<string>('email.host');
    const user = this.config.get<string>('email.user');
    if (host && user) {
      this.mailer = nodemailer.createTransport({
        host,
        port: this.config.get<number>('email.port') ?? 587,
        secure: this.config.get<boolean>('email.secure') ?? false,
        auth: { user, pass: this.config.get<string>('email.password') },
      });
    }
  }

  /**
   * Without signing in: the order belongs to the first runner's number. No SMS code is asked here;
   * signing in later with that number (code by SMS) shows the bibs in « Mes inscriptions » and the app.
   */
  async registerWithoutAccount(eventId: string, dto: RaceRegisterDto) {
    if (dto.waitlistToken) {
      throw new BadRequestException('Connecte-toi avec ton numéro pour utiliser ton invitation de liste d\'attente');
    }
    // The same key as the SMS sign-in, so that signing in finds this account
    let phone: string;
    try {
      phone = CustomerAuthService.phoneKey(dto.runners[0]?.phone ?? '');
    } catch {
      throw new BadRequestException('Coureur 1 : numéro de téléphone invalide (avec l\'indicatif du pays s\'il n\'est pas congolais)');
    }
    const customer = await this.prisma.customer.upsert({ where: { phone }, update: {}, create: { phone } });
    return this.register(customer, eventId, dto);
  }

  async register(customer: Customer, eventId: string, dto: RaceRegisterDto) {
    // The box says « au numéro de chaque coureur »: each runner's number agrees, not only the
    // registering one (an agent on the ground registers runners with their own numbers)
    if (dto.whatsapp) {
      for (const phone of new Set([customer.phone, ...dto.runners.map((r) => r.phone)])) await this.whatsapp?.optIn(phone, 'race');
    }
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, name: true, type: true, status: true, timeZone: true, currency: true, feePayer: true, hiddenAt: true },
    });
    if (!event || event.type !== EventType.RACE || event.status !== 'PUBLISHED' || event.hiddenAt) {
      throw new NotFoundException('Cette course n\'est pas ouverte aux inscriptions');
    }
    const [settings, races] = await Promise.all([
      this.prisma.raceSettings.findUnique({ where: { eventId } }),
      this.prisma.race.findMany({ where: { eventId }, include: { priceTiers: true } }),
    ]);
    const fields = (settings?.customFields as unknown as FormField[]) ?? [];
    const limited = fields.some((f) => f.type === 'CHOICE' && f.options?.some((o) => o.limit));
    const others = await this.prisma.participant.findMany({
      where: { eventId, status: { in: ACTIVE } },
      select: { id: true, raceId: true, firstName: true, lastName: true, birthDate: true, customValues: limited },
    });
    const taken = countTaken(fields, others.map((o) => ({ ticketId: o.id, answers: o.customValues })));
    const known = new Set(others.map(runnerKey));

    // Each runner: an open race (a tier today, not started), a valid record, not twice
    const now = new Date();
    const lines: { runner: CleanRunner; race: (typeof races)[number]; price: number; tierLabel: string }[] = [];
    dto.runners.forEach((input, i) => {
      const who = dto.runners.length > 1 ? `Coureur ${i + 1}` : 'Coureur';
      const race = races.find((r) => r.id === input.raceId);
      if (!race) throw new NotFoundException(`${who} : épreuve introuvable`);
      const tier = race.startAt > now ? activeTier(race.priceTiers.map((t) => ({ ...t, amount: Number(t.amount) })), now) : null;
      if (!tier) throw new BadRequestException(`Les inscriptions à « ${race.name} » ne sont pas ouvertes`);
      const runner = cleanRunner(input, who, race, {
        timeZone: event.timeZone, tshirtSizes: settings?.tshirtSizes ?? [], fields, taken,
      });
      const key = runnerKey(runner);
      if (known.has(key)) {
        throw new ConflictException(`${runner.firstName} ${runner.lastName} est déjà inscrit(e) sur « ${race.name} »`);
      }
      known.add(key);
      // Limited choices taken by this order's earlier runners count too
      for (const [fieldId, optionId] of Object.entries(runner.customValues)) {
        if (taken[fieldId] && typeof optionId === 'string') taken[fieldId][optionId] = (taken[fieldId][optionId] ?? 0) + 1;
      }
      lines.push({ runner, race, price: tier.amount, tierLabel: tier.label });
    });

    const free = lines.filter((l) => l.price === 0).length;
    const maxFree = settings?.maxFreePerOrder ?? 10;
    if (free > maxFree) {
      throw new BadRequestException(`${maxFree} inscription${maxFree > 1 ? 's' : ''} gratuite${maxFree > 1 ? 's' : ''} au plus par commande`);
    }
    await Promise.all([...new Set(lines.map((l) => l.runner.email).filter(Boolean))].map((e) => assertMailDomain(e)));
    await this.assertMailboxes(lines.map((l) => l.runner.email));

    // A waiting-list invitation: the first runner of its race takes the place held for it
    let invited: { raceId: string; index: number } | null = null;
    if (dto.waitlistToken) {
      const entry = await this.prisma.raceWaitlistEntry.findUnique({ where: { inviteTokenHash: hashToken(dto.waitlistToken) }, select: { raceId: true } });
      const index = entry ? lines.findIndex((l) => l.race.id === entry.raceId) : -1;
      if (index < 0) throw new BadRequestException('Ce lien de liste d\'attente concerne une autre épreuve');
      invited = { raceId: entry!.raceId, index };
    }
    const perRace = new Map<string, { name: string; count: number }>();
    lines.forEach((l, i) => {
      if (invited && i === invited.index) return;
      perRace.set(l.race.id, { name: l.race.name, count: (perRace.get(l.race.id)?.count ?? 0) + 1 });
    });
    const takePlaces = async (tx: Prisma.TransactionClient, created: { waitlistEntryId?: string | null }[]) => {
      if (invited) created[invited.index].waitlistEntryId = await takeWaitlistPlace(tx, dto.waitlistToken!, customer.id, invited.raceId);
      await takeRacePlaces(tx, perRace);
    };
    const rows = (orderRef: string, paymentId: string | null) => lines.map((l): Prisma.ParticipantCreateManyInput => ({
      id: crypto.randomUUID(),
      raceId: l.race.id,
      eventId,
      customerId: customer.id,
      paymentId,
      orderRef,
      ...l.runner,
      customValues: l.runner.customValues as Prisma.InputJsonValue,
      rulesAcceptedAt: now,
      price: new Prisma.Decimal(l.price),
      tierLabel: l.tierLabel,
    }));

    const split = ticketFeeSplit(lines.map((l) => ({ price: l.price, quantity: 1 })), event.feePayer, event.currency);

    // Free races only: places taken and runners confirmed with their bibs, in one transaction
    if (split.buyerPays === 0) {
      const orderRef = flexPayReference('ZAYA-');
      const created = rows(orderRef, null);
      await this.prisma.$transaction(async (tx) => {
        await takePlaces(tx, created);
        await tx.participant.createMany({ data: created });
        await confirmRunners(tx, created.map((r) => ({ id: r.id, raceId: r.raceId })));
      });
      await this.queueConfirmation(created.map((r) => r.id));
      return { status: 'CONFIRMED', orderRef, runners: await this.summary(created.map((r) => r.id)) };
    }

    if (dto.paymentMethod !== 'mobile_money' && dto.paymentMethod !== 'card') {
      throw new BadRequestException('Choisissez le moyen de paiement : mobile money ou carte');
    }
    const payerPhone = dto.payerPhone ? normalizeDrcPhone(dto.payerPhone) : null;
    if (dto.payerPhone && !payerPhone) throw new BadRequestException('Numéro mobile money invalide : utilisez 081…, 089…, 099… ou +243…');
    const first = lines[0].runner;
    const name = [customer.firstName, customer.lastName].filter(Boolean).join(' ').trim() || `${first.firstName} ${first.lastName}`;

    const started = await this.payments.initiateRaceOrder({
      eventId,
      eventName: event.name,
      holder: { name, email: customer.email ?? first.email, phone: customer.phone },
      payerPhone: payerPhone ?? undefined,
      paymentMethod: dto.paymentMethod,
      amount: split.buyerPays,
      ticketAmount: split.listed,
      feeAmount: split.fee,
      feePayer: event.feePayer,
      netAmount: roundMoney(split.organizerGets, event.currency),
      currency: event.currency,
      createRunners: async (tx, payment) => {
        const created = rows(payment.reference, payment.id);
        await takePlaces(tx, created);
        await tx.participant.createMany({ data: created });
      },
    });
    return { ...started, status: 'PENDING', holdMinutes: HOLD_MINUTES, amount: split.buyerPays, currency: event.currency };
  }

  /**
   * « Mes inscriptions »: the runners the account registered and those registered with its
   * number, with their bib and pickup QR once confirmed
   */
  /**
   * A registration opened from the runner's personal link (SMS, e-mail): bib, pickup QR,
   * what is included and the pickup, without signing in. Gone once transferred, deferred or
   * cancelled (a new registration holds the place then).
   */
  async byLink(token: string) {
    const id = participantIdFromRunnerLink(token);
    const r = id && await this.prisma.participant.findUnique({
      where: { id },
      include: {
        race: { select: { name: true, distanceKm: true, startAt: true } },
        result: { select: { status: true, officialMs: true, netMs: true, overallRank: true } },
      },
    });
    if (!r || !['CONFIRMED', 'PENDING_PAYMENT'].includes(r.status)) throw new NotFoundException('Ce lien d’inscription n’est plus valable');
    const event = await this.prisma.event.findUniqueOrThrow({
      where: { id: r.eventId },
      select: {
        id: true, name: true, venue: true, city: true, timeZone: true, bannerUrl: true,
        raceSettings: { select: { included: true, pickupPlace: true, pickupHours: true, pickupMapUrl: true, certificateRequired: true, certificateDeadline: true, resultsPublishedAt: true } },
      },
    });
    const s = event.raceSettings;
    return {
      status: r.status,
      firstName: r.firstName,
      lastName: r.lastName,
      bibNumber: r.bibNumber,
      tshirtSize: r.tshirtSize,
      checkedInAt: r.checkedInAt,
      race: { name: r.race.name, distanceKm: Number(r.race.distanceKm), startAt: r.race.startAt },
      event: { id: event.id, name: event.name, venue: event.venue, city: event.city, timeZone: event.timeZone, bannerUrl: event.bannerUrl },
      included: s?.included ?? [],
      pickup: s?.pickupPlace || s?.pickupHours ? { place: s.pickupPlace, hours: s.pickupHours, mapUrl: s.pickupMapUrl } : null,
      certificate: s?.certificateRequired ? { status: r.certificateStatus, deadline: s.certificateDeadline } : null,
      // The pickup QR, while the bib is still to pick up
      qr: r.status === ParticipantStatus.CONFIRMED && !r.checkedInAt ? bibQrContent(r.id) : null,
      result: r.result && s?.resultsPublishedAt
        ? { status: r.result.status, time: formatTime(r.result.netMs ?? r.result.officialMs), overallRank: r.result.overallRank }
        : null,
    };
  }

  async mine(customer: Customer) {
    const runners = await this.prisma.participant.findMany({
      where: { OR: [{ customerId: customer.id }, { phone: customer.phone }], status: { not: ParticipantStatus.CANCELLED } },
      include: {
        race: { select: { name: true, distanceKm: true, startAt: true } },
        payment: { select: { reference: true, status: true } },
        transfers: { where: { status: 'PENDING' }, select: { toEmail: true, toPhone: true, expiresAt: true, paymentId: true } },
        deferral: { select: { status: true, reason: true } },
        result: { select: { id: true, status: true, officialMs: true, netMs: true, overallRank: true, sexRank: true, category: true, categoryRank: true } },
        review: { select: { rating: true, comment: true, status: true, moderationNote: true } },
      },
      orderBy: [{ race: { startAt: 'desc' } }, { lastName: 'asc' }],
    });
    const events = await this.prisma.event.findMany({
      where: { id: { in: [...new Set(runners.map((r) => r.eventId))] } },
      select: { id: true, name: true, venue: true, city: true, timeZone: true, bannerUrl: true, currency: true, feePayer: true, raceSettings: true },
    });
    const now = new Date();
    return runners.map((r) => {
      const e = events.find((x) => x.id === r.eventId)!;
      const s = e.raceSettings;
      const fee = (v: Prisma.Decimal | null | undefined) => ticketFeeSplit([{ price: Number(v ?? 0), quantity: 1 }], e.feePayer, e.currency).buyerPays;
      const active = r.status === ParticipantStatus.CONFIRMED && !r.checkedInAt && r.race.startAt > now;
      const questions = ((s?.customFields as unknown as FormField[]) ?? [])
        .filter((f) => f.type === 'FILE' && (!f.templateIds?.length || f.templateIds.includes(r.raceId)));
      return {
        id: r.id,
        orderRef: r.orderRef,
        status: r.status,
        firstName: r.firstName,
        lastName: r.lastName,
        bibNumber: r.bibNumber,
        tshirtSize: r.tshirtSize,
        checkedInAt: r.checkedInAt,
        race: { id: r.raceId, name: r.race.name, distanceKm: Number(r.race.distanceKm), startAt: r.race.startAt },
        event: { id: e.id, name: e.name, venue: e.venue, city: e.city, timeZone: e.timeZone, bannerUrl: e.bannerUrl, currency: e.currency },
        certificate: s?.certificateRequired
          ? {
              status: r.certificateStatus, note: r.certificateNote, deadline: s.certificateDeadline,
              canSend: r.status === ParticipantStatus.CONFIRMED && r.certificateStatus !== 'APPROVED' && (!s.certificateDeadline || s.certificateDeadline > now),
            }
          : null,
        // Files asked by the organizer, sent after registering
        files: questions.map((f) => ({ id: f.id, label: f.label, required: f.required, sent: typeof (r.customValues as Record<string, unknown> | null)?.[f.id] === 'string' })),
        transfer: {
          allowed: active && !!s?.transferDeadline && s.transferDeadline > now,
          deadline: s?.transferDeadline ?? null,
          fee: fee(s?.transferFee),
          pending: r.transfers[0] ? { to: r.transfers[0].toEmail ?? r.transfers[0].toPhone, expiresAt: r.transfers[0].expiresAt, paying: !!r.transfers[0].paymentId } : null,
        },
        deferral: {
          allowed: active && !!s?.deferralDeadline && s.deferralDeadline > now && r.deferral?.status !== 'DONE',
          deadline: s?.deferralDeadline ?? null,
          fee: fee(s?.deferralFee),
          requested: r.deferral ? { status: r.deferral.status, reason: r.deferral.reason } : null,
        },
        payment: r.payment ? { reference: r.payment.reference, status: r.payment.status } : null,
        // The pickup QR, once the place is the runner's
        qr: r.status === ParticipantStatus.CONFIRMED ? bibQrContent(r.id) : null,
        registeredByMe: r.customerId === customer.id,
        // Once the organizer published the results: time, ranks, and the finisher's certificate
        result: r.result && s?.resultsPublishedAt
          ? {
              id: r.result.id, status: r.result.status, sex: r.sex, officialTime: formatTime(r.result.officialMs), netTime: formatTime(r.result.netMs),
              overallRank: r.result.overallRank, sexRank: r.result.sexRank, category: r.result.category, categoryRank: r.result.categoryRank,
            }
          : null,
        // A review: the runner's own registration (their number), arrived, results published
        canReview: r.phone === customer.phone && r.result?.status === 'FINISHED' && !!s?.resultsPublishedAt,
        review: r.review ? { rating: r.review.rating, comment: r.review.comment, status: r.review.status, note: r.review.moderationNote } : null,
      };
    });
  }

  // ─── Confirmation ───────────────────────────────────────────────────────────

  private async queueConfirmation(participantIds: string[]) {
    if (!this.queue) return this.sendConfirmations(participantIds);
    await this.queue.add(RaceJob.CONFIRMATION, { participantIds } satisfies ConfirmationJob, {
      attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: true, removeOnFail: 100,
    }).catch((err) => this.logger.error(`Cannot queue a race confirmation: ${err.message}`));
  }

  private summary(ids: string[]) {
    return this.prisma.participant.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, bibNumber: true, status: true, race: { select: { name: true } } },
      orderBy: { bibNumber: 'asc' },
    });
  }

  /** Waits (a method, so tests can skip the waiting) */
  pause(ms: number) {
    return new Promise<void>((r) => setTimeout(r, ms));
  }

  /**
   * Each confirmed runner gets their bib by SMS (bib, what is included, pickup, personal link),
   * on WhatsApp (when their number opted in) and by e-mail (with the pickup QR); `channels`
   * picks some (a resend from the runners list). Each one received is dated on the runner.
   * SMS go a little over a second apart (the gateway takes about 60 a minute).
   */
  async sendConfirmations(participantIds: string[], channels: RunnerChannel[] = ['sms', 'email', 'whatsapp']) {
    const outcome: Record<RunnerChannel, { sent: number; failed: number; error?: string }> = {
      sms: { sent: 0, failed: 0 }, email: { sent: 0, failed: 0 }, whatsapp: { sent: 0, failed: 0 },
    };
    const runners = await this.prisma.participant.findMany({
      where: { id: { in: participantIds }, status: ParticipantStatus.CONFIRMED },
      include: { race: { select: { name: true, distanceKm: true, startAt: true } } },
    });
    if (!runners.length) return outcome;
    const event = await this.prisma.event.findUniqueOrThrow({
      where: { id: runners[0].eventId },
      select: {
        name: true, venue: true, city: true, timeZone: true,
        raceSettings: { select: { certificateRequired: true, certificateDeadline: true, included: true, pickupPlace: true, pickupHours: true } },
      },
    });
    const site = (this.config.get<string>('frontend.publicUrl') || 'https://zaya.live').replace(/\/$/, '');
    const linkOf = (id: string) => `${site}/r/${runnerLinkToken(id)}`;
    // A date not saved never stops the sends
    const mark = async (id: string, field: 'confirmSmsAt' | 'confirmEmailAt' | 'confirmWhatsappAt') => {
      try {
        await this.prisma.participant.update({ where: { id }, data: { [field]: new Date() } });
      } catch (err) {
        this.logger.warn(`Confirmation date not saved for runner ${id}: ${(err as Error).message}`);
      }
    };

    // By SMS: bib, what is included, the pickup and their personal link (no SMS code to open it)
    if (channels.includes('sms') && this.sms?.enabled) {
      const extras = runnerExtras(event.raceSettings);
      const texted = runners.filter((r) => r.bibNumber != null && r.phone);
      for (const [i, r] of texted.entries()) {
        const text = fillRunnerSms({
          firstName: r.firstName, bibNumber: String(r.bibNumber), raceName: r.race.name, eventName: event.name,
          ...extras, runnerUrl: linkOf(r.id),
        });
        let error: string | null = null;
        for (let attempt = 0; ; attempt++) {
          try {
            await this.sms.send(`+${r.phone.replace(/^\+/, '')}`, text);
            error = null;
            break;
          } catch (err) {
            error = (err as Error).message;
            const wait = (err as SmsUnavailableError).retryAfterMs;
            if (wait && attempt < 2) { await this.pause(wait); continue; }
            break;
          }
        }
        if (error) {
          outcome.sms.failed++;
          outcome.sms.error = error;
          this.logger.warn(`Race SMS to runner ${r.id} not sent: ${error}`);
          // Out of credits, or the provider out of stock: the next ones would be refused too
          if (/crédit|solde|stock/i.test(error)) break;
        } else {
          outcome.sms.sent++;
          await mark(r.id, 'confirmSmsAt');
          this.logger.log(`Race SMS sent to runner ${r.id} (bib ${r.bibNumber})`);
        }
        if (i < texted.length - 1) await this.pause(1100);
      }
    }
    // On WhatsApp too, to the runners whose number opted in (held until Meta approves the template)
    if (channels.includes('whatsapp') && this.whatsapp?.enabled) {
      for (const r of runners) {
        if (r.bibNumber == null) continue;
        const sent = await this.whatsapp.sendBib(r.phone, {
          name: r.firstName, event: event.name, race: r.race.name, bib: r.bibNumber,
          start: r.race.startAt.toLocaleString('fr-FR', { timeZone: event.timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
        }, r.id);
        if (sent) outcome.whatsapp.sent++;
      }
    }
    if (!channels.includes('email')) return outcome;
    if (!this.mailer) {
      this.logger.warn(`Race confirmations not sent (no e-mail server set) for ${runners.length} runner(s)`);
      outcome.email.error = 'E-mails non configurés';
      return outcome;
    }
    const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString('fr-FR', { timeZone: event.timeZone, ...o });

    const mailable = await this.mailable(runners.map((r) => r.email ?? ''));
    for (const r of runners) {
      if (!r.email?.trim()) continue;
      if (!mailable.has(r.email.trim().toLowerCase())) {
        outcome.email.failed++;
        outcome.email.error = 'Adresse e-mail introuvable ou non vérifiée : pas d’envoi';
        continue;
      }
      const start = fmt(r.race.startAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const qr = await this.qrcode.generateQRCodeBuffer(bibQrContent(r.id), 360);
      const certificate = event.raceSettings?.certificateRequired;
      const deadline = event.raceSettings?.certificateDeadline;
      try {
        await this.mailer.sendMail({
          from: this.config.get<string>('email.from'),
          to: r.email,
          subject: `Dossard n° ${r.bibNumber} — ${event.name}`,
          html: emailLayout({
            preheader: `${r.race.name} : votre inscription est confirmée.`,
            eyebrow: 'Inscription confirmée',
            title: `Bonjour ${r.firstName}`,
            body:
              p(`Votre inscription à <strong>${esc(event.name)}</strong> est confirmée.`) +
              details([
                ['Épreuve', esc(r.race.name)],
                ['Dossard', `n° ${r.bibNumber}`],
                ['Départ', esc(start)],
                ['Lieu', esc([event.venue, event.city].filter(Boolean).join(', '))],
                ...(r.tshirtSize ? [['T-shirt', esc(r.tshirtSize)] as [string, string]] : []),
              ]) +
              p('Présentez ce QR code au retrait de votre dossard :') +
              `<p style="margin:0 0 20px;text-align:center;"><img src="cid:bib-qr" width="220" height="220" alt="QR de retrait" style="display:inline-block;border:0;"/></p>` +
              (certificate
                ? p(`Un certificat médical est exigé : déposez-le dans « Mes inscriptions »${deadline ? ` avant le ${esc(fmt(deadline, { day: 'numeric', month: 'long', year: 'numeric' }))}` : ''}. Sans certificat validé, le dossard ne peut pas être remis.`)
                : '') +
              p(`Votre dossard, ce QR et le retrait sont aussi sur votre page : <a href="${esc(linkOf(r.id))}" style="color:#111111;font-weight:bold;">${esc(linkOf(r.id).replace(/^https?:\/\//, ''))}</a>`) +
              note(`Pour le certificat, un transfert ou un report : « Mes inscriptions » sur ${esc(site.replace(/^https?:\/\//, ''))} ou l'application ZAYA, avec le numéro <strong>${esc(formatDrcPhone(r.phone))}</strong> (un code vous est envoyé par SMS).`),
            reason: 'Vous recevez cet e-mail parce que vous êtes inscrit(e) à cette course sur ZAYA.',
          }),
          text: emailText('Inscription confirmée', [
            `Bonjour ${r.firstName},`,
            `Votre inscription à ${event.name} est confirmée : ${r.race.name}, dossard n° ${r.bibNumber}, départ ${start}.`,
            'Présentez le QR code joint au retrait de votre dossard.',
            ...(certificate ? ['Un certificat médical est exigé : déposez-le dans « Mes inscriptions ».'] : []),
            `Votre dossard, ce QR et le retrait : ${linkOf(r.id)}`,
            `Pour le certificat, un transfert ou un report : « Mes inscriptions » ou l'application ZAYA, avec le numéro ${formatDrcPhone(r.phone)} (un code vous est envoyé par SMS).`,
          ]),
          attachments: [{ filename: `dossard-${r.bibNumber}.png`, content: qr, cid: 'bib-qr', contentType: 'image/png' }],
        });
        outcome.email.sent++;
        await mark(r.id, 'confirmEmailAt');
        this.logger.log(`Race confirmation sent to runner ${r.id} (bib ${r.bibNumber})`);
      } catch (err) {
        outcome.email.failed++;
        outcome.email.error = (err as Error).message;
        this.logger.warn(`Race confirmation to runner ${r.id} failed: ${(err as Error).message}`);
      }
    }
    return outcome;
  }

  /**
   * Runners' addresses must exist: made-up ones (the e-mail is asked of everyone) bounce, and
   * bounces got ZAYA's mail suspended. An address that bounced before or that Mails.so finds
   * undeliverable is refused at registration, so the runner corrects it there.
   */
  private async assertMailboxes(addresses: string[]) {
    const emails = [...new Set(addresses.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return;
    const suppressed = await this.prisma.emailSuppression.findMany({ where: { email: { in: emails } }, select: { email: true } });
    const verdicts = this.verifier?.enabled ? await this.verifier.verify(emails) : new Map<string, string>();
    const bad = emails.find((e) => suppressed.some((s) => s.email === e) || verdicts.get(e) === 'undeliverable');
    if (bad) {
      throw new BadRequestException(`L’adresse e-mail ${bad} n’existe pas ou ne reçoit pas les e-mails : vérifiez-la ou indiquez-en une autre`);
    }
  }

  /**
   * The addresses a race confirmation may go to: never one that bounced or complained, and,
   * with Mails.so on, only those it found deliverable (risky, unknown or unchecked ones get
   * the SMS and WhatsApp only; « Renvoyer la confirmation » tries them again later)
   */
  private async mailable(addresses: string[]): Promise<Set<string>> {
    const emails = [...new Set(addresses.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return new Set();
    const suppressed = new Set(
      (await this.prisma.emailSuppression.findMany({ where: { email: { in: emails } }, select: { email: true } })).map((s) => s.email),
    );
    const open = emails.filter((e) => !suppressed.has(e));
    if (!this.verifier?.enabled) return new Set(open);
    const verdicts = await this.verifier.verify(open);
    return new Set(open.filter((e) => verdicts.get(e) === 'deliverable'));
  }
}
