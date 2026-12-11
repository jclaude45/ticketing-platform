import { WhatsappService } from '../common/whatsapp/whatsapp.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { CertificateStatus, EventType, ParticipantStatus, Prisma, Role, WaitlistStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { emailLayout, emailText, esc, p } from '../common/email/layout';
import { FormField } from '../invitations/guest-form';
import { addHistory } from './race-history';
import { freeRacePlaces } from './race-waitlist';
import { PrivateFilesService } from './private-files';
import { RaceNotifier } from './race-notifier';
import { RegistrationsService, RunnerChannel } from './registrations.service';
import { RACE_QUEUE_TOKEN, RaceJob, ConfirmationJob } from './race-queue';
import { SmsService } from '../common/sms/sms.service';
import { SubscriptionService } from '../subscription/subscription.service';
import type { Queue } from 'bullmq';

/** The date field of each way a runner gets their confirmation */
const CONFIRM_FIELD = { sms: 'confirmSmsAt', email: 'confirmEmailAt', whatsapp: 'confirmWhatsappAt' } as const;

export interface RunnerFilters {
  raceId?: string;
  status?: ParticipantStatus;
  certificate?: CertificateStatus;
  /** 'yes': bib handed over, 'no': not yet */
  pickedUp?: 'yes' | 'no';
  /** Runners who did not get their confirmation this way yet */
  missing?: 'sms' | 'email' | 'whatsapp';
  q?: string;
  page?: number;
  limit?: number;
}

/** Organizer: the runners of a « Course », their records, certificates, the timing export and figures */
@Injectable()
export class OrganizerRunnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: PrivateFilesService,
    private readonly notify: RaceNotifier,
    private readonly registrations: RegistrationsService,
    private readonly sms: SmsService,
    private readonly subscriptions: SubscriptionService,
    @Optional() @Inject(RACE_QUEUE_TOKEN) private readonly queue?: Queue,
    @Optional() private readonly whatsapp?: WhatsappService,
  ) {}

  private async assertEvent(eventId: string, userId: string, role: Role) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, name: true, organizerId: true, type: true, currency: true, timeZone: true } });
    if (!event) throw new NotFoundException('Événement introuvable');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN && event.organizerId !== userId) throw new ForbiddenException('Accès refusé');
    if (event.type !== EventType.RACE) throw new BadRequestException('Cet événement n\'est pas une course');
    return event;
  }

  private async runnerOf(eventId: string, participantId: string) {
    const r = await this.prisma.participant.findFirst({ where: { id: participantId, eventId }, include: { race: true } });
    if (!r) throw new NotFoundException('Coureur introuvable');
    return r;
  }

  /** Sends a runner their confirmation again, this way: what happened */
  async notifyRunner(eventId: string, participantId: string, userId: string, role: Role, channel: RunnerChannel, consent = false) {
    await this.assertEvent(eventId, userId, role);
    const r = await this.runnerOf(eventId, participantId);
    if (r.status !== ParticipantStatus.CONFIRMED || r.bibNumber == null) throw new BadRequestException('Seul un coureur confirmé avec un dossard reçoit sa confirmation');
    if (channel === 'sms' && !this.sms.enabled) throw new BadRequestException('Les SMS ne sont pas configurés');
    if (channel === 'email' && !r.email?.trim()) throw new BadRequestException('Ce coureur n’a pas d’adresse e-mail');
    // The organizer asked the runner in person (registration on the ground): their number agrees
    if (channel === 'whatsapp' && consent) await this.whatsapp?.optIn(r.phone, 'organizer');
    const outcome = (await this.registrations.sendConfirmations([r.id], [channel]))[channel];
    if (outcome.sent) return { sent: true };
    if (channel === 'whatsapp') {
      return { sent: false, message: 'Pas envoyé sur WhatsApp : ce numéro n’a pas accepté WhatsApp, ou le message attend la validation de Meta (il partira alors tout seul).' };
    }
    throw new BadRequestException(`Pas envoyé : ${outcome.error ?? 'erreur inattendue'}`);
  }

  /**
   * Sends the confirmation to the confirmed runners who did not get it yet, on one way or on
   * each way they miss (« all »), of one race or all, in the background (SMS a second apart):
   * how many messages are on their way, by way
   */
  async notifyMissing(eventId: string, userId: string, role: Role, channel: RunnerChannel | 'all', raceId?: string) {
    await this.assertEvent(eventId, userId, role);
    const channels: RunnerChannel[] = channel === 'all'
      ? (['sms', 'email', 'whatsapp'] as RunnerChannel[]).filter((c) => c !== 'sms' || this.sms.enabled)
      : [channel];
    if (channel === 'sms' && !this.sms.enabled) throw new BadRequestException('Les SMS ne sont pas configurés');
    const queued: Partial<Record<RunnerChannel, number>> = {};
    // WhatsApp only reaches the numbers that accepted it
    const whatsappPhones = channels.includes('whatsapp') ? await this.whatsappPhones() : [];
    for (const c of channels) {
      const runners = await this.prisma.participant.findMany({
        where: {
          eventId, status: ParticipantStatus.CONFIRMED, bibNumber: { not: null }, [CONFIRM_FIELD[c]]: null,
          ...(raceId && { raceId }),
          ...(c === 'email' && { email: { not: '' } }),
          ...(c === 'whatsapp' && { phone: { in: whatsappPhones } }),
        },
        select: { id: true },
        orderBy: { bibNumber: 'asc' },
      });
      queued[c] = runners.length;
      if (!runners.length) continue;
      const job: ConfirmationJob = { participantIds: runners.map((r) => r.id), channels: [c] };
      if (this.queue) {
        await this.queue.add(RaceJob.CONFIRMATION, job, { attempts: 1, removeOnComplete: true, removeOnFail: 100 });
      } else {
        void this.registrations.sendConfirmations(job.participantIds, job.channels);
      }
    }
    return { queued };
  }

  /** Numbers that accepted WhatsApp and did not opt out since */
  private async whatsappPhones() {
    const contacts = await this.prisma.whatsappContact.findMany({ where: { optedInAt: { not: null } }, select: { phone: true, optedInAt: true, optedOutAt: true } });
    return contacts.filter((c) => !c.optedOutAt || c.optedOutAt < c.optedInAt!).map((c) => c.phone);
  }

  /** A message of the organizer to one runner, by SMS (paid plans, as SMS campaigns) */
  async smsRunner(eventId: string, participantId: string, userId: string, role: Role, message: string) {
    const event = await this.assertEvent(eventId, userId, role);
    const r = await this.runnerOf(eventId, participantId);
    if (!this.sms.enabled) throw new BadRequestException('Les SMS ne sont pas configurés');
    const { plan } = await this.subscriptions.getEffectivePlan(event.organizerId);
    if (plan.code === 'FREE') throw new ForbiddenException('Les SMS aux coureurs sont réservés aux forfaits payants.');
    try {
      await this.sms.send(`+${r.phone.replace(/^\+/, '')}`, message);
    } catch (err) {
      throw new BadRequestException(`SMS pas envoyé : ${(err as Error).message}`);
    }
    return { sent: true };
  }

  async list(eventId: string, userId: string, role: Role, f: RunnerFilters) {
    await this.assertEvent(eventId, userId, role);
    const page = Math.max(1, Number(f.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(f.limit) || 50));
    const q = f.q?.trim();
    const bib = q && /^\d+$/.test(q) ? Number(q) : null;
    const where: Prisma.ParticipantWhereInput = {
      eventId,
      ...(f.raceId && { raceId: f.raceId }),
      // By default the runners who hold (or wait for) a place
      status: f.status ?? { in: [ParticipantStatus.CONFIRMED, ParticipantStatus.PENDING_PAYMENT] },
      ...(f.certificate && { certificateStatus: f.certificate }),
      ...(f.pickedUp === 'yes' && { checkedInAt: { not: null } }),
      ...(f.pickedUp === 'no' && { checkedInAt: null }),
      ...(f.missing && CONFIRM_FIELD[f.missing] && { status: ParticipantStatus.CONFIRMED, [CONFIRM_FIELD[f.missing]]: null }),
      ...(q && {
        OR: [
          ...(bib !== null ? [{ bibNumber: bib }] : []),
          { firstName: { contains: q, mode: 'insensitive' as const } },
          { lastName: { contains: q, mode: 'insensitive' as const } },
          { email: { contains: q, mode: 'insensitive' as const } },
          { phone: { contains: q.replace(/\D/g, '') || q } },
          { club: { contains: q, mode: 'insensitive' as const } },
        ],
      }),
    };
    const whatsapp = new Set(await this.whatsappPhones());
    const [rows, total] = await Promise.all([
      this.prisma.participant.findMany({
        where,
        include: { race: { select: { name: true } } },
        orderBy: [{ bibNumber: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.participant.count({ where }),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id, bibNumber: r.bibNumber, firstName: r.firstName, lastName: r.lastName, sex: r.sex,
        birthDate: r.birthDate, nationality: r.nationality, club: r.club, phone: r.phone, email: r.email,
        tshirtSize: r.tshirtSize, race: { id: r.raceId, name: r.race.name }, status: r.status,
        certificateStatus: r.certificateStatus, checkedInAt: r.checkedInAt, orderRef: r.orderRef,
        confirmSmsAt: r.confirmSmsAt, confirmEmailAt: r.confirmEmailAt, confirmWhatsappAt: r.confirmWhatsappAt,
        whatsappAccepted: whatsapp.has(r.phone),
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** A runner's record with its history, transfers, deferral and refund */
  async detail(eventId: string, participantId: string, userId: string, role: Role) {
    await this.assertEvent(eventId, userId, role);
    const r = await this.prisma.participant.findFirst({
      where: { id: participantId, eventId },
      include: {
        race: { select: { id: true, name: true, bibStart: true, bibEnd: true } },
        history: { orderBy: { createdAt: 'asc' } },
        transfers: { select: { id: true, status: true, toEmail: true, toPhone: true, fee: true, createdAt: true, completedAt: true, newParticipantId: true } },
        deferral: { select: { reason: true, status: true, fee: true, createdAt: true, completedAt: true } },
        refund: { select: { amount: true, currency: true, status: true, requestedAt: true, paidAt: true } },
        payment: { select: { reference: true, status: true, paymentMethod: true, holderName: true, holderPhone: true } },
      },
    });
    if (!r) throw new NotFoundException('Coureur introuvable');
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId }, select: { customFields: true } });
    const fields = (settings?.customFields as unknown as FormField[]) ?? [];
    const { certificateKey, ...rest } = r;
    return {
      ...rest,
      price: Number(r.price),
      hasCertificate: !!certificateKey,
      hasDeferralProof: !!r.deferral,
      // WhatsApp reaches them only if their number accepted it
      whatsappAccepted: (await this.whatsappPhones()).includes(r.phone),
      // Answers with their question; files are read through the files route
      answers: fields.map((f) => ({ id: f.id, label: f.label, type: f.type, value: (r.customValues as Record<string, unknown> | null)?.[f.id] ?? null }))
        .filter((a) => a.value !== null)
        .map((a) => (a.type === 'FILE' ? { ...a, value: 'file' } : a.type === 'CHOICE' ? { ...a, value: fields.find((f) => f.id === a.id)?.options?.find((o) => o.id === a.value)?.label ?? a.value } : a)),
    };
  }

  /** Changes the bib by hand (in the race's range, never twice) or cancels the runner */
  async update(eventId: string, participantId: string, userId: string, role: Role, dto: { bibNumber?: number; status?: string }) {
    await this.assertEvent(eventId, userId, role);
    const r = await this.runnerOf(eventId, participantId);
    const actor = { type: 'organizer' as const, id: userId };

    if (dto.bibNumber !== undefined) {
      if (r.status !== ParticipantStatus.CONFIRMED) throw new BadRequestException('Seul un coureur confirmé a un dossard');
      if (!Number.isInteger(dto.bibNumber) || dto.bibNumber < r.race.bibStart || dto.bibNumber > r.race.bibEnd) {
        throw new BadRequestException(`Dossard hors de la plage de « ${r.race.name} » (${r.race.bibStart}–${r.race.bibEnd})`);
      }
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.participant.update({ where: { id: r.id }, data: { bibNumber: dto.bibNumber } });
          await addHistory(tx, r.id, 'bib_changed', { from: r.bibNumber, to: dto.bibNumber }, actor);
        });
      } catch (err) {
        if ((err as any)?.code === 'P2002') throw new ConflictException(`Le dossard ${dto.bibNumber} est déjà attribué sur « ${r.race.name} »`);
        throw err;
      }
    }

    if (dto.status !== undefined) {
      if (dto.status !== ParticipantStatus.CANCELLED) throw new BadRequestException('Seule l\'annulation se fait ici ; le transfert, le report et le remboursement ont leur propre parcours');
      if (r.status !== ParticipantStatus.CONFIRMED) throw new BadRequestException('Seul un coureur confirmé peut être annulé');
      await this.prisma.$transaction(async (tx) => {
        const cancelled = await tx.participant.updateMany({ where: { id: r.id, status: ParticipantStatus.CONFIRMED }, data: { status: ParticipantStatus.CANCELLED, bibNumber: null } });
        if (!cancelled.count) throw new ConflictException('Ce coureur vient de changer : rechargez sa fiche');
        await freeRacePlaces(tx, r.raceId, 1);
        await addHistory(tx, r.id, 'cancelled', { bibNumber: r.bibNumber }, actor);
      });
    }
    return this.detail(eventId, participantId, userId, role);
  }

  /** Validates the certificate, or refuses it with a reason the runner reads (and may send another) */
  async reviewCertificate(eventId: string, participantId: string, userId: string, role: Role, decision: string, reason?: string) {
    const event = await this.assertEvent(eventId, userId, role);
    const r = await this.runnerOf(eventId, participantId);
    if (r.certificateStatus !== CertificateStatus.PENDING || !r.certificateKey) throw new BadRequestException('Aucun certificat en attente pour ce coureur');
    if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new BadRequestException('Décision : APPROVED ou REJECTED');
    const note = reason?.trim() || null;
    if (decision === 'REJECTED' && !note) throw new BadRequestException('Indiquez le motif du refus : le coureur le lira');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.participant.updateMany({
        where: { id: r.id, certificateStatus: CertificateStatus.PENDING, certificateKey: r.certificateKey },
        data: { certificateStatus: decision, certificateNote: decision === 'REJECTED' ? note : null },
      });
      if (!done.count) throw new ConflictException('Le certificat vient de changer : rechargez la fiche');
      await addHistory(tx, r.id, decision === 'APPROVED' ? 'certificate_approved' : 'certificate_rejected', { reason: note }, { type: 'organizer', id: userId });
    });
    if (decision === 'REJECTED') {
      await this.notify.mail(r.email, `Certificat médical refusé — ${event.name}`, emailLayout({
        preheader: 'Déposez un nouveau certificat dans « Mes inscriptions ».',
        eyebrow: 'Certificat médical',
        title: `Bonjour ${r.firstName}`,
        body:
          p(`Votre certificat médical pour « ${esc(r.race.name)} » a été refusé par l'organisateur :`) +
          p(`<em>${esc(note)}</em>`) +
          p('Déposez un nouveau certificat dans « Mes inscriptions » : sans certificat validé, le dossard ne peut pas être remis.'),
        reason: 'Vous recevez cet e-mail parce que vous êtes inscrit(e) à cette course sur ZAYA.',
      }), emailText('Certificat refusé', [`Motif : ${note}`, 'Déposez un nouveau certificat dans « Mes inscriptions ».']));
    }
    return { certificateStatus: decision };
  }

  /** A runner's private file: certificate, deferral proof, or the file of a question */
  async file(eventId: string, participantId: string, userId: string, role: Role, kind: string) {
    await this.assertEvent(eventId, userId, role);
    const r = await this.prisma.participant.findFirst({ where: { id: participantId, eventId }, include: { deferral: { select: { proofKey: true } } } });
    if (!r) throw new NotFoundException('Coureur introuvable');
    const key = kind === 'certificate'
      ? r.certificateKey
      : kind === 'deferral'
        ? r.deferral?.proofKey
        : kind.startsWith('answer-') ? (r.customValues as Record<string, unknown> | null)?.[kind.slice(7)] : null;
    if (typeof key !== 'string') throw new NotFoundException('Fichier introuvable');
    const { buffer, mime } = await this.files.read(key);
    return { buffer, mime, name: `${r.lastName}-${r.firstName}-${kind}.${key.split('.').pop()}`.replace(/[^\w.-]+/g, '_') };
  }

  /**
   * Timing export: one line per runner holding a bib. UTF-8 with BOM and « ; » so Excel (French
   * settings) opens it with its accents and columns.
   */
  async timingCsv(eventId: string, userId: string, role: Role) {
    const event = await this.assertEvent(eventId, userId, role);
    const rows = await this.prisma.participant.findMany({
      where: { eventId, status: ParticipantStatus.CONFIRMED, bibNumber: { not: null } },
      include: { race: { select: { name: true } } },
      orderBy: [{ race: { startAt: 'asc' } }, { bibNumber: 'asc' }],
    });
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      // A value read as a formula by Excel is written as text
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = [
      ['Dossard', 'Nom', 'Prénom', 'Sexe', 'Date de naissance', 'Nationalité', 'Club', 'Épreuve'],
      ...rows.map((r) => [r.bibNumber, r.lastName, r.firstName, r.sex, r.birthDate.toISOString().slice(0, 10), r.nationality, r.club, r.race.name]),
    ].map((l) => l.map(cell).join(';'));
    const name = `chronometrage-${event.name}`.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
    return { content: '\uFEFF' + lines.join('\r\n') + '\r\n', fileName: `${name}.csv` };
  }

  /** Race dashboard: runners against the quota, takings, certificates to check, bibs handed over */
  async dashboard(eventId: string, userId: string, role: Role) {
    const event = await this.assertEvent(eventId, userId, role);
    const [races, byStatus, certificates, pickedUp, waiting, takings, refunded] = await Promise.all([
      this.prisma.race.findMany({ where: { eventId }, orderBy: [{ position: 'asc' }, { startAt: 'asc' }], select: { id: true, name: true, capacity: true, availableCount: true, waitlistHeld: true } }),
      this.prisma.participant.groupBy({ by: ['raceId', 'status'], where: { eventId }, _count: { _all: true } }),
      this.prisma.participant.groupBy({ by: ['certificateStatus'], where: { eventId, status: ParticipantStatus.CONFIRMED }, _count: { _all: true } }),
      this.prisma.participant.groupBy({ by: ['raceId'], where: { eventId, status: ParticipantStatus.CONFIRMED, checkedInAt: { not: null } }, _count: { _all: true } }),
      this.prisma.raceWaitlistEntry.groupBy({ by: ['raceId'], where: { race: { eventId }, status: { in: [WaitlistStatus.WAITING, WaitlistStatus.INVITED] } }, _count: { _all: true } }),
      this.prisma.payment.aggregate({ where: { eventId, status: 'COMPLETED' }, _sum: { amount: true, netAmount: true } }),
      this.prisma.refund.aggregate({ where: { eventId, participantId: { not: null } }, _sum: { amount: true } }),
    ]);
    const count = (raceId: string, status: ParticipantStatus) => byStatus.find((g) => g.raceId === raceId && g.status === status)?._count._all ?? 0;
    return {
      currency: event.currency,
      races: races.map((r) => ({
        id: r.id, name: r.name, capacity: r.capacity,
        confirmed: count(r.id, ParticipantStatus.CONFIRMED),
        pendingPayment: count(r.id, ParticipantStatus.PENDING_PAYMENT),
        deferred: count(r.id, ParticipantStatus.DEFERRED),
        available: r.availableCount,
        heldForWaitlist: r.waitlistHeld,
        waitlist: waiting.find((w) => w.raceId === r.id)?._count._all ?? 0,
        pickedUp: pickedUp.find((g) => g.raceId === r.id)?._count._all ?? 0,
      })),
      certificates: Object.fromEntries(certificates.map((c) => [c.certificateStatus, c._count._all])),
      // Paid orders (registrations and fees) less the runners refunded one by one
      takings: {
        gross: Number(takings._sum.amount ?? 0),
        net: Number(takings._sum.netAmount ?? 0) - Number(refunded._sum.amount ?? 0),
        refundedRunners: Number(refunded._sum.amount ?? 0),
      },
    };
  }
}
