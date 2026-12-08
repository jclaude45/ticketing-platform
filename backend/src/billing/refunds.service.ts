import { details, emailLayout, emailText, esc, note, p } from '../common/email/layout';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { logTicketAction } from '../audit/ticket-history';
import { buyerUnitPrice } from './pricing';
import { freeRacePlaces } from '../races/race-waitlist';
import { addHistory } from '../races/race-history';

const money = (n: number, cur: string) =>
  `${n.toLocaleString('fr-FR', { minimumFractionDigits: cur === 'CDF' || Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} ${cur}`;

/**
 * Refund of an online order, in full: the organizer asks for it from the dashboard, the
 * tickets are cancelled and the shop items put back in stock at once, then the ZAYA team
 * transfers the money to the buyer and records it. ZAYA's 9 % on the order stays due (CGV).
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);
  private readonly mailer: nodemailer.Transporter | null = null;

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {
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

  private async assertOwner(eventId: string, userId: string, role: Role) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, name: true, organizerId: true, status: true } });
    if (!event) throw new NotFoundException('Événement introuvable');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN && event.organizerId !== userId) throw new ForbiddenException('Accès refusé');
    return event;
  }

  /** Online orders of an event, newest first, with their refund */
  async orders(eventId: string, userId: string, role: Role) {
    await this.assertOwner(eventId, userId, role);
    const payments = await this.prisma.payment.findMany({
      where: { eventId, status: { in: ['COMPLETED', 'REFUNDED', 'PROCESSING'] } },
      orderBy: { createdAt: 'desc' },
      include: { refunds: true, merchOrder: { select: { code: true, status: true, items: { select: { quantity: true } } } } },
    });
    return payments.map((p) => {
      // The order's own refund; a race order may also have runners refunded one by one
      const whole = p.refunds.find((r) => !r.participantId);
      const runners = p.refunds.filter((r) => r.participantId);
      return {
      id: p.id,
      reference: p.reference,
      date: p.createdAt,
      holderName: p.holderName,
      holderEmail: p.holderEmail,
      holderPhone: p.holderPhone,
      paymentMethod: p.paymentMethod,
      amount: Number(p.amount),
      fee: Number(p.feeAmount),
      net: p.netAmount !== null ? Number(p.netAmount) : Number(p.amount),
      currency: p.currency,
      status: p.status,
      tickets: ((p.ticketsData ?? []) as any[]).length,
      items: p.merchOrder?.items.reduce((n, i) => n + i.quantity, 0) ?? 0,
      merchCode: p.merchOrder?.code ?? null,
      refund: whole
        ? { status: whole.status, amount: Number(whole.amount), requestedAt: whole.requestedAt, paidAt: whole.paidAt, reference: whole.reference, reason: whole.reason }
        : null,
      runnersRefunded: runners.length,
      runnerRefundsAmount: runners.reduce((s, r) => s + Number(r.amount), 0),
      };
    });
  }

  /** Refunds one order: tickets cancelled, items back in stock, transfer to do by ZAYA */
  async refund(eventId: string, paymentId: string, userId: string, role: Role, reason?: string) {
    const event = await this.assertOwner(eventId, userId, role);
    const payment = await this.prisma.payment.findFirst({ where: { id: paymentId, eventId }, include: { merchOrder: { include: { items: true } } } });
    if (!payment) throw new NotFoundException('Commande introuvable');
    if (payment.status === 'REFUNDED') throw new ConflictException('Cette commande est déjà remboursée');
    if (payment.status !== 'COMPLETED') throw new BadRequestException('Seule une commande payée peut être remboursée');

    const ticketIds = ((payment.ticketsData ?? []) as any[]).map((t) => t.ticketId).filter(Boolean);
    // A race order: runners already refunded one by one are not refunded twice
    const runnerRefunds = await this.prisma.refund.aggregate({ where: { paymentId: payment.id, participantId: { not: null } }, _sum: { amount: true } });
    const amount = Number(payment.amount) - Number(runnerRefunds._sum.amount ?? 0);
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN) {
      await this.assertOrganizerMayRefund(eventId, { amount, currency: payment.currency }, ticketIds, payment.id);
    }
    const cancelled = await this.prisma.$transaction(async (tx) => {
      // One refund per order, even if two people click at the same time
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: 'COMPLETED' }, data: { status: 'REFUNDED' } });
      if (claimed.count === 0) throw new ConflictException('Cette commande est déjà remboursée');
      await tx.refund.create({
        data: {
          paymentId: payment.id,
          eventId,
          organizerId: event.organizerId,
          amount,
          currency: payment.currency,
          reason: reason?.trim() || null,
          requestedById: userId,
        },
      });
      // Tickets not used yet are cancelled and their seats freed
      const tickets = await tx.ticket.findMany({ where: { id: { in: ticketIds }, status: { in: ['VALID', 'PENDING'] } }, select: { id: true, templateId: true, serialNumber: true } });
      for (const t of tickets) {
        await tx.ticket.update({ where: { id: t.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
        await tx.ticketTemplate.update({ where: { id: t.templateId }, data: { availableCount: { increment: 1 } } });
      }
      // Runners of a race order lose their place and bib; the places go to the waiting list
      const runners = await tx.participant.findMany({ where: { paymentId: payment.id, status: 'CONFIRMED' }, select: { id: true, raceId: true, bibNumber: true } });
      for (const r of runners) {
        await tx.participant.update({ where: { id: r.id }, data: { status: 'CANCELLED', bibNumber: null } });
        await freeRacePlaces(tx, r.raceId, 1);
        await addHistory(tx, r.id, 'refunded', { order: payment.reference, bibNumber: r.bibNumber }, { type: 'organizer', id: userId });
      }
      // Shop items not handed over go back in stock
      const order = payment.merchOrder;
      if (order && order.status !== 'REFUNDED' && order.status !== 'CANCELLED') {
        await tx.merchOrder.update({ where: { id: order.id }, data: { status: 'REFUNDED' } });
        if (!order.fulfilledAt) {
          for (const item of order.items) {
            await tx.productVariant.update({ where: { id: item.variantId }, data: { stock: { increment: item.quantity } } });
          }
        }
      }
      return tickets;
    });

    if (cancelled.length > 0) {
      await logTicketAction(this.prisma, {
        action: 'ticket.cancel',
        eventId,
        userId,
        values: { eventName: event.name, count: cancelled.length, serialNumbers: cancelled.slice(0, 20).map((t) => t.serialNumber), holderName: payment.holderName, status: 'CANCELLED', reason: 'refund' },
      });
    }
    // In the background: a slow mail server must not hold the organizer's screen
    void this.notifyBuyer(payment.holderEmail, payment.holderName, event.name, amount, payment.currency, payment.reference);
    this.logger.log(`Refund requested for payment ${payment.reference} (${cancelled.length} tickets cancelled)`);
    return { refunded: true, ticketsCancelled: cancelled.length };
  }

  /**
   * Limits of a refund asked by the organizer; beyond them the ZAYA team decides.
   * - A ticket already scanned at the entrance: the buyer came in.
   * - Money already paid out: the refund must fit in what ZAYA still holds for the event
   *   (the 10 % reserve is there for that), otherwise ZAYA would pay it from its own pocket.
   */
  private async assertOrganizerMayRefund(
    eventId: string, payment: { amount: any; currency: string }, ticketIds: string[], paymentId?: string, participantId?: string,
  ) {
    const used = ticketIds.length
      ? await this.prisma.ticket.count({ where: { id: { in: ticketIds }, status: 'USED' } })
      : 0;
    if (used > 0) {
      throw new BadRequestException('Des billets de cette commande ont déjà été scannés à l’entrée : contactez l’équipe ZAYA (contact@zaya.live) pour ce remboursement.');
    }
    // A bib handed over at the pickup desk counts as a ticket scanned at the entrance
    const pickedUp = paymentId || participantId
      ? await this.prisma.participant.count({
          where: { ...(participantId ? { id: participantId } : { paymentId }), status: 'CONFIRMED', checkedInAt: { not: null } },
        })
      : 0;
    if (pickedUp > 0) {
      throw new BadRequestException('Un dossard de cette commande a déjà été retiré : contactez l’équipe ZAYA (contact@zaya.live) pour ce remboursement.');
    }
    const currency = payment.currency;
    const paidOut = await this.prisma.payout.aggregate({ where: { eventId, currency }, _sum: { amount: true } });
    const alreadyPaid = Number(paidOut._sum.amount ?? 0);
    if (alreadyPaid <= 0) return;
    // What the organizer is owed in all, as in PayoutsService: net of completed orders,
    // minus ZAYA's fee on refunded ones (it stays due)
    const [withNet, legacy, refunded, runners] = await Promise.all([
      this.prisma.payment.aggregate({ where: { eventId, currency, status: 'COMPLETED', netAmount: { not: null } }, _sum: { netAmount: true } }),
      this.prisma.payment.aggregate({ where: { eventId, currency, status: 'COMPLETED', netAmount: null }, _sum: { amount: true } }),
      this.prisma.payment.aggregate({ where: { eventId, currency, status: 'REFUNDED' }, _sum: { feeAmount: true } }),
      // Runners refunded one by one: their order stays completed, what they got back is owed less
      this.prisma.refund.aggregate({ where: { eventId, currency, participantId: { not: null }, payment: { status: 'COMPLETED' } }, _sum: { amount: true } }),
    ]);
    const owed = Number(withNet._sum.netAmount ?? 0) + Number(legacy._sum.amount ?? 0) - Number(refunded._sum.feeAmount ?? 0)
      - Number(runners._sum.amount ?? 0);
    // Refunding the order takes its whole amount off: its net, and its fee which stays due
    if (owed - alreadyPaid - Number(payment.amount) < 0) {
      throw new BadRequestException('Les recettes de cet événement vous ont déjà été versées : ce remboursement dépasse ce que ZAYA garde encore. Contactez l’équipe ZAYA (contact@zaya.live).');
    }
  }

  /**
   * Refunds one runner of a race order (a group order keeps its other runners): what the buyer
   * paid for that runner, ZAYA's fee included when the buyer paid it. The runner loses the
   * place and bib (to the waiting list); the transfer is then made by ZAYA as for an order.
   */
  async refundRunner(eventId: string, paymentId: string, participantId: string, userId: string, role: Role, reason?: string) {
    const event = await this.assertOwner(eventId, userId, role);
    const runner = await this.prisma.participant.findFirst({
      where: { id: participantId, eventId, paymentId },
      include: { payment: true, race: { select: { name: true } } },
    });
    if (!runner?.payment) throw new NotFoundException('Coureur introuvable dans cette commande');
    const payment = runner.payment;
    if (payment.status !== 'COMPLETED') throw new BadRequestException('Seule une commande payée peut être remboursée');
    if (runner.status !== 'CONFIRMED') throw new BadRequestException('Ce coureur n’est plus inscrit');
    const amount = buyerUnitPrice(Number(runner.price), payment.feePayer ?? 'ORGANIZER', payment.currency);
    if (amount <= 0) throw new BadRequestException('Inscription gratuite : annulez-la depuis la fiche du coureur');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN) {
      await this.assertOrganizerMayRefund(eventId, { amount, currency: payment.currency }, [], undefined, runner.id);
    }
    await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.participant.updateMany({ where: { id: runner.id, status: 'CONFIRMED' }, data: { status: 'CANCELLED', bibNumber: null } });
      if (!cancelled.count) throw new ConflictException('Ce coureur vient de changer : rechargez sa fiche');
      await tx.refund.create({
        data: {
          paymentId: payment.id,
          participantId: runner.id,
          eventId,
          organizerId: event.organizerId,
          amount,
          currency: payment.currency,
          reason: reason?.trim() || null,
          requestedById: userId,
        },
      });
      await freeRacePlaces(tx, runner.raceId, 1);
      await addHistory(tx, runner.id, 'refunded', { amount, currency: payment.currency, bibNumber: runner.bibNumber, reason: reason?.trim() || null }, { type: 'organizer', id: userId });
    });
    void this.notifyBuyer(payment.holderEmail, payment.holderName, event.name, amount, payment.currency, payment.reference,
      `${runner.firstName} ${runner.lastName} (${runner.race.name})`);
    this.logger.log(`Runner ${runner.id} of ${payment.reference} refunded (${amount} ${payment.currency})`);
    return { refunded: true, amount, currency: payment.currency };
  }

  /** Every paid order of an event (cancelled event) */
  async refundAll(eventId: string, userId: string, role: Role, reason?: string) {
    await this.assertOwner(eventId, userId, role);
    const payments = await this.prisma.payment.findMany({ where: { eventId, status: 'COMPLETED' }, select: { id: true } });
    let done = 0;
    const skipped = new Set<string>();
    for (const p of payments) {
      try {
        await this.refund(eventId, p.id, userId, role, reason);
        done += 1;
      } catch (err) {
        skipped.add((err as Error).message);
        this.logger.warn(`Refund of ${p.id} skipped: ${(err as Error).message}`);
      }
    }
    return { refunded: done, total: payments.length, skipped: [...skipped] };
  }

  /** Refunds for the ZAYA team: who to pay back, how much and how */
  async forAdmin() {
    const refunds = await this.prisma.refund.findMany({
      orderBy: [{ status: 'asc' }, { requestedAt: 'asc' }],
      include: {
        payment: { select: { reference: true, orderNumber: true, providerRef: true, holderName: true, holderEmail: true, holderPhone: true, paymentMethod: true, createdAt: true, event: { select: { name: true } } } },
        participant: { select: { firstName: true, lastName: true, bibNumber: true, race: { select: { name: true } } } },
      },
    });
    return refunds.map((r) => ({
      id: r.id,
      status: r.status,
      amount: Number(r.amount),
      currency: r.currency,
      reason: r.reason,
      requestedAt: r.requestedAt,
      paidAt: r.paidAt,
      reference: r.reference,
      eventName: r.payment.event.name,
      order: {
        reference: r.payment.reference,
        orderNumber: r.payment.orderNumber,
        providerRef: r.payment.providerRef,
        paymentMethod: r.payment.paymentMethod,
        date: r.payment.createdAt,
      },
      buyer: { name: r.payment.holderName, email: r.payment.holderEmail, phone: r.payment.holderPhone },
      // A single runner of a race order
      runner: r.participant ? { name: `${r.participant.firstName} ${r.participant.lastName}`, race: r.participant.race.name } : null,
    }));
  }

  async markPaid(adminId: string, refundId: string, reference?: string, note?: string) {
    const r = await this.prisma.refund.findUnique({ where: { id: refundId } });
    if (!r) throw new NotFoundException('Remboursement introuvable');
    if (r.status === 'PAID') throw new ConflictException('Ce remboursement est déjà enregistré');
    return this.prisma.refund.update({
      where: { id: refundId },
      data: { status: 'PAID', paidAt: new Date(), paidById: adminId, reference: reference?.trim() || null, note: note?.trim() || null },
    });
  }

  /** `runner`: one runner refunded in a race order (the rest of the order stays) */
  private async notifyBuyer(to: string, name: string, eventName: string, amount: number, currency: string, reference: string, runner?: string) {
    if (!this.mailer || !to) return;
    const html = emailLayout({
      preheader: `${money(amount, currency)} remboursés pour ${eventName}.`,
      eyebrow: 'Remboursement',
      title: runner ? 'Une inscription est remboursée' : 'Votre commande est remboursée',
      body:
        p(`Bonjour <strong>${esc(name)}</strong>,`) +
        p(runner
          ? `L’inscription de <strong>${esc(runner)}</strong> à <strong>${esc(eventName)}</strong> est remboursée et annulée. Les autres inscriptions de la commande restent valables.`
          : `Votre commande pour <strong>${esc(eventName)}</strong> est remboursée. Les billets de cette commande sont annulés.`) +
        details([
          ['Montant remboursé', esc(money(amount, currency))],
          ['Référence', esc(reference)],
          ['Délai', '14 jours ouvrés au plus'],
        ]) +
        p('Le virement est fait par le moyen de paiement utilisé lors de l’achat, ou à défaut par Mobile Money.') +
        note('Une question ? Répondez à cet e-mail ou écrivez à contact@zaya.live.'),
      reason: 'Vous recevez cet e-mail suite à votre commande sur zaya.live.',
    });
    try {
      await this.mailer.sendMail({
        from: this.config.get<string>('email.from'),
        to,
        subject: `Remboursement de votre commande — ${eventName}`,
        html,
        text: emailText('Votre commande est remboursée', [
          `Bonjour ${name},`,
          `Votre commande pour ${eventName} (référence ${reference}) est remboursée : ${money(amount, currency)}.`,
          'Le virement est fait sous 14 jours ouvrés, par le moyen de paiement utilisé ou par Mobile Money.',
        ]),
      });
    } catch (err) {
      this.logger.warn(`Refund e-mail to ${to} failed: ${(err as Error).message}`);
    }
  }
}
