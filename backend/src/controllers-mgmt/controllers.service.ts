import { button, details, emailLayout, emailText, esc, note, p } from '../common/email/layout';
import { DEFAULT_TIME_ZONE } from '../common/time-zone';
import { SubscriptionService } from '../subscription/subscription.service';
import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CreateControllerDto, AssignEventDto, InviteControllerDto, AcceptInvitationDto } from './dto/create-controller.dto';
import { UpdateControllerDto } from './dto/update-controller.dto';
import { AuthService } from '../auth/auth.service';
import { Role, ScanResult } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import * as nodemailer from 'nodemailer';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ControllersService {
  private readonly logger = new Logger(ControllersService.name);
  private readonly mailer: nodemailer.Transporter;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
    private readonly subscriptions: SubscriptionService,
  ) {
    this.mailer = nodemailer.createTransport({
      host: configService.get<string>('email.host'),
      port: configService.get<number>('email.port') ?? 587,
      secure: false,
      auth: {
        user: configService.get<string>('email.user'),
        pass: configService.get<string>('email.password'),
      },
    });
  }

  async create(organizerId: string, dto: CreateControllerDto) {
    await this.subscriptions.assertCanAddController(organizerId);
    const existing = await this.prisma.controller.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException('A controller with this email already exists');
    }

    const hashedPassword = await bcrypt.hash(dto.password, 12);

    const controller = await this.prisma.controller.create({
      data: {
        name: dto.name,
        email: dto.email,
        password: hashedPassword,
        organizerId,
      },
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        organizerId: true,
        createdAt: true,
      },
    });

    return controller;
  }

  async findAll(organizerId: string, organizerRole: Role, page: number = 1, limit: number = 20) {
    const skip = (page - 1) * limit;
    const admin = this.isAdmin(organizerRole);
    // Their own controllers, and those of other organizers working on (or invited to) their events
    const where = admin ? {} : this.teamWhere(organizerId);
    const mine = admin ? {} : { event: { organizerId } };

    const [controllers, total] = await Promise.all([
      this.prisma.controller.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          organizerId: true,
          invitationToken: true,
          lastLoginAt: true,
          createdAt: true,
          _count: { select: { controllerEvents: { where: mine } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.controller.count({ where }),
    ]);

    // Scan figures of the page's controllers, in grouped queries (not one per controller). An
    // organizer only sees the scans made on their events (and, for their own controllers, the
    // unreadable QR that belong to no event)
    const ids = controllers.map((c) => c.id);
    const scansWhere = { controllerId: { in: ids }, ...this.scansScope(organizerId, organizerRole) };
    const [allScans, validScans, pending] = ids.length
      ? await Promise.all([
          this.prisma.scanValidation.groupBy({
            by: ['controllerId'],
            where: scansWhere,
            _count: { _all: true },
            _max: { scannedAt: true },
          }),
          this.prisma.scanValidation.groupBy({
            by: ['controllerId'],
            where: { ...scansWhere, result: ScanResult.VALID },
            _count: { _all: true },
          }),
          this.prisma.controllerEvent.groupBy({
            by: ['controllerId'],
            where: { controllerId: { in: ids }, acceptedAt: null, ...mine },
            _count: { _all: true },
          }),
        ])
      : [[], [], []];
    const totals = new Map(allScans.map((g) => [g.controllerId, g]));
    const valid = new Map(validScans.map((g) => [g.controllerId, g._count._all]));
    const waiting = new Map(pending.map((g) => [g.controllerId, g._count._all]));

    return {
      data: controllers.map(({ _count, invitationToken, ...c }) => ({
        ...c,
        // Added by another organizer: only their events here are this organizer's to manage
        guest: !admin && c.organizerId !== organizerId,
        invitationPending: !!invitationToken,
        eventsCount: _count.controllerEvents,
        pendingEventsCount: waiting.get(c.id) ?? 0,
        totalScans: totals.get(c.id)?._count._all ?? 0,
        validScans: valid.get(c.id) ?? 0,
        lastScanAt: totals.get(c.id)?._max.scannedAt ?? null,
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(controllerId: string, organizerId: string, organizerRole: Role) {
    await this.loadForOrganizer(controllerId, organizerId, organizerRole);
    const admin = this.isAdmin(organizerRole);
    const controller = await this.prisma.controller.findUnique({
      where: { id: controllerId },
      include: {
        // Other organizers' events stay theirs
        controllerEvents: {
          where: admin ? {} : { event: { organizerId } },
          include: {
            event: { select: { id: true, name: true, status: true, startDate: true } },
          },
        },
        _count: {
          select: {
            scanValidations: { where: this.scansScope(organizerId, organizerRole) },
          },
        },
      },
    });

    // Never the secrets: password, session and invitation tokens
    const { password, refreshToken, invitationToken, ...safeController } = controller;
    return {
      ...safeController,
      controllerEvents: controller.controllerEvents.map(({ invitationToken: _t, ...ce }) => ({
        ...ce,
        pending: !ce.acceptedAt,
      })),
      guest: !admin && controller.organizerId !== organizerId,
      invitationPending: !!invitationToken,
    };
  }

  async update(
    controllerId: string,
    organizerId: string,
    organizerRole: Role,
    dto: UpdateControllerDto,
  ) {
    const { controller, home } = await this.loadForOrganizer(controllerId, organizerId, organizerRole);
    const changesName = !!dto.name && dto.name !== controller.name;
    const changesAccess = dto.isActive !== undefined && dto.isActive !== controller.isActive;
    if (!changesName && !changesAccess) {
      const { id, name, email, isActive, organizerId: owner, updatedAt } = controller;
      return { id, name, email, isActive, organizerId: owner, updatedAt };
    }
    // Name and access belong to the organizer who added them; the others choose their events
    if (!home) {
      throw new ForbiddenException(
        'Ce contrôleur a été ajouté par un autre organisateur : vous pouvez seulement choisir vos événements.',
      );
    }

    // Switching one back on takes a place of the plan again
    if (dto.isActive === true && !controller.isActive) {
      await this.subscriptions.assertCanAddController(controller.organizerId);
    }
    // Switching off cuts the access everywhere: not while other organizers count on them
    if (dto.isActive === false && controller.isActive && (await this.worksElsewhere(controllerId, controller.organizerId))) {
      throw new ConflictException(
        'Ce contrôleur travaille aussi pour d’autres organisateurs : retirez-le de vos événements plutôt que de le désactiver.',
      );
    }

    return this.prisma.controller.update({
      where: { id: controllerId },
      data: {
        ...(dto.name && { name: dto.name }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
      select: {
        id: true, name: true, email: true, isActive: true, organizerId: true, updatedAt: true,
      },
    });
  }

  async delete(controllerId: string, organizerId: string, organizerRole: Role) {
    const { controller, home } = await this.loadForOrganizer(controllerId, organizerId, organizerRole);

    // Working for other organizers too: only taken off this organizer's events. If they were
    // this organizer's, they now belong to one of the others
    if (!this.isAdmin(organizerRole)) {
      const elsewhere = await this.prisma.controllerEvent.findFirst({
        where: { controllerId, event: { organizerId: { not: organizerId } } },
        orderBy: { acceptedAt: { sort: 'desc', nulls: 'last' } },
        select: { event: { select: { organizerId: true } } },
      });
      if (!home || elsewhere) {
        await this.prisma.$transaction([
          this.prisma.controllerEvent.deleteMany({ where: { controllerId, event: { organizerId } } }),
          ...(home && elsewhere
            ? [this.prisma.controller.update({ where: { id: controllerId }, data: { organizerId: elsewhere.event.organizerId } })]
            : []),
        ]);
        return { deleted: false, removed: true, message: 'Contrôleur retiré de vos événements.' };
      }
    }

    // Scans keep their controller (statistics, ticket history): one who already scanned is
    // switched off and taken off every event instead of being deleted
    const scans = await this.prisma.scanValidation.count({ where: { controllerId } });
    if (scans > 0) {
      await this.prisma.$transaction([
        this.prisma.controllerEvent.deleteMany({ where: { controllerId } }),
        this.prisma.controller.update({
          where: { id: controller.id },
          data: { isActive: false, refreshToken: null, invitationToken: null },
        }),
      ]);
      return { deleted: false, deactivated: true, message: 'Contrôleur désactivé : ses scans restent dans vos statistiques.' };
    }

    await this.prisma.controller.delete({ where: { id: controllerId } });
    return { deleted: true, message: 'Contrôleur supprimé.' };
  }

  async assignEvent(
    controllerId: string,
    organizerId: string,
    organizerRole: Role,
    dto: AssignEventDto,
  ) {
    const { controller } = await this.loadForOrganizer(controllerId, organizerId, organizerRole);

    const event = await this.prisma.event.findUnique({ where: { id: dto.eventId } });
    if (!event) throw new NotFoundException('Event not found');

    if (!this.isAdmin(organizerRole) && event.organizerId !== organizerId) {
      throw new ForbiddenException('Event does not belong to you');
    }

    const existing = await this.prisma.controllerEvent.findUnique({
      where: {
        controllerId_eventId: { controllerId, eventId: dto.eventId },
      },
    });

    if (existing?.acceptedAt) {
      throw new ConflictException('Controller is already assigned to this event');
    }

    // Someone who does not work for this organizer yet accepts first
    if (!(await this.worksFor(controller, event.organizerId))) {
      await this.inviteToEvents(controller, event.organizerId, [dto.eventId]);
      return { message: 'Invitation sent', pending: true };
    }

    await this.prisma.controllerEvent.upsert({
      where: { controllerId_eventId: { controllerId, eventId: dto.eventId } },
      create: { controllerId, eventId: dto.eventId, acceptedAt: new Date() },
      update: { acceptedAt: new Date(), invitationToken: null },
    });

    return { message: 'Controller assigned to event successfully' };
  }

  async unassignEvent(controllerId: string, organizerId: string, organizerRole: Role, eventId: string) {
    await this.loadForOrganizer(controllerId, organizerId, organizerRole);

    await this.prisma.controllerEvent.deleteMany({
      where: { controllerId, eventId, ...(this.isAdmin(organizerRole) ? {} : { event: { organizerId } }) },
    });

    return { message: 'Controller unassigned from event successfully' };
  }

  async controllerLogin(email: string, password: string) {
    return this.authService.controllerLogin(email, password);
  }

  /**
   * Adds a controller by e-mail. A new address gets an invitation to choose a password. An
   * address that already has an account (controller or ZAYA account) is not created again: the
   * events are added to it and the person accepts them with one click on the link received —
   * unless they already work for this organizer, then the events are theirs at once.
   */
  async invite(organizerId: string, dto: InviteControllerDto) {
    // Like assignEvent: an organizer's controller only scans that organizer's events.
    // Event ids are public, and this used to attach a controller to anyone's event.
    const eventIds = [...new Set(dto.eventIds ?? [])];
    if (eventIds.length) {
      const owned = await this.prisma.event.count({ where: { id: { in: eventIds }, organizerId } });
      if (owned !== eventIds.length) throw new ForbiddenException('Event does not belong to you');
    }
    const email = dto.email.trim();
    const existing = await this.prisma.controller.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });

    if (!existing) {
      await this.subscriptions.assertCanAddController(organizerId);
      const existingUser = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      if (existingUser) {
        // Signs in with their ZAYA account (controllerLogin falls back to its password)
        const controller = await this.prisma.controller.create({
          data: {
            name: dto.name || `${existingUser.firstName} ${existingUser.lastName}`,
            email: existingUser.email,
            organizerId,
            isActive: true,
          },
        });
        if (!eventIds.length) {
          await this.sendAlreadyActiveEmail(controller.email, controller.name);
          return { message: 'Controller activated (existing account)', id: controller.id };
        }
        await this.inviteToEvents(controller, organizerId, eventIds);
        return { message: 'Invitation to accept sent (existing account)', id: controller.id, pending: true };
      }

      const invitationToken = crypto.randomBytes(32).toString('hex');
      const controller = await this.prisma.controller.create({
        data: { name: dto.name, email, organizerId, isActive: false, invitationToken, invitedAt: new Date() },
      });
      // Choosing the password accepts the events too
      await this.addAccepted(controller.id, eventIds);
      await this.sendInvitationEmail(email, dto.name, invitationToken);
      return { message: 'Invitation sent', id: controller.id };
    }

    const home = existing.organizerId === organizerId;
    // Invitation not accepted yet (expired or lost): inviting again sends a new link
    if (home && !existing.isActive && existing.invitationToken) {
      const invitationToken = crypto.randomBytes(32).toString('hex');
      const controller = await this.prisma.controller.update({
        where: { id: existing.id },
        data: { name: dto.name || existing.name, invitationToken, invitedAt: new Date() },
      });
      await this.addAccepted(controller.id, eventIds);
      await this.sendInvitationEmail(controller.email, controller.name, invitationToken);
      return { message: 'Invitation sent', id: controller.id };
    }

    // Already in the team (switched on): the new events are theirs at once
    if (existing.isActive && (await this.worksFor(existing, organizerId))) {
      if (!eventIds.length) throw new ConflictException('Ce contrôleur fait déjà partie de votre équipe.');
      const added = await this.addAccepted(existing.id, eventIds);
      if (!added.length) throw new ConflictException('Ce contrôleur est déjà affecté à ces événements.');
      await this.sendAddedEmail(existing.email, existing.name, organizerId, added);
      return { message: 'Controller added to the events', id: existing.id };
    }

    // An account of someone else's team (or one switched off): they accept the events first
    if (!eventIds.length) {
      throw new BadRequestException('Choisissez au moins un événement : la personne recevra un lien pour l’accepter.');
    }
    const counted = home
      ? existing.isActive || !!existing.invitationToken
      : (await this.prisma.controllerEvent.count({ where: { controllerId: existing.id, event: { organizerId } } })) > 0;
    if (!counted) await this.subscriptions.assertCanAddController(organizerId);
    const pending = await this.inviteToEvents(existing, organizerId, eventIds);
    if (!pending) throw new ConflictException('Ce contrôleur est déjà affecté à ces événements.');
    return { message: 'Invitation to accept sent (existing account)', id: existing.id, pending: true };
  }

  /** The link works 7 days, as the e-mail says; the organizer can invite again after */
  private invitationExpired(controller: { invitedAt: Date | null }) {
    return !controller.invitedAt || Date.now() - controller.invitedAt.getTime() > INVITATION_TTL_MS;
  }

  async getInvitation(token: string) {
    const controller = await this.prisma.controller.findUnique({
      where: { invitationToken: token },
      include: { organizer: { select: { firstName: true, lastName: true } } },
    });
    if (controller) {
      if (this.invitationExpired(controller)) throw new NotFoundException('Invitation not found or expired');
      if (controller.isActive) throw new BadRequestException('Invitation already accepted');
      return {
        kind: 'account' as const,
        name: controller.name,
        email: controller.email,
        organizerName: `${controller.organizer.firstName} ${controller.organizer.lastName}`,
        needsPassword: true,
      };
    }

    const invitation = await this.eventInvitation(token);
    return {
      kind: 'events' as const,
      name: invitation.controller.name,
      email: invitation.controller.email,
      organizerName: invitation.organizerName,
      events: invitation.events,
      needsPassword: invitation.needsPassword,
    };
  }

  async acceptInvitation(token: string, dto: AcceptInvitationDto) {
    const controller = await this.prisma.controller.findUnique({
      where: { invitationToken: token },
    });
    if (controller) {
      if (this.invitationExpired(controller)) throw new NotFoundException('Invitation not found or expired');
      if (controller.isActive) throw new BadRequestException('Invitation already accepted');
      if (!dto.password) throw new BadRequestException('Choisissez un mot de passe');

      const hashedPassword = await bcrypt.hash(dto.password, 12);
      await this.prisma.controller.update({
        where: { id: controller.id },
        data: { password: hashedPassword, isActive: true, invitationToken: null },
      });
      return { message: 'Account activated successfully' };
    }

    const invitation = await this.eventInvitation(token);
    const c = invitation.controller;
    if (invitation.needsPassword && !dto.password) throw new BadRequestException('Choisissez un mot de passe');

    // Switched off by the organizer who had added them: they now work for the one inviting,
    // and no longer reach the events of the one who switched them off
    const takenOver = !c.isActive && !c.invitationToken;
    await this.prisma.$transaction([
      ...(takenOver
        ? [this.prisma.controllerEvent.deleteMany({ where: { controllerId: c.id, event: { organizerId: c.organizerId } } })]
        : []),
      this.prisma.controllerEvent.updateMany({
        where: { controllerId: c.id, invitationToken: token, acceptedAt: null },
        data: { acceptedAt: new Date(), invitationToken: null },
      }),
      this.prisma.controller.update({
        where: { id: c.id },
        data: {
          isActive: true,
          invitationToken: null,
          ...(takenOver && { organizerId: invitation.organizerId }),
          ...(invitation.needsPassword && { password: await bcrypt.hash(dto.password, 12) }),
        },
      }),
    ]);
    return { message: 'Invitation accepted', events: invitation.events.length };
  }

  // ── Teams across organizers ─────────────────────────────────────────────

  private isAdmin(role: Role) {
    return role === Role.ADMIN || role === Role.SUPER_ADMIN;
  }

  /**
   * Scans an organizer sees: those on their events, and for their own controllers the
   * unreadable QR codes (they belong to no event)
   */
  private scansScope(organizerId: string, organizerRole: Role) {
    if (this.isAdmin(organizerRole)) return {};
    return { OR: [{ ticket: { event: { organizerId } } }, { ticketId: null, controller: { organizerId } }] };
  }

  /** Controllers an organizer sees: their own, and those on (or invited to) their events */
  private teamWhere(organizerId: string) {
    return { OR: [{ organizerId }, { controllerEvents: { some: { event: { organizerId } } } }] };
  }

  /** The controller, if this organizer may see it; `home`: the organizer who added them */
  private async loadForOrganizer(controllerId: string, organizerId: string, organizerRole: Role) {
    const controller = await this.prisma.controller.findUnique({ where: { id: controllerId } });
    if (!controller) throw new NotFoundException('Controller not found');
    const home = controller.organizerId === organizerId || this.isAdmin(organizerRole);
    if (!home) {
      const onMyEvents = await this.prisma.controllerEvent.count({
        where: { controllerId, event: { organizerId } },
      });
      if (!onMyEvents) throw new ForbiddenException('Access denied');
    }
    return { controller, home };
  }

  /** Works for this organizer: added by them, or has accepted one of their events */
  private async worksFor(controller: { id: string; organizerId: string }, organizerId: string) {
    if (controller.organizerId === organizerId) return true;
    const accepted = await this.prisma.controllerEvent.count({
      where: { controllerId: controller.id, acceptedAt: { not: null }, event: { organizerId } },
    });
    return accepted > 0;
  }

  private async worksElsewhere(controllerId: string, organizerId: string) {
    const other = await this.prisma.controllerEvent.count({
      where: { controllerId, event: { organizerId: { not: organizerId } } },
    });
    return other > 0;
  }

  /** Puts the controller on these events at once; returns the events that were new to them */
  private async addAccepted(controllerId: string, eventIds: string[]) {
    if (!eventIds.length) return [];
    const already = await this.prisma.controllerEvent.findMany({
      where: { controllerId, eventId: { in: eventIds }, acceptedAt: { not: null } },
      select: { eventId: true },
    });
    const added = eventIds.filter((id) => !already.some((a) => a.eventId === id));
    const now = new Date();
    await this.prisma.$transaction([
      // Invitations still waiting on these events count as accepted
      this.prisma.controllerEvent.updateMany({
        where: { controllerId, eventId: { in: added }, acceptedAt: null },
        data: { acceptedAt: now, invitationToken: null },
      }),
      this.prisma.controllerEvent.createMany({
        data: added.map((eventId) => ({ controllerId, eventId, acceptedAt: now })),
        skipDuplicates: true,
      }),
    ]);
    return added;
  }

  /**
   * Invites an existing account to some of an organizer's events: they wait, unscannable, until
   * the person accepts with the link sent. Events already waiting share one link, renewed with
   * the e-mail. Returns how many events wait (0: they were all accepted already).
   */
  private async inviteToEvents(
    controller: { id: string; name: string; email: string },
    organizerId: string,
    eventIds: string[],
  ) {
    const rows = await this.prisma.controllerEvent.findMany({
      where: { controllerId: controller.id, event: { organizerId } },
      select: { eventId: true, acceptedAt: true },
    });
    const toAdd = eventIds.filter((id) => !rows.some((r) => r.eventId === id));
    const waiting = rows.filter((r) => !r.acceptedAt).map((r) => r.eventId);
    if (!toAdd.length && !eventIds.some((id) => waiting.includes(id))) return 0;

    const invitationToken = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.controllerEvent.updateMany({
        where: { controllerId: controller.id, acceptedAt: null, event: { organizerId } },
        data: { invitationToken, assignedAt: now },
      }),
      this.prisma.controllerEvent.createMany({
        data: toAdd.map((eventId) => ({ controllerId: controller.id, eventId, invitationToken, assignedAt: now })),
        skipDuplicates: true,
      }),
    ]);

    const events = await this.prisma.event.findMany({
      where: { id: { in: [...waiting, ...toAdd] } },
      select: { name: true, startDate: true, timeZone: true },
      orderBy: { startDate: 'asc' },
    });
    await this.sendEventInvitationEmail(controller.email, controller.name, organizerId, events, invitationToken);
    return events.length;
  }

  /** The events waiting behind a link, who invites, and whether a password is still needed */
  private async eventInvitation(token: string) {
    const rows = await this.prisma.controllerEvent.findMany({
      where: { invitationToken: token, acceptedAt: null },
      include: {
        controller: true,
        event: {
          select: {
            id: true, name: true, startDate: true, venue: true, city: true, organizerId: true,
            organizer: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { event: { startDate: 'asc' } },
    });
    const newest = rows.reduce<Date | null>((d, r) => (!d || r.assignedAt > d ? r.assignedAt : d), null);
    if (!rows.length || this.invitationExpired({ invitedAt: newest })) {
      throw new NotFoundException('Invitation not found or expired');
    }
    const controller = rows[0].controller;
    const organizer = rows[0].event.organizer;
    // No password of their own and no ZAYA account: they choose one while accepting
    const user = controller.password
      ? null
      : await this.prisma.user.findFirst({
          where: { email: { equals: controller.email, mode: 'insensitive' } },
          select: { id: true },
        });
    return {
      controller,
      organizerId: rows[0].event.organizerId,
      organizerName: `${organizer.firstName} ${organizer.lastName}`.trim(),
      events: rows.map(({ event: { organizer: _o, organizerId: _id, ...e } }) => e),
      needsPassword: !controller.password && !user,
    };
  }

  private async organizerName(organizerId: string) {
    const o = await this.prisma.user.findUnique({ where: { id: organizerId }, select: { firstName: true, lastName: true } });
    return `${o?.firstName ?? ''} ${o?.lastName ?? ''}`.trim() || 'Un organisateur';
  }

  private eventLines(events: { name: string; startDate: Date; timeZone?: string | null }[]) {
    return events.map((e) => {
      const day = e.startDate.toLocaleDateString('fr-FR', {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: e.timeZone || DEFAULT_TIME_ZONE,
      });
      return [e.name, day] as [string, string];
    });
  }

  private async sendEventInvitationEmail(
    email: string,
    name: string,
    organizerId: string,
    events: { name: string; startDate: Date; timeZone?: string | null }[],
    token: string,
  ) {
    const frontendUrl = this.configService.get<string>('FRONTEND_URL') || 'https://app.zaya.live';
    const acceptUrl = `${frontendUrl}/invite/controller/${token}`;
    const firstName = name.split(' ')[0];
    const organizer = await this.organizerName(organizerId);
    const lines = this.eventLines(events);
    const one = events.length === 1;
    try {
      await this.mailer.sendMail({
        from: this.configService.get<string>('email.from'),
        to: email,
        subject: `${organizer} vous invite à contrôler ${one ? events[0].name : `${events.length} événements`} — ZAYA`,
        html: emailLayout({
          preheader: 'Acceptez en un clic pour scanner les billets à l’entrée.',
          eyebrow: 'Contrôle d’accès',
          title: `Bonjour ${firstName}`,
          body:
            p(`<strong>${esc(organizer)}</strong> vous invite à contrôler les entrées de ${one ? 'cet événement' : 'ces événements'} :`) +
            details(lines.map(([n, d]) => [esc(d), esc(n)])) +
            p('Vous avez déjà un compte ZAYA : acceptez l’invitation, puis connectez-vous comme d’habitude sur le site ou dans l’application ZCONTRÔLE.') +
            button('Accepter l’invitation', acceptUrl) +
            note('Ce lien expire dans 7 jours. Tant que vous ne l’avez pas accepté, ces événements n’apparaissent pas dans votre espace. Si vous n’attendiez pas ce message, ignorez-le.'),
          reason: 'Vous recevez cet e-mail parce qu’un organisateur vous a invité(e) comme contrôleur sur ZAYA.',
        }),
        text: emailText('Invitation à contrôler', [
          `Bonjour ${firstName},`,
          `${organizer} vous invite à contrôler les entrées de :`,
          ...lines.map(([n, d]) => `- ${n} (${d})`),
          'Acceptez l’invitation :',
          acceptUrl,
          'Ce lien expire dans 7 jours.',
        ]),
      });
    } catch (err) {
      this.logger.warn('sendEventInvitationEmail failed', (err as Error)?.message);
    }
  }

  private async sendAddedEmail(email: string, name: string, organizerId: string, eventIds: string[]) {
    const loginUrl = `${this.configService.get<string>('FRONTEND_URL') || 'https://app.zaya.live'}/auth/controller-login`;
    const firstName = name.split(' ')[0];
    const organizer = await this.organizerName(organizerId);
    const events = await this.prisma.event.findMany({
      where: { id: { in: eventIds } },
      select: { name: true, startDate: true, timeZone: true },
      orderBy: { startDate: 'asc' },
    });
    const lines = this.eventLines(events);
    try {
      await this.mailer.sendMail({
        from: this.configService.get<string>('email.from'),
        to: email,
        subject: `Nouvel événement à contrôler — ZAYA`,
        html: emailLayout({
          preheader: 'Il apparaît déjà dans votre espace contrôleur.',
          eyebrow: 'Contrôle d’accès',
          title: `Bonjour ${firstName}`,
          body:
            p(`<strong>${esc(organizer)}</strong> vous a ajouté(e) comme contrôleur de :`) +
            details(lines.map(([n, d]) => [esc(d), esc(n)])) +
            p('Il apparaît déjà dans votre espace, sur le site et dans l’application ZCONTRÔLE.') +
            button('Accéder à l’espace contrôleur', loginUrl),
          reason: 'Vous recevez cet e-mail parce qu’un organisateur vous a ajouté(e) comme contrôleur sur ZAYA.',
        }),
        text: emailText('Nouvel événement à contrôler', [
          `Bonjour ${firstName},`,
          `${organizer} vous a ajouté(e) comme contrôleur de :`,
          ...lines.map(([n, d]) => `- ${n} (${d})`),
          loginUrl,
        ]),
      });
    } catch (err) {
      this.logger.warn('sendAddedEmail failed', (err as Error)?.message);
    }
  }

  private async sendAlreadyActiveEmail(email: string, name: string) {
    const firstName = name.split(' ')[0];
    const loginUrl = `${this.configService.get<string>('FRONTEND_URL') || 'https://app.zaya.live'}/auth/controller-login`;
    try {
      await this.mailer.sendMail({
        from: this.configService.get<string>('email.from'),
        to: email,
        subject: 'Accès contrôleur activé — ZAYA',
        html: emailLayout({
          preheader: 'Vous pouvez contrôler les entrées avec votre compte ZAYA.',
          eyebrow: 'Contrôle d’accès',
          title: `Bonjour ${firstName}`,
          body:
            p('Vous avez été ajouté(e) comme <strong>contrôleur de billets</strong> sur ZAYA.') +
            p('Votre accès est déjà actif : connectez-vous avec votre adresse e-mail et votre mot de passe ZAYA habituel, sur le site ou dans l’application ZCONTRÔLE.') +
            button('Accéder à l’espace contrôleur', loginUrl) +
            note('Si vous n’attendiez pas ce message, contactez l’organisateur qui vous a ajouté(e).'),
          reason: 'Vous recevez cet e-mail parce qu’un organisateur vous a ajouté(e) comme contrôleur sur ZAYA.',
        }),
        text: emailText('Accès contrôleur activé', [
          `Bonjour ${firstName},`,
          'Vous avez été ajouté(e) comme contrôleur de billets sur ZAYA. Connectez-vous avec votre compte habituel :',
          loginUrl,
        ]),
      });
    } catch (err) {
      this.logger.warn('sendAlreadyActiveEmail failed', (err as Error)?.message);
    }
  }

  private async sendInvitationEmail(email: string, name: string, token: string) {
    const frontendUrl = this.configService.get<string>('FRONTEND_URL') || 'https://app.zaya.live';
    const joinUrl = `${frontendUrl}/invite/controller/${token}`;
    const firstName = name.split(' ')[0];
    try {
      await this.mailer.sendMail({
        from: this.configService.get<string>('email.from'),
        to: email,
        subject: 'Invitation contrôleur — ZAYA',
        html: emailLayout({
          preheader: 'Activez votre compte de contrôleur de billets.',
          eyebrow: 'Invitation',
          title: `Bonjour ${firstName}`,
          body:
            p('Vous êtes invité(e) à rejoindre ZAYA comme <strong>contrôleur de billets</strong> : vous scannerez les billets et les badges à l’entrée des événements.') +
            p('Choisissez votre mot de passe pour activer votre compte :') +
            button('Activer mon compte', joinUrl) +
            note('Ce lien est à usage unique et expire dans 7 jours. Si vous n’attendiez pas cette invitation, ignorez cet e-mail.'),
          reason: 'Vous recevez cet e-mail parce qu’un organisateur vous a invité(e) comme contrôleur sur ZAYA.',
        }),
        text: emailText('Invitation contrôleur', [
          `Bonjour ${firstName},`,
          'Vous êtes invité(e) à rejoindre ZAYA comme contrôleur de billets. Activez votre compte :',
          joinUrl,
          'Ce lien expire dans 7 jours.',
        ]),
      });
    } catch (err) {
      this.logger.warn('sendInvitationEmail failed', (err as Error)?.message);
    }
  }


  async getControllerStats(controllerId: string, organizerId: string, organizerRole: Role) {
    const { controller } = await this.loadForOrganizer(controllerId, organizerId, organizerRole);
    const scope = { controllerId, ...this.scansScope(organizerId, organizerRole) };

    const [totalScans, validScans, invalidScans, usedScans] = await Promise.all([
      this.prisma.scanValidation.count({ where: scope }),
      this.prisma.scanValidation.count({ where: { ...scope, result: 'VALID' } }),
      this.prisma.scanValidation.count({ where: { ...scope, result: 'INVALID' } }),
      this.prisma.scanValidation.count({ where: { ...scope, result: 'ALREADY_USED' } }),
    ]);

    return {
      controllerId,
      controllerName: controller.name,
      totalScans,
      validScans,
      invalidScans,
      alreadyUsedScans: usedScans,
    };
  }
}
