import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { syncCapacityPool } from '../tickets/capacity-pool';
import { DEFAULT_TIME_ZONE, isTimeZone } from '../common/time-zone';
import { RedisService } from '../redis/redis.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { EventStatus, EventType, Role } from '@prisma/client';
import { MAX_IMAGE_PIXELS } from '../common/image-limits';
const sharp: typeof import('sharp').default = require('sharp');

/** Names trimmed, empty ones and repeats removed (same name written twice, any case) */
function cleanPerformers(names?: string[]): string[] {
  const seen = new Set<string>();
  return (names ?? [])
    .map(n => n.trim())
    .filter(n => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

/** The zone sent by the form, refused when it is not a real IANA zone */
function checkedTimeZone(tz: string | undefined): string | null {
  if (!tz) return null;
  if (!isTimeZone(tz)) throw new BadRequestException('Fuseau horaire inconnu');
  return tz;
}

/**
 * « Billets uniquement dans l'app » needs the ZAYA app in the stores: until ZAYA_APP_AVAILABLE
 * is true on the server, buyers could not get in, so the option cannot be turned on.
 */
function assertAppOnlyAvailable(appOnlyTickets?: boolean) {
  if (appOnlyTickets && process.env.ZAYA_APP_AVAILABLE !== 'true') {
    throw new BadRequestException('« Billets uniquement dans l’app » sera disponible dès que l’app ZAYA sera sur les stores');
  }
}

@Injectable()
export class EventsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly subscriptionService: SubscriptionService,
    private readonly notificationsService: NotificationsService,
    private readonly storage: StorageService,
  ) {}

  /**
   * The web form sends the poster inline (data:image/jpeg;base64,…). Kept in the row,
   * it was sent with every event list and repeated in every page's HTML (6 MB for the
   * ticketing page): it is saved as a file and the row keeps its URL.
   */
  private async storeBanner(url: string | undefined): Promise<string | undefined> {
    if (!url?.startsWith('data:')) return url;
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(url);
    if (!m) throw new BadRequestException('Affiche : image JPEG, PNG ou WebP attendue');
    const buffer = Buffer.from(m[2], 'base64');
    this.storage.validateFileSize(buffer.length, 5 * 1024 * 1024);
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[m[1]];
    const stored = await this.storage.uploadBuffer(buffer, `${randomUUID()}${ext}`, m[1], 'banners');
    return stored.url;
  }

  /** Posters saved inline before storeBanner existed are moved to files once */
  async onApplicationBootstrap() {
    try {
      const inline = await this.prisma.event.findMany({
        where: { bannerUrl: { startsWith: 'data:' } },
        select: { id: true, bannerUrl: true, organizerId: true },
      });
      for (const e of inline) {
        const bannerUrl = await this.storeBanner(e.bannerUrl!);
        await this.prisma.event.update({ where: { id: e.id }, data: { bannerUrl } });
        await this.redisService.cacheDelete(`event:${e.id}`);
        await this.redisService.cacheDeletePattern(`events:${e.organizerId}:*`);
      }
      if (inline.length) this.logger.log(`${inline.length} inline poster(s) moved to files`);
    } catch (err) {
      this.logger.error(`Moving inline posters failed: ${(err as Error).message}`);
    }
  }

  async create(organizerId: string, dto: CreateEventDto) {
    if (new Date(dto.endDate) <= new Date(dto.startDate)) {
      throw new BadRequestException('La fin doit venir après le début (le même jour, c\'est possible)');
    }
    await this.subscriptionService.checkEventCreation(organizerId);
    assertAppOnlyAvailable(dto.appOnlyTickets);
    const bannerUrl = await this.storeBanner(dto.bannerUrl);

    const event = await this.prisma.event.create({
      data: {
        name: dto.name,
        description: dto.description,
        performers: cleanPerformers(dto.performers),
        venue: dto.venue,
        address: dto.address,
        city: dto.city,
        country: dto.country,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        totalCapacity: dto.totalCapacity,
        status: dto.status || EventStatus.DRAFT,
        // The type and currency chosen in the form (both were ignored: every event
        // was saved as OTHER / USD)
        ...(dto.type && { type: dto.type }),
        ...(dto.currency && { currency: dto.currency }),
        ...(dto.feePayer && { feePayer: dto.feePayer }),
        ...(dto.showAfterEnd !== undefined && { showAfterEnd: dto.showAfterEnd }),
        ...(dto.appOnlyTickets !== undefined && { appOnlyTickets: dto.appOnlyTickets }),
        // Clients that send no zone (the ZAYA Core app) type their times in Kinshasa time
        timeZone: checkedTimeZone(dto.timeZone) ?? DEFAULT_TIME_ZONE,
        bannerUrl,
        organizerId,
      },
      include: {
        organizer: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        _count: {
          select: { tickets: true, ticketTemplates: true },
        },
      },
    });

    await this.redisService.cacheDeletePattern(`events:${organizerId}:*`);
    return event;
  }

  async findAll(
    organizerId: string,
    organizerRole: Role,
    rawPage?: number | string,
    rawLimit?: number | string,
    status?: EventStatus,
    search?: string,
  ) {
    const page = Math.max(1, parseInt(String(rawPage ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(rawLimit ?? '20'), 10) || 20));
    const skip = (page - 1) * limit;

    const where: any = { AND: [] };

    // Non-admins see their own events + events they're a ProjectMember of
    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN) {
      where.AND.push({
        OR: [
          { organizerId: organizerId },
          { projectMembers: { some: { userId: organizerId } } },
        ],
      });
    }

    if (status) where.AND.push({ status });
    if (search) {
      where.AND.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { venue: { contains: search, mode: 'insensitive' } },
          { city: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const [events, total] = await Promise.all([
      this.prisma.event.findMany({
        where,
        skip,
        take: limit,
        include: {
          organizer: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          _count: {
            select: { tickets: true, ticketTemplates: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.event.count({ where }),
    ]);

    return {
      data: events,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: string, requesterId: string, requesterRole: Role) {
    const event = await this.prisma.event.findUnique({
      where: { id },
      include: {
        organizer: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        ticketTemplates: true,
        _count: {
          select: { tickets: true },
        },
      },
    });

    if (!event) throw new NotFoundException('Event not found');

    if (requesterRole !== Role.ADMIN && requesterRole !== Role.SUPER_ADMIN && event.organizerId !== requesterId) {
      // Also allow ProjectMembers
      const membership = await this.prisma.projectMember.findUnique({
        where: { eventId_userId: { eventId: id, userId: requesterId } },
      });
      if (!membership) throw new ForbiddenException('You do not have access to this event');
    }

    return event;
  }

  async update(id: string, organizerId: string, organizerRole: Role, dto: UpdateEventDto) {
    const event = await this.prisma.event.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      const membership = await this.prisma.projectMember.findUnique({
        where: { eventId_userId: { eventId: id, userId: organizerId } },
      });
      if (!membership || membership.projectRole !== 'MANAGER') {
        throw new ForbiddenException('You can only update your own events');
      }
    }

    if (event.status === EventStatus.CANCELLED) {
      throw new BadRequestException('Cannot update a cancelled event');
    }

    if (dto.startDate && dto.endDate && new Date(dto.endDate) <= new Date(dto.startDate)) {
      throw new BadRequestException('La fin doit venir après le début (le même jour, c\'est possible)');
    }
    // A « Course » keeps its races: not turned into another type, and its dates keep every start
    if (event.type === EventType.RACE && (dto.type || dto.startDate || dto.endDate)) {
      const races = await this.prisma.race.findMany({ where: { eventId: id }, select: { name: true, startAt: true } });
      if (races.length && dto.type && dto.type !== EventType.RACE) {
        throw new BadRequestException('Cet événement a des épreuves : supprimez-les avant de changer son type');
      }
      const start = dto.startDate ? new Date(dto.startDate) : event.startDate;
      const end = dto.endDate ? new Date(dto.endDate) : event.endDate;
      const outside = races.find((r) => r.startAt < start || r.startAt > end);
      if (outside) {
        throw new BadRequestException(`Le départ de « ${outside.name} » doit rester pendant l'événement : modifiez l'épreuve d'abord`);
      }
    }
    assertAppOnlyAvailable(dto.appOnlyTickets && !event.appOnlyTickets);
    const bannerUrl = await this.storeBanner(dto.bannerUrl);

    const updated = await this.prisma.event.update({
      where: { id },
      data: {
        ...(dto.name && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.performers !== undefined && { performers: cleanPerformers(dto.performers) }),
        ...(dto.venue && { venue: dto.venue }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.city && { city: dto.city }),
        ...(dto.country && { country: dto.country }),
        ...(dto.startDate && { startDate: new Date(dto.startDate) }),
        ...(dto.endDate && { endDate: new Date(dto.endDate) }),
        ...(dto.totalCapacity && { totalCapacity: dto.totalCapacity }),
        ...(dto.status && { status: dto.status }),
        ...(dto.type && { type: dto.type }),
        ...(dto.currency && { currency: dto.currency }),
        ...(dto.feePayer && { feePayer: dto.feePayer }),
        ...(dto.showAfterEnd !== undefined && { showAfterEnd: dto.showAfterEnd }),
        ...(dto.appOnlyTickets !== undefined && { appOnlyTickets: dto.appOnlyTickets }),
        ...(dto.timeZone !== undefined && { timeZone: checkedTimeZone(dto.timeZone) ?? DEFAULT_TIME_ZONE }),
        ...(bannerUrl !== undefined && { bannerUrl }),
      },
      include: {
        organizer: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        ticketTemplates: true,
        _count: { select: { tickets: true } },
      },
    });

    // New start: the J-7 and J-1 reminders not sent yet move with it
    const shift = dto.startDate ? new Date(dto.startDate).getTime() - event.startDate.getTime() : 0;
    if (shift) {
      const reminders = await this.prisma.notificationCampaign.findMany({
        where: { eventId: id, status: 'SCHEDULED', type: { in: ['REMINDER_7D', 'REMINDER_1D'] }, scheduledAt: { not: null } },
        select: { id: true, scheduledAt: true },
      });
      for (const r of reminders) {
        await this.prisma.notificationCampaign.update({ where: { id: r.id }, data: { scheduledAt: new Date(r.scheduledAt!.getTime() + shift) } });
      }
    }

    // « App only » switched: the controllers' offline copies take every ticket again (they
    // follow changes by date), with or without the rotating code
    if (dto.appOnlyTickets !== undefined && dto.appOnlyTickets !== event.appOnlyTickets) {
      await this.prisma.ticket.updateMany({ where: { eventId: id }, data: { updatedAt: new Date() } });
    }

    // New capacity or dates: the invitation seats beyond the tariffs follow
    if (dto.totalCapacity || dto.startDate || dto.endDate || dto.timeZone !== undefined) {
      await syncCapacityPool(this.prisma, id);
    }

    await this.redisService.cacheDelete(`event:${id}`);
    await this.redisService.cacheDeletePattern(`events:${event.organizerId}:*`);
    return updated;
  }

  async publish(id: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({
      where: { id },
      // Only tariffs count: the invitation seats are not sold
      include: { _count: { select: { ticketTemplates: { where: { capacityPool: false } }, races: true } } },
    });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only publish your own events');
    }

    if (event.status !== EventStatus.DRAFT) {
      throw new BadRequestException('Only draft events can be published');
    }

    // A « Course » sells registrations to its races, not tickets
    if (event.type === EventType.RACE) {
      if (event._count.races === 0) throw new BadRequestException('Ajoutez au moins une épreuve avant de publier la course');
    } else if (event._count.ticketTemplates === 0) {
      throw new BadRequestException('Ajoutez au moins un tarif avant de publier');
    }

    const updated = await this.prisma.event.update({
      where: { id },
      data: { status: EventStatus.PUBLISHED },
    });

    await this.redisService.cacheDelete(`event:${id}`);

    await this.notificationsService.create(organizerId, {
      title: 'Événement publié',
      message: `"${updated.name}" est maintenant en ligne.`,
      type: 'success',
      link: `/dashboard/events/${id}`,
    });

    return updated;
  }

  /** Poster sent as a file (the app); the web form may still send it inline as a data URL */
  async uploadBanner(id: string, organizerId: string, organizerRole: Role, file: { buffer: Buffer; originalname: string; mimetype: string }) {
    const event = await this.prisma.event.findUnique({ where: { id }, select: { organizerId: true } });
    if (!event) throw new NotFoundException('Event not found');
    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only change your own events');
    }
    this.storage.validateFileType(file.mimetype, ['image/jpeg', 'image/png', 'image/webp']);
    this.storage.validateFileSize(file.buffer.length, 5 * 1024 * 1024);
    // The poster is decoded for every ticket PDF and e-mail: its size is checked once here
    const meta = await sharp(file.buffer).metadata().catch(() => null);
    if (!meta?.width || !meta?.height) throw new BadRequestException('Image illisible');
    if (meta.width * meta.height > MAX_IMAGE_PIXELS) {
      throw new BadRequestException('Image trop grande : 60 millions de pixels au maximum');
    }
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[file.mimetype];
    // New name on every change: browsers and the app cache the old picture under its URL
    const stored = await this.storage.uploadBuffer(file.buffer, `${id}-${Date.now()}${ext}`, file.mimetype, 'banners');
    const updated = await this.prisma.event.update({ where: { id }, data: { bannerUrl: stored.url } });
    await this.redisService.cacheDelete(`event:${id}`);
    return updated;
  }

  /**
   * Back to draft (taken off the ticketing) as long as nobody has a ticket or is paying for
   * one; after that, the event can only be cancelled (buyers are then refunded).
   */
  async unpublish(id: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({
      where: { id },
      include: { _count: { select: { tickets: true } } },
    });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only unpublish your own events');
    }
    if (event.status !== EventStatus.PUBLISHED) {
      throw new BadRequestException('Seul un événement publié peut repasser en brouillon');
    }
    const payments = await this.prisma.payment.count({
      where: { eventId: id, status: { in: ['PENDING', 'PROCESSING', 'COMPLETED', 'REFUNDED'] } },
    });
    if (event._count.tickets > 0 || payments > 0) {
      throw new BadRequestException(
        'Des billets ont déjà été émis ou achetés : l’événement ne peut plus repasser en brouillon. Vous pouvez l’annuler.',
      );
    }

    const updated = await this.prisma.event.update({ where: { id }, data: { status: EventStatus.DRAFT } });
    await this.redisService.cacheDelete(`event:${id}`);
    return updated;
  }

  async cancel(id: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only cancel your own events');
    }

    if (event.status === EventStatus.CANCELLED) {
      throw new BadRequestException('Event is already cancelled');
    }

    const updated = await this.prisma.event.update({
      where: { id },
      data: { status: EventStatus.CANCELLED },
    });

    // Cancel all pending/valid tickets
    await this.prisma.ticket.updateMany({
      where: { eventId: id, status: { in: ['PENDING', 'VALID'] } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });

    await this.redisService.cacheDelete(`event:${id}`);

    await this.notificationsService.create(organizerId, {
      title: 'Événement annulé',
      message: `"${updated.name}" a été annulé.`,
      type: 'warning',
      link: `/dashboard/events/${id}`,
    });

    return updated;
  }

  async duplicate(id: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({
      where: { id },
      // Tariffs only: the copy gets its own invitation seats when it needs them
      include: { ticketTemplates: { where: { capacityPool: false } } },
    });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only duplicate your own events');
    }

    // Create duplicated event as draft
    const newEvent = await this.prisma.event.create({
      data: {
        name: `${event.name} (Copy)`,
        description: event.description,
        performers: event.performers,
        venue: event.venue,
        address: event.address,
        city: event.city,
        country: event.country,
        startDate: event.startDate,
        endDate: event.endDate,
        timeZone: event.timeZone,
        totalCapacity: event.totalCapacity,
        status: EventStatus.DRAFT,
        bannerUrl: event.bannerUrl,
        organizerId: event.organizerId,
      },
    });

    // Duplicate ticket templates
    if (event.ticketTemplates.length > 0) {
      await this.prisma.ticketTemplate.createMany({
        data: event.ticketTemplates.map((tmpl) => ({
          name: tmpl.name,
          description: tmpl.description,
          price: tmpl.price,
          currency: tmpl.currency,
          quantity: tmpl.quantity,
          availableCount: tmpl.quantity,
          color: tmpl.color,
          logoUrl: tmpl.logoUrl,
          backgroundUrl: tmpl.backgroundUrl,
          customFields: tmpl.customFields as any,
          eventId: newEvent.id,
        })),
      });
    }

    return newEvent;
  }

  async delete(id: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('You can only delete your own events');
    }

    // Delete in dependency order — Ticket and ScanValidation lack onDelete:Cascade.
    await this.prisma.$transaction(async (tx) => {
      // 1. Delete scan validations linked to tickets of this event
      await tx.scanValidation.deleteMany({
        where: { ticket: { eventId: id } },
      });
      // 2. Delete tickets
      await tx.ticket.deleteMany({ where: { eventId: id } });
      // 3. Delete the event (TicketTemplate + ControllerEvent cascade automatically)
      await tx.event.delete({ where: { id } });
    });

    await this.redisService.cacheDelete(`event:${id}`);
    await this.redisService.cacheDeletePattern(`events:${event.organizerId}:*`);

    return { message: 'Event deleted successfully' };
  }

  async getStats(eventId: string, organizerId: string, organizerRole: Role) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException('Event not found');

    if (organizerRole !== Role.ADMIN && organizerRole !== Role.SUPER_ADMIN && event.organizerId !== organizerId) {
      throw new ForbiddenException('Access denied');
    }

    const [totalTickets, validTickets, usedTickets, cancelledTickets, fraudulentTickets, scanCount] =
      await Promise.all([
        this.prisma.ticket.count({ where: { eventId } }),
        this.prisma.ticket.count({ where: { eventId, status: 'VALID' } }),
        this.prisma.ticket.count({ where: { eventId, status: 'USED' } }),
        this.prisma.ticket.count({ where: { eventId, status: 'CANCELLED' } }),
        this.prisma.ticket.count({ where: { eventId, status: 'FRAUDULENT' } }),
        this.prisma.scanValidation.count({ where: { ticket: { eventId } } }),
      ]);

    const checkInRate = totalTickets > 0 ? Math.round((usedTickets / totalTickets) * 100) : 0;
    const soldRate = totalTickets > 0 ? Math.round((totalTickets / event.totalCapacity) * 100) : 0;

    return {
      eventId,
      eventName: event.name,
      capacity: event.totalCapacity,
      soldRate,
      checkInRate,
      tickets: {
        total: totalTickets,
        valid: validTickets,
        used: usedTickets,
        cancelled: cancelledTickets,
        fraudulent: fraudulentTickets,
      },
      scans: scanCount,
    };
  }
}
