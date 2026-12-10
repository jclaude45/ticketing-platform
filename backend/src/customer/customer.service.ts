import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { Customer, EventStatus, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QrcodeService } from '../qrcode/qrcode.service';
import { rotationRequired, ticketRotationKey, ROTATION_STEP_SECONDS } from '../qrcode/ticket-rotation';
import { PaymentService } from '../payment/payment.service';
import { normalizeDrcPhone } from '../common/phone';
import { SmsService } from '../common/sms/sms.service';
import { RedisService } from '../redis/redis.service';
import { DEFAULT_TIME_ZONE } from '../common/time-zone';
import { CustomerAuthService } from './customer-auth.service';
import { ticketIdFromToken, ticketLinkToken, ticketLinkValid } from './ticket-link';
import { CheckoutDto, TransferTicketDto, UpdateProfileDto } from './customer.dto';

/** Tickets a customer sees in the wallet (pending payments and unconfirmed invitations are not tickets yet) */
const WALLET_STATUSES: TicketStatus[] = [TicketStatus.VALID, TicketStatus.USED, TicketStatus.CANCELLED];

/** Transfers kept in a ticket's metadata (who gave it to whom, when): the last ones only */
const TRANSFER_HISTORY = 20;

/** Copies of a ticket by SMS: a few a day per ticket (each SMS costs) */
const SMS_COPIES_PER_DAY = 3;

/**
 * A bought ticket can be given away until its event starts: past that, a controller phone
 * still on its offline copy would refuse the new QR. Invitations stay with their guest.
 */
function transferable(t: { status: TicketStatus; source: string; checkedInAt: Date | null; event: { startDate: Date; status: EventStatus } }, now = new Date()) {
  return t.status === TicketStatus.VALID && t.source === 'ONLINE' && !t.checkedInAt
    && t.event.status === EventStatus.PUBLISHED && t.event.startDate > now;
}

/** A new serial for a transferred ticket: same base, a new ending (-T + 4 characters) */
function transferredSerial(serial: string) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const tail = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `${serial.replace(/-T[A-Z0-9]{4}$/, '')}-T${tail}`;
}

@Injectable()
export class CustomerService {
  private readonly logger = new Logger(CustomerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly sms: SmsService,
    private readonly redis: RedisService,
  ) {}

  profile(c: Customer) {
    return {
      id: c.id,
      phone: `+${c.phone}`,
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      language: c.language,
      commune: c.commune,
      interests: c.interests,
      consents: {
        promoNotifications: c.promoNotifications,
        locationInUse: c.locationInUse,
        locationAlways: c.locationAlways,
        visibleToFriends: c.visibleToFriends,
      },
      createdAt: c.createdAt,
    };
  }

  async update(c: Customer, dto: UpdateProfileDto) {
    const trim = (v?: string) => (v === undefined ? undefined : v.trim() || null);
    const updated = await this.prisma.customer.update({
      where: { id: c.id },
      data: {
        firstName: trim(dto.firstName),
        lastName: trim(dto.lastName),
        email: dto.email === undefined ? undefined : dto.email.trim().toLowerCase() || null,
        language: dto.language,
        commune: trim(dto.commune),
        interests: dto.interests ? [...new Set(dto.interests)] : undefined,
        promoNotifications: dto.promoNotifications,
        locationInUse: dto.locationInUse,
        locationAlways: dto.locationAlways,
        visibleToFriends: dto.visibleToFriends,
      },
    });
    return this.profile(updated);
  }

  /**
   * The account and its sessions go. Tickets stay valid (they are the event's and the order's
   * records, kept for accounting): signing in again with the number shows them again.
   */
  async remove(c: Customer) {
    await this.prisma.customer.delete({ where: { id: c.id } });
  }

  /** Tickets issued to the customer's number, by event date; the QR only for a ticket that can still enter */
  async wallet(c: Customer) {
    const tickets = await this.prisma.ticket.findMany({
      where: { holderPhone: c.phone, status: { in: WALLET_STATUSES } },
      select: {
        id: true, serialNumber: true, status: true, holderName: true, price: true, currency: true,
        purchasedAt: true, checkedInAt: true, cancelledAt: true, source: true,
        template: { select: { name: true, color: true, validDays: true } },
        event: {
          select: {
            id: true, name: true, venue: true, address: true, city: true, startDate: true, endDate: true,
            timeZone: true, bannerUrl: true, status: true, appOnlyTickets: true,
          },
        },
      },
      orderBy: [{ event: { startDate: 'asc' } }, { serialNumber: 'asc' }],
      take: 500,
    });
    const now = new Date();
    return tickets.map(({ template, price, source, event: { appOnlyTickets, ...event }, ...t }) => {
      const valid = t.status === TicketStatus.VALID;
      // « App only » event: the app adds the code of the moment ("r") to this QR
      const rotating = valid && rotationRequired({ appOnlyTickets }, { source });
      return {
        ...t,
        event,
        transferable: transferable({ ...t, source, event }, now),
        price: Number(price),
        category: template.name,
        color: template.color,
        validDays: template.validDays,
        qr: valid ? QrcodeService.ticketQrContent(t.id, t.serialNumber) : null,
        ...(rotating && {
          rotation: { key: ticketRotationKey(event.id, t.id, t.serialNumber).toString('base64'), step: ROTATION_STEP_SECONDS },
        }),
      };
    });
  }

  /**
   * Gives a ticket to another number. The ticket gets a new serial: the QR shown so far (a
   * screenshot, the PDF of the order e-mail) is refused at the door, and the controllers'
   * offline copies take the change at their next sync. The new holder sees it in their app
   * once signed in with that number, and gets an SMS saying so.
   */
  async transferTicket(c: Customer, ticketId: string, dto: TransferTicketDto) {
    const to = CustomerAuthService.phoneKey(dto.phone);
    if (to === c.phone) throw new BadRequestException('Ce billet est déjà à ton numéro');
    const name = dto.name.trim().replace(/\s+/g, ' ');
    if (name.length < 2) throw new BadRequestException('Indique le nom de la personne qui reçoit le billet');

    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, holderPhone: c.phone },
      select: {
        id: true, serialNumber: true, status: true, source: true, checkedInAt: true, metadata: true,
        event: { select: { name: true, startDate: true, status: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Billet introuvable');
    if (!transferable(ticket)) {
      throw new BadRequestException(
        ticket.status !== TicketStatus.VALID || ticket.checkedInAt ? 'Ce billet ne peut plus être transféré (déjà utilisé ou annulé)'
          : ticket.source !== 'ONLINE' ? 'Une invitation ne se transfère pas : elle est nominative'
            : 'Le transfert n’est plus possible : l’événement a commencé',
      );
    }

    const meta = (ticket.metadata && typeof ticket.metadata === 'object' && !Array.isArray(ticket.metadata) ? ticket.metadata : {}) as Record<string, any>;
    const history = Array.isArray(meta.transfers) ? meta.transfers : [];
    const entry = { from: c.phone, to, name, at: new Date().toISOString(), serial: ticket.serialNumber };
    let serialNumber = '';
    // The serial is unique: a clash with another transferred ticket draws again
    for (let attempt = 0; ; attempt++) {
      serialNumber = transferredSerial(ticket.serialNumber);
      try {
        // Only if still at this number: two transfers at once cannot both pass
        const { count } = await this.prisma.ticket.updateMany({
          where: { id: ticket.id, holderPhone: c.phone, status: TicketStatus.VALID, checkedInAt: null },
          data: {
            holderPhone: to, holderName: name, holderEmail: null, serialNumber,
            metadata: { ...meta, transfers: [...history, entry].slice(-TRANSFER_HISTORY) } as Prisma.InputJsonValue,
          },
        });
        if (!count) throw new BadRequestException('Ce billet ne peut plus être transféré');
        break;
      } catch (err) {
        if (attempt < 3 && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
        throw err;
      }
    }
    this.logger.log(`Ticket ${ticket.id} transferred (${ticket.serialNumber} → ${serialNumber})`);

    const from = [c.firstName, c.lastName].filter(Boolean).join(' ').trim() || `+${c.phone}`;
    const text = `${from} t'a transféré un billet pour « ${ticket.event.name} ». Ouvre l'app ZAYA avec ton numéro pour le voir et entrer avec son QR.`;
    const delivered = this.sms.enabled
      ? await this.sms.send(`+${to}`, text).then(() => true, (err) => {
          this.logger.warn(`Transfer SMS not sent for ticket ${ticket.id}: ${(err as Error).message}`);
          return false;
        })
      : false;
    return { serialNumber, to: `+${to}`, name, smsSent: delivered };
  }

  /**
   * Sends the account's number an SMS with the ticket's personal link (zaya.live/b/…): with
   * the phone lost or flat, the ticket opens on any other one. An « app only » ticket's page
   * shows no QR (it would be fixed): it says to sign in to the app with the number instead.
   */
  async sendTicketBySms(c: Customer, ticketId: string) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, holderPhone: c.phone },
      select: {
        id: true, serialNumber: true, status: true,
        template: { select: { name: true } },
        event: { select: { name: true, startDate: true, timeZone: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Billet introuvable');
    if (ticket.status !== TicketStatus.VALID) throw new BadRequestException('Ce billet ne peut plus servir : pas de copie par SMS');
    if (!this.sms.enabled) throw new BadRequestException('L’envoi de SMS est momentanément indisponible');

    const key = `ticket-sms:${ticket.id}`;
    const sent = await this.redis.incr(key);
    if (sent === 1) await this.redis.expire(key, 24 * 3600);
    if (sent > SMS_COPIES_PER_DAY) throw new BadRequestException(`${SMS_COPIES_PER_DAY} copies par SMS au plus par jour pour ce billet`);

    const site = (process.env.PUBLIC_URL || 'https://zaya.live').replace(/\/+$/, '');
    const name = ticket.event.name.length > 40 ? `${ticket.event.name.slice(0, 39)}…` : ticket.event.name;
    const when = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: ticket.event.timeZone ?? DEFAULT_TIME_ZONE,
    }).format(ticket.event.startDate);
    const text = `ZAYA - Ton billet ${name} (${ticket.template.name}), ${when} : ${site}/b/${ticketLinkToken(ticket.id, ticket.serialNumber)}`;
    try {
      await this.sms.send(`+${c.phone}`, text);
    } catch (err) {
      // Not sent: it does not count
      await this.redis.incrBy(key, -1);
      throw new BadRequestException((err as Error).message);
    }
    return { sentTo: `+${c.phone}`, left: SMS_COPIES_PER_DAY - sent };
  }

  /** A ticket opened from its SMS link: what its page shows (no QR for « app only » events) */
  async ticketByLink(token: string) {
    const id = ticketIdFromToken(token);
    const ticket = id && await this.prisma.ticket.findUnique({
      where: { id },
      select: {
        id: true, serialNumber: true, status: true, holderName: true, holderPhone: true, source: true, price: true, currency: true,
        template: { select: { name: true } },
        event: { select: { id: true, name: true, venue: true, city: true, startDate: true, timeZone: true, appOnlyTickets: true } },
      },
    });
    if (!ticket || !ticketLinkValid(token, ticket.id, ticket.serialNumber)) throw new NotFoundException('Ce lien de billet n’est plus valable');
    const appOnly = rotationRequired(ticket.event, ticket);
    const { appOnlyTickets: _, ...event } = ticket.event;
    return {
      ticketId: ticket.id,
      serialNumber: ticket.serialNumber,
      status: ticket.status,
      holderName: ticket.holderName,
      category: ticket.template.name,
      price: Number(ticket.price),
      currency: ticket.currency,
      event,
      appOnly,
      // The app's number, partly hidden: whoever has the link sees which account holds it
      phone: appOnly && ticket.holderPhone ? `+${ticket.holderPhone.slice(0, 5)}…${ticket.holderPhone.slice(-3)}` : null,
      qrTag: !appOnly && ticket.status === TicketStatus.VALID ? QrcodeService.ticketQrTag(ticket.id) : null,
    };
  }

  /**
   * An order from the app, through the same checkout as zaya.live (same prices, seats held,
   * FlexPay): the tickets are issued to the account's number, so they land in its wallet.
   */
  async checkout(c: Customer, eventId: string, dto: CheckoutDto, ip?: string) {
    const name = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
    if (name.length < 2) throw new BadRequestException('Indique ton nom dans ton profil : il figure sur tes billets.');
    const payerPhone = dto.payerPhone ? normalizeDrcPhone(dto.payerPhone) : null;
    if (dto.payerPhone && !payerPhone) {
      throw new BadRequestException('Numéro mobile money invalide : utilise 081…, 089…, 099… ou +243…');
    }
    return this.payments.initiatePayment(
      eventId,
      {
        holderName: name,
        holderEmail: c.email ?? '',
        holderPhone: c.phone,
        items: dto.items,
        paymentMethod: dto.paymentMethod,
        whatsapp: dto.whatsapp,
      },
      ip,
      { payerPhone: payerPhone ?? undefined, source: 'app' },
    );
  }
}
