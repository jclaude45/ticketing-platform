import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  CertificateStatus, Customer, EventType, ParticipantStatus, Prisma, RaceRequestStatus, WaitlistStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService } from '../payment/payment.service';
import { roundMoney, ticketFeeSplit } from '../billing/pricing';
import { normalizeDrcPhone } from '../common/phone';
import { details, emailLayout, emailText, esc, note, p } from '../common/email/layout';
import { countTaken, fieldsFor, FormField } from '../invitations/guest-form';
import { activeTier } from './race-rules';
import { addHistory } from './race-history';
import { applyDeferral, applyTransfer, assertTransferable, NewRunnerRecord } from './race-requests';
import { expireInvitation, hashToken, newToken } from './race-waitlist';
import { cleanRunner, runnerKey, RunnerInput, storedPhone } from './runner-form';
import { PrivateFilesService } from './private-files';
import { RaceNotifier } from './race-notifier';
import { RequestDoneJob } from './race-queue';

const DEFERRAL_REASONS: Record<string, string> = { INJURY: 'Blessure', MEDICAL: 'Raison médicale', PREGNANCY: 'Grossesse' };
const REMINDER_DAYS = [14, 7];

type PayChoice = { paymentMethod?: 'mobile_money' | 'card'; payerPhone?: string };

/**
 * What a runner does after registering: medical certificate and asked files, transfer of the
 * bib, deferral, waiting list of a full race; and what runs by itself around it (waiting-list
 * invitations and their 48 hours, certificate reminders 14 and 7 days before the deadline).
 */
@Injectable()
export class RunnerRequestsService {
  private readonly logger = new Logger(RunnerRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly files: PrivateFilesService,
    private readonly notify: RaceNotifier,
  ) {}

  /** A runner this account registered, or registered with its number */
  private async ownRunner(customer: Customer, participantId: string) {
    const r = await this.prisma.participant.findFirst({
      where: { id: participantId, OR: [{ customerId: customer.id }, { phone: customer.phone }] },
      include: { race: true },
    });
    if (!r) throw new NotFoundException('Inscription introuvable');
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId: r.eventId } });
    return { runner: r, settings };
  }

  // ─── Certificate and files ──────────────────────────────────────────────────

  /** Sends (or sends again after a refusal) the medical certificate: waits for the organizer */
  async uploadCertificate(customer: Customer, participantId: string, file?: Express.Multer.File) {
    const { runner, settings } = await this.ownRunner(customer, participantId);
    if (!settings?.certificateRequired) throw new BadRequestException('Cette course n\'exige pas de certificat médical');
    if (runner.status !== ParticipantStatus.CONFIRMED) throw new BadRequestException('Cette inscription n\'est pas confirmée');
    if (runner.certificateStatus === CertificateStatus.APPROVED) throw new ConflictException('Le certificat est déjà validé');
    if (settings.certificateDeadline && settings.certificateDeadline < new Date()) {
      throw new BadRequestException('La date limite de dépôt du certificat est passée : contactez l\'organisateur');
    }
    if (!file) throw new BadRequestException('Joignez le certificat (PDF, JPG ou PNG)');
    const key = await this.files.save(file.buffer, runner.eventId, runner.id, 'certificate');
    await this.prisma.$transaction(async (tx) => {
      await tx.participant.update({
        where: { id: runner.id },
        data: { certificateStatus: CertificateStatus.PENDING, certificateKey: key, certificateUploadedAt: new Date(), certificateNote: null },
      });
      await addHistory(tx, runner.id, 'certificate_sent', { previous: runner.certificateStatus }, { type: 'customer', id: customer.id });
    });
    return { certificateStatus: CertificateStatus.PENDING };
  }

  /** A file the organizer asks (a FILE question): kept with the runner's answers */
  async uploadAnswerFile(customer: Customer, participantId: string, fieldId: string, file?: Express.Multer.File) {
    const { runner, settings } = await this.ownRunner(customer, participantId);
    const field = fieldsFor((settings?.customFields as unknown as FormField[]) ?? [], runner.raceId).find((f) => f.id === fieldId);
    if (!field || field.type !== 'FILE') throw new NotFoundException('Question introuvable');
    if (runner.status !== ParticipantStatus.CONFIRMED && runner.status !== ParticipantStatus.PENDING_PAYMENT) {
      throw new BadRequestException('Cette inscription n\'est plus active');
    }
    if (!file) throw new BadRequestException('Joignez le fichier (PDF, JPG ou PNG)');
    const key = await this.files.save(file.buffer, runner.eventId, runner.id, `answer-${fieldId}`);
    const values = { ...((runner.customValues as Record<string, unknown>) ?? {}), [fieldId]: key };
    await this.prisma.participant.update({ where: { id: runner.id }, data: { customValues: values as Prisma.InputJsonValue } });
    return { fieldId, sent: true };
  }

  // ─── Transfer ───────────────────────────────────────────────────────────────

  /** The holder names who takes their bib: that person gets a link (e-mail or SMS) */
  async startTransfer(customer: Customer, participantId: string, to: { email?: string; phone?: string }) {
    const { runner, settings } = await this.ownRunner(customer, participantId);
    assertTransferable(runner);
    if (!settings?.transferDeadline || settings.transferDeadline <= new Date()) {
      throw new BadRequestException('Le transfert de dossard n\'est pas (ou plus) possible pour cette course');
    }
    const email = to.email?.trim().toLowerCase() || null;
    const phone = to.phone ? storedPhone(to.phone) : null;
    if (to.phone && !phone) throw new BadRequestException('Numéro du repreneur invalide');
    if (!email && !phone) throw new BadRequestException('Indiquez l\'e-mail ou le téléphone du repreneur');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new BadRequestException('E-mail du repreneur invalide');

    const token = newToken();
    const transfer = await this.prisma.$transaction(async (tx) => {
      // One transfer at a time: a new one replaces the one not finished yet
      await tx.raceTransfer.updateMany({
        where: { participantId: runner.id, status: RaceRequestStatus.PENDING },
        data: { status: RaceRequestStatus.CANCELLED },
      });
      const t = await tx.raceTransfer.create({
        data: {
          participantId: runner.id, tokenHash: hashToken(token), toEmail: email, toPhone: phone,
          fee: settings.transferFee ?? 0, expiresAt: settings.transferDeadline!,
        },
      });
      await addHistory(tx, runner.id, 'transfer_started', { toEmail: email, toPhone: phone }, { type: 'customer', id: customer.id });
      return t;
    });

    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: runner.eventId }, select: { name: true } });
    const link = `${this.notify.site}/courses/transfert/${token}`;
    const holder = `${runner.firstName} ${runner.lastName}`;
    const sent = email
      ? await this.notify.mail(email, `${holder} vous transmet son dossard — ${event.name}`, emailLayout({
          preheader: `Reprenez le dossard de ${holder} pour « ${runner.race.name} ».`,
          eyebrow: 'Transfert de dossard',
          title: 'Un dossard pour vous',
          body:
            p(`<strong>${esc(holder)}</strong> vous transmet son inscription à <strong>${esc(event.name)}</strong> (${esc(runner.race.name)}).`) +
            p(`Remplissez votre fiche coureur${Number(transfer.fee) > 0 ? ' et payez les frais de transfert' : ''} pour la reprendre. Le numéro de dossard ne change pas.`) +
            `<p style="margin:8px 0 24px;"><a href="${esc(link)}" style="font-weight:bold;">Reprendre le dossard</a></p>` +
            note('Si vous n\'attendiez pas ce message, ignorez-le : rien ne change sans votre fiche.'),
          reason: 'Vous recevez cet e-mail parce qu\'un coureur vous a désigné(e) pour reprendre son dossard sur ZAYA.',
        }), emailText('Transfert de dossard', [`${holder} vous transmet son inscription à ${event.name} (${runner.race.name}).`, link]))
      : await this.notify.text(phone!, `ZAYA : ${holder} vous transmet son dossard pour ${event.name}. Reprenez-le ici : ${link}`);
    return { transferId: transfer.id, sentTo: email ?? phone, delivered: sent, expiresAt: transfer.expiresAt };
  }

  async cancelTransfer(customer: Customer, participantId: string) {
    const { runner } = await this.ownRunner(customer, participantId);
    const cancelled = await this.prisma.raceTransfer.updateMany({
      where: { participantId: runner.id, status: RaceRequestStatus.PENDING, OR: [{ paymentId: null }, { payment: { status: { in: ['FAILED', 'CANCELLED'] } } }] },
      data: { status: RaceRequestStatus.CANCELLED },
    });
    if (!cancelled.count) throw new BadRequestException('Aucun transfert à annuler (ou son paiement est en cours)');
    return { cancelled: true };
  }

  private async openTransfer(token: string) {
    const t = await this.prisma.raceTransfer.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { participant: { include: { race: true } }, payment: { select: { status: true } } },
    });
    if (!t || t.status !== RaceRequestStatus.PENDING || t.expiresAt <= new Date()) throw new NotFoundException('Ce lien de transfert n\'est plus valable');
    return t;
  }

  /** What the newcomer sees before signing in: the race, the fee, the deadline */
  async transferInfo(token: string) {
    const t = await this.openTransfer(token);
    const event = await this.prisma.event.findUniqueOrThrow({
      where: { id: t.participant.eventId },
      select: { id: true, name: true, venue: true, city: true, currency: true, feePayer: true, timeZone: true },
    });
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId: event.id } });
    const fee = ticketFeeSplit([{ price: Number(t.fee), quantity: 1 }], event.feePayer, event.currency).buyerPays;
    return {
      event: { id: event.id, name: event.name, venue: event.venue, city: event.city },
      race: { id: t.participant.raceId, name: t.participant.race.name, startAt: t.participant.race.startAt, minAge: t.participant.race.minAge },
      from: `${t.participant.firstName} ${t.participant.lastName.charAt(0)}.`,
      bibNumber: t.participant.bibNumber,
      fee, currency: event.currency, expiresAt: t.expiresAt,
      tshirtSizes: settings?.tshirtSizes ?? [],
      customFields: fieldsFor((settings?.customFields as unknown as FormField[]) ?? [], t.participant.raceId),
      rules: settings?.rules ?? null,
    };
  }

  /** The newcomer, signed in, fills their record and pays the fee (or takes the bib at once) */
  async acceptTransfer(customer: Customer, token: string, input: Omit<RunnerInput, 'raceId'>, pay: PayChoice) {
    const t = await this.openTransfer(token);
    const old = t.participant;
    assertTransferable(old);
    if (t.payment && !['FAILED', 'CANCELLED'].includes(t.payment.status)) throw new ConflictException('Le paiement de ce transfert est déjà en cours');
    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: old.eventId }, select: { id: true, name: true, timeZone: true, currency: true, feePayer: true } });
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId: event.id } });
    const fields = (settings?.customFields as unknown as FormField[]) ?? [];
    const others = await this.prisma.participant.findMany({
      where: { raceId: old.raceId, status: { in: [ParticipantStatus.PENDING_PAYMENT, ParticipantStatus.CONFIRMED] }, id: { not: old.id } },
      select: { id: true, raceId: true, firstName: true, lastName: true, birthDate: true, customValues: true },
    });
    const clean = cleanRunner({ ...input, raceId: old.raceId } as RunnerInput, 'Repreneur', old.race, {
      timeZone: event.timeZone, tshirtSizes: settings?.tshirtSizes ?? [], fields,
      taken: countTaken(fields, others.map((o) => ({ ticketId: o.id, answers: o.customValues }))),
    });
    if (others.some((o) => runnerKey(o) === runnerKey(clean))) {
      throw new ConflictException(`${clean.firstName} ${clean.lastName} est déjà inscrit(e) sur « ${old.race.name} »`);
    }
    const record: NewRunnerRecord = { ...clean, birthDate: clean.birthDate.toISOString().slice(0, 10), customValues: clean.customValues };
    await this.prisma.raceTransfer.update({
      where: { id: t.id },
      data: { newRunner: record as unknown as Prisma.InputJsonValue, newCustomerId: customer.id },
    });

    if (Number(t.fee) <= 0) {
      const done = await this.prisma.$transaction((tx) => applyTransfer(tx, t.id, { type: 'customer', id: customer.id }));
      await this.requestDone({ kind: 'transfer', ...done });
      return { status: 'DONE', participantId: done.newId, bibNumber: old.bibNumber };
    }
    return this.payFee(customer, event, Number(t.fee), pay, (tx, paymentId) =>
      tx.raceTransfer.update({ where: { id: t.id }, data: { paymentId } }).then(() => undefined));
  }

  // ─── Deferral ───────────────────────────────────────────────────────────────

  /** Deferral with its proof: the place is freed once the fee is paid (or at once) */
  async requestDeferral(customer: Customer, participantId: string, reason: string, pay: PayChoice, file?: Express.Multer.File) {
    const { runner, settings } = await this.ownRunner(customer, participantId);
    assertTransferable(runner);
    if (!settings?.deferralDeadline || settings.deferralDeadline <= new Date()) {
      throw new BadRequestException('Le report n\'est pas (ou plus) possible pour cette course');
    }
    if (!DEFERRAL_REASONS[reason]) throw new BadRequestException('Motif du report : blessure, raison médicale ou grossesse');
    if (!file) throw new BadRequestException('Joignez un justificatif (PDF, JPG ou PNG)');
    const existing = await this.prisma.raceDeferral.findUnique({ where: { participantId: runner.id }, include: { payment: { select: { status: true } } } });
    if (existing?.status === RaceRequestStatus.DONE) throw new ConflictException('Cette inscription est déjà reportée');
    if (existing?.payment && !['FAILED', 'CANCELLED'].includes(existing.payment.status)) throw new ConflictException('Le paiement de ce report est déjà en cours');

    const proofKey = await this.files.save(file.buffer, runner.eventId, runner.id, 'deferral');
    const fee = Number(settings.deferralFee ?? 0);
    const deferral = await this.prisma.raceDeferral.upsert({
      where: { participantId: runner.id },
      create: { participantId: runner.id, reason, proofKey, fee },
      update: { reason, proofKey, fee, status: RaceRequestStatus.PENDING, paymentId: null },
    });
    await this.prisma.participantHistory.create({
      data: { participantId: runner.id, action: 'deferral_requested', data: { reason }, actorType: 'customer', actorId: customer.id },
    });
    if (fee <= 0) {
      const done = await this.prisma.$transaction((tx) => applyDeferral(tx, deferral.id, { type: 'customer', id: customer.id }));
      await this.requestDone({ kind: 'deferral', ...done });
      return { status: 'DONE' };
    }
    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: runner.eventId }, select: { id: true, name: true, currency: true, feePayer: true } });
    return this.payFee(customer, event, fee, pay, (tx, paymentId) =>
      tx.raceDeferral.update({ where: { id: deferral.id }, data: { paymentId } }).then(() => undefined));
  }

  /** A transfer or deferral fee through FlexPay, as an order (ZAYA's 9 % as on the event's sales) */
  private async payFee(
    customer: Customer,
    event: { id: string; name: string; currency: string; feePayer: string },
    fee: number,
    pay: PayChoice,
    link: (tx: Prisma.TransactionClient, paymentId: string) => Promise<void>,
  ) {
    if (pay.paymentMethod !== 'mobile_money' && pay.paymentMethod !== 'card') {
      throw new BadRequestException('Choisissez le moyen de paiement des frais : mobile money ou carte');
    }
    const payerPhone = pay.payerPhone ? normalizeDrcPhone(pay.payerPhone) : null;
    if (pay.payerPhone && !payerPhone) throw new BadRequestException('Numéro mobile money invalide : utilisez 081…, 089…, 099… ou +243…');
    const split = ticketFeeSplit([{ price: fee, quantity: 1 }], event.feePayer, event.currency);
    const name = [customer.firstName, customer.lastName].filter(Boolean).join(' ').trim() || 'Coureur ZAYA';
    const started = await this.payments.initiateRaceOrder({
      eventId: event.id,
      eventName: event.name,
      holder: { name, email: customer.email ?? '', phone: customer.phone },
      payerPhone: payerPhone ?? undefined,
      paymentMethod: pay.paymentMethod,
      amount: split.buyerPays,
      ticketAmount: split.listed,
      feeAmount: split.fee,
      feePayer: event.feePayer,
      netAmount: roundMoney(split.organizerGets, event.currency),
      currency: event.currency,
      createRunners: (tx, payment) => link(tx, payment.id),
    });
    return { ...started, status: 'PENDING', amount: split.buyerPays, currency: event.currency };
  }

  // ─── Waiting list ───────────────────────────────────────────────────────────

  async joinWaitlist(customer: Customer, raceId: string) {
    const race = await this.prisma.race.findUnique({
      where: { id: raceId },
      include: { priceTiers: true, event: { select: { type: true, status: true, hiddenAt: true } } },
    });
    if (!race || race.event.type !== EventType.RACE || race.event.status !== 'PUBLISHED' || race.event.hiddenAt) throw new NotFoundException('Épreuve introuvable');
    const now = new Date();
    if (race.startAt <= now || !activeTier(race.priceTiers.map((t) => ({ ...t, amount: Number(t.amount) })), now)) {
      throw new BadRequestException('Les inscriptions à cette épreuve ne sont pas ouvertes');
    }
    if (race.availableCount > 0) throw new BadRequestException('Il reste des places : inscrivez-vous directement');
    const existing = await this.prisma.raceWaitlistEntry.findUnique({ where: { raceId_customerId: { raceId, customerId: customer.id } } });
    if (existing && (existing.status === WaitlistStatus.WAITING || existing.status === WaitlistStatus.INVITED)) {
      throw new ConflictException('Vous êtes déjà sur la liste d\'attente de cette épreuve');
    }
    const entry = existing
      ? await this.prisma.raceWaitlistEntry.update({
          where: { id: existing.id },
          data: { status: WaitlistStatus.WAITING, createdAt: now, invitedAt: null, inviteExpiresAt: null, inviteTokenHash: null, notifiedAt: null },
        })
      : await this.prisma.raceWaitlistEntry.create({ data: { raceId, customerId: customer.id } });
    const position = await this.prisma.raceWaitlistEntry.count({ where: { raceId, status: WaitlistStatus.WAITING, createdAt: { lte: entry.createdAt } } });
    return { status: entry.status, position };
  }

  async leaveWaitlist(customer: Customer, raceId: string) {
    const entry = await this.prisma.raceWaitlistEntry.findUnique({ where: { raceId_customerId: { raceId, customerId: customer.id } } });
    if (!entry || (entry.status !== WaitlistStatus.WAITING && entry.status !== WaitlistStatus.INVITED)) throw new NotFoundException('Vous n\'êtes pas sur cette liste d\'attente');
    await this.prisma.$transaction(async (tx) => {
      // An invitation given up passes its place to the next one at once
      if (entry.status === WaitlistStatus.INVITED) await expireInvitation(tx, entry.id);
      await tx.raceWaitlistEntry.update({ where: { id: entry.id }, data: { status: WaitlistStatus.LEFT } });
    });
    return { left: true };
  }

  /** The invitation link: which race, until when (the registration form then uses it) */
  async waitlistInvitation(token: string) {
    const entry = await this.prisma.raceWaitlistEntry.findUnique({
      where: { inviteTokenHash: hashToken(token) },
      include: { race: { select: { id: true, name: true, eventId: true } } },
    });
    if (!entry || entry.status !== WaitlistStatus.INVITED || !entry.inviteExpiresAt || entry.inviteExpiresAt <= new Date()) {
      throw new NotFoundException('Cette invitation a expiré ou a déjà servi');
    }
    return { eventId: entry.race.eventId, race: { id: entry.race.id, name: entry.race.name }, expiresAt: entry.inviteExpiresAt };
  }

  /**
   * Every minute: invitations to send (a place was freed for them) and invitations past their
   * 48 hours (the place goes to the next account, or back on sale)
   */
  @Cron('* * * * *')
  async sweepWaitlist() {
    const expired = await this.prisma.raceWaitlistEntry.findMany({
      where: { status: WaitlistStatus.INVITED, inviteExpiresAt: { lt: new Date() } },
      select: { id: true },
      take: 100,
    });
    for (const e of expired) {
      await this.prisma.$transaction((tx) => expireInvitation(tx, e.id)).catch((err) =>
        this.logger.error(`Waiting-list invitation ${e.id} not expired: ${err.message}`));
    }

    const toSend = await this.prisma.raceWaitlistEntry.findMany({
      where: { status: WaitlistStatus.INVITED, notifiedAt: null },
      include: { customer: true, race: { select: { name: true, eventId: true, event: { select: { name: true, timeZone: true } } } } },
      take: 50,
    });
    for (const e of toSend) {
      const token = newToken();
      // Claimed before sending: a second sweep never sends the same invitation twice
      const claimed = await this.prisma.raceWaitlistEntry.updateMany({
        where: { id: e.id, status: WaitlistStatus.INVITED, notifiedAt: null },
        data: { notifiedAt: new Date(), inviteTokenHash: hashToken(token) },
      });
      if (!claimed.count) continue;
      const link = `${this.notify.site}/courses/${e.race.eventId}?attente=${token}`;
      const until = e.inviteExpiresAt!.toLocaleString('fr-FR', { timeZone: e.race.event.timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      const subject = `Une place pour « ${e.race.name} » — ${e.race.event.name}`;
      const mailed = e.customer.email && await this.notify.mail(e.customer.email, subject, emailLayout({
        preheader: `Elle vous est réservée jusqu'au ${until}.`,
        eyebrow: 'Liste d\'attente',
        title: 'Une place s\'est libérée',
        body:
          p(`Une place s'est libérée sur <strong>${esc(e.race.name)}</strong> (${esc(e.race.event.name)}). Elle vous est réservée jusqu'au <strong>${esc(until)}</strong>.`) +
          `<p style="margin:8px 0 24px;"><a href="${esc(link)}" style="font-weight:bold;">M'inscrire</a></p>` +
          note('Passé ce délai, elle sera proposée à la personne suivante de la liste.'),
        reason: 'Vous recevez cet e-mail parce que vous êtes sur la liste d\'attente de cette course sur ZAYA.',
      }), emailText(subject, [`Une place vous est réservée jusqu'au ${until} :`, link]));
      if (!mailed) await this.notify.text(e.customer.phone, `ZAYA : une place s'est libérée sur ${e.race.name} (${e.race.event.name}), réservée pour vous jusqu'au ${until}. Inscrivez-vous : ${link}`);
    }
  }

  // ─── Certificate reminders ──────────────────────────────────────────────────

  /**
   * Every morning (08:00 UTC, 09:00 in Kinshasa): runners whose certificate is still missing or
   * refused are reminded 14 and 7 days before the deadline, once each
   */
  @Cron('0 8 * * *')
  async remindCertificates(now = new Date()) {
    const events = await this.prisma.raceSettings.findMany({
      where: { certificateRequired: true, certificateDeadline: { gt: now } },
      select: { eventId: true, certificateDeadline: true, event: { select: { name: true, status: true, timeZone: true } } },
    });
    let sent = 0;
    for (const s of events) {
      if (s.event.status !== 'PUBLISHED') continue;
      const days = Math.ceil((s.certificateDeadline!.getTime() - now.getTime()) / 86_400_000);
      if (!REMINDER_DAYS.includes(days)) continue;
      const runners = await this.prisma.participant.findMany({
        where: {
          eventId: s.eventId, status: ParticipantStatus.CONFIRMED,
          certificateStatus: { in: [CertificateStatus.TO_PROVIDE, CertificateStatus.REJECTED] },
          history: { none: { action: 'certificate_reminder', data: { path: ['days'], equals: days } } },
        },
        include: { race: { select: { name: true } } },
      });
      const deadline = s.certificateDeadline!.toLocaleDateString('fr-FR', { timeZone: s.event.timeZone, day: 'numeric', month: 'long', year: 'numeric' });
      for (const r of runners) {
        const ok = await this.notify.mail(r.email, `Certificat médical à déposer avant le ${deadline} — ${s.event.name}`, emailLayout({
          preheader: `Plus que ${days} jours pour déposer votre certificat médical.`,
          eyebrow: 'Certificat médical',
          title: `Bonjour ${r.firstName}`,
          body:
            p(`Votre certificat médical pour <strong>${esc(r.race.name)}</strong> (dossard n° ${r.bibNumber}) ${r.certificateStatus === CertificateStatus.REJECTED ? 'a été refusé' : 'n\'a pas encore été déposé'}.`) +
            details([['Date limite', esc(deadline)], ...(r.certificateNote ? [['Motif du refus', esc(r.certificateNote)] as [string, string]] : [])]) +
            p('Déposez-le dans « Mes inscriptions » : sans certificat validé, le dossard ne peut pas être remis.'),
          reason: 'Vous recevez cet e-mail parce que vous êtes inscrit(e) à cette course sur ZAYA.',
        }), emailText('Certificat médical', [`Déposez votre certificat avant le ${deadline} dans « Mes inscriptions » sur ${this.notify.site}.`]));
        if (ok) {
          await this.prisma.participantHistory.create({ data: { participantId: r.id, action: 'certificate_reminder', data: { days }, actorType: 'system' } });
          sent++;
        }
      }
    }
    if (sent) this.logger.log(`Certificate reminders sent: ${sent}`);
    return sent;
  }

  // ─── Notices ────────────────────────────────────────────────────────────────

  /** A transfer or deferral just applied: the runners concerned are told */
  async requestDone(job: RequestDoneJob) {
    if (job.kind === 'transfer') {
      const [old, fresh] = await Promise.all([
        this.prisma.participant.findUnique({ where: { id: job.oldId! }, include: { race: { select: { name: true } } } }),
        this.prisma.participant.findUnique({ where: { id: job.newId! }, include: { race: { select: { name: true } } } }),
      ]);
      if (!old || !fresh) return;
      const event = await this.prisma.event.findUniqueOrThrow({ where: { id: fresh.eventId }, select: { name: true } });
      await this.notify.mail(old.email, `Votre dossard est transmis — ${event.name}`, emailLayout({
        preheader: `${fresh.firstName} ${fresh.lastName} a repris votre dossard.`,
        eyebrow: 'Transfert de dossard',
        title: `Bonjour ${old.firstName}`,
        body: p(`<strong>${esc(fresh.firstName)} ${esc(fresh.lastName)}</strong> a repris votre dossard n° ${fresh.bibNumber} pour « ${esc(fresh.race.name)} ». Votre QR de retrait n'est plus valable.`),
        reason: 'Vous recevez cet e-mail parce que vous avez transmis votre dossard sur ZAYA.',
      }), emailText('Dossard transmis', [`${fresh.firstName} ${fresh.lastName} a repris votre dossard n° ${fresh.bibNumber}.`]));
      return;
    }
    const r = await this.prisma.participant.findUnique({ where: { id: job.participantId! }, include: { race: { select: { name: true } } } });
    if (!r) return;
    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: r.eventId }, select: { name: true } });
    await this.notify.mail(r.email, `Inscription reportée — ${event.name}`, emailLayout({
      preheader: 'Votre report est enregistré.',
      eyebrow: 'Report',
      title: `Bonjour ${r.firstName}`,
      body: p(`Votre inscription à « ${esc(r.race.name)} » est reportée. Votre place et votre dossard sont libérés pour cette édition.`),
      reason: 'Vous recevez cet e-mail parce que vous avez demandé le report de votre inscription sur ZAYA.',
    }), emailText('Inscription reportée', [`Votre inscription à ${r.race.name} est reportée.`]));
  }
}
