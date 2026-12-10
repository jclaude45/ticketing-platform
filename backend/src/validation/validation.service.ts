import { Injectable, ForbiddenException, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { rotationCodeValid, rotationRequired } from '../qrcode/ticket-rotation';
import { QrcodeService } from '../qrcode/qrcode.service';
import { OrganizerAlertsService } from '../notifications/organizer-alerts.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ScanTicketDto, OfflineScanDto } from './dto/scan-ticket.dto';
import { ScanResult, TicketStatus, Role } from '@prisma/client';
import { logTicketAction } from '../audit/ticket-history';
import { dayBounds, eventDay, formatDaysFr } from '../tickets/event-days';

/**
 * QR codes now carry the server's signed `t` field; a wrong one is always refused. From
 * TICKET_QR_TAG_REQUIRED_SINCE (ISO date) a ticket issued after it must carry it. Unset
 * until every ZCONTRÔLE in use sends it for manual guest check-ins (it rebuilds the QR from
 * the id and serial). Tickets issued before keep entering on their id + serial.
 */
const qrTagRequiredSince = (() => {
  const d = new Date(process.env.TICKET_QR_TAG_REQUIRED_SINCE ?? '');
  return Number.isNaN(d.getTime()) ? null : d;
})();

@Injectable()
export class ValidationService {
  private readonly logger = new Logger(ValidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly qrcodeService: QrcodeService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly organizerAlerts: OrganizerAlertsService,
  ) {}

  // Returns a Controller.id valid for ScanValidation FK.
  // Organizers/admins don't have Controller rows — create one on first use.
  private async resolveControllerIdForScan(userId: string, callerRole: Role): Promise<string> {
    if (callerRole !== Role.ORGANIZER && callerRole !== Role.ADMIN && callerRole !== Role.SUPER_ADMIN) {
      return userId; // already a Controller ID
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    if (!user) throw new ForbiddenException('User not found');

    const existing = await this.prisma.controller.findUnique({ where: { email: user.email } });
    if (existing) return existing.id;

    const created = await this.prisma.controller.create({
      data: {
        name: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.email,
        email: user.email,
        password: '',
        isActive: true,
        organizerId: userId,
      },
    });
    return created.id;
  }

  async scanTicket(
    userId: string,
    eventId: string,
    dto: ScanTicketDto,
    ipAddress?: string,
    callerRole?: Role,
    /** When the scan really happened (offline sync): the "event ended" check uses it */
    scannedAt?: Date,
    /** Sent by the offline sync: the phone already let the holder in */
    synced = false,
  ) {
    // ORGANIZER and ADMIN can scan any event they own without being in ControllerEvent table
    const isPrivileged = callerRole === Role.ORGANIZER || callerRole === Role.ADMIN || callerRole === Role.SUPER_ADMIN;

    // Resolve to a valid Controller table ID for ScanValidation FK
    const controllerId = await this.resolveControllerIdForScan(userId, callerRole ?? Role.CONTROLLER as any);

    if (!isPrivileged) {
      const controllerEvent = await this.prisma.controllerEvent.findUnique({
        where: { controllerId_eventId: { controllerId, eventId } },
        include: { event: { select: { id: true, name: true, status: true } } },
      });
      if (!controllerEvent?.acceptedAt) {
        throw new ForbiddenException('You are not authorized to scan tickets for this event');
      }
    } else {
      const event = await this.prisma.event.findFirst({
        where: { id: eventId, organizerId: userId },
      });
      if (!event && callerRole !== Role.ADMIN && callerRole !== Role.SUPER_ADMIN) {
        throw new ForbiddenException('You are not the organizer of this event');
      }
    }

    // Parse QR code — supports v2 compact format {"id","sn","v":"2"} and legacy v1 {"p","s","v":"1"}
    let ticketId: string;
    let serialNumber: string;
    let tag: unknown;
    /** Code of the moment of a rotating QR (ZAYA app, « app only » events) */
    let rotation: unknown;
    let isLegacyV1 = false;

    try {
      const raw = JSON.parse(dto.qrContent);
      if (raw.v === '2') {
        // V2 compact: id + serial, and the server's tag on tickets issued since it exists
        ticketId = raw.id;
        serialNumber = raw.sn;
        tag = raw.t;
        rotation = raw.r;
      } else {
        // V1 legacy: full payload + RSA signature embedded in QR
        const payloadData = JSON.parse(raw.p);
        ticketId = payloadData.tid;
        serialNumber = payloadData.sn;
        isLegacyV1 = true;
      }
      if (typeof ticketId !== 'string' || typeof serialNumber !== 'string' || !ticketId || !serialNumber) throw new Error('missing fields');
    } catch {
      const scanRecord = await this.recordScan(controllerId, null, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: 'Invalid QR code format',
        scanId: scanRecord.id,
      };
    }

    // Both the id and the serial must match: the serial is printed on the ticket, so
    // finding the ticket by either one let a made-up QR reach (and block) a real ticket
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, serialNumber, eventId },
      include: {
        event: {
          select: { id: true, name: true, status: true, endDate: true, organizerId: true, timeZone: true, appOnlyTickets: true },
        },
        template: { select: { name: true, color: true, validDays: true } },
      },
    });

    if (!ticket) {
      const scanRecord = await this.recordScan(controllerId, null, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: 'Ticket not found for this event',
        scanId: scanRecord.id,
      };
    }

    // An offline scan cannot have happened before the ticket existed: the phone's clock is wrong
    if (scannedAt && scannedAt < ticket.createdAt) scannedAt = undefined;

    // Proof that ZAYA issued this QR. A bad one is refused without touching the ticket:
    // whoever made the copy must not be able to get the real ticket blocked.
    let forged = false;
    if (isLegacyV1) {
      // V1 (legacy): signature embedded in the QR, checked with the organizer's key
      const organizerKeyPair = await this.prisma.keyPair.findFirst({
        where: { organizerId: ticket.event.organizerId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });
      forged = !organizerKeyPair || !this.qrcodeService.verifyQRCode(dto.qrContent, organizerKeyPair.publicKey).isValid;
    } else if (tag !== undefined || (qrTagRequiredSince && ticket.createdAt >= qrTagRequiredSince)) {
      forged = !QrcodeService.ticketQrTagValid(ticket.id, tag);
    }
    if (forged) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.FRAUDULENT, dto, ipAddress);
      await this.broadcastScanResult(eventId, ScanResult.FRAUDULENT, ticket, scanRecord.id);
      this.logger.warn(`Forged QR for ticket ${ticket.serialNumber} at event ${eventId}`);
      return {
        result: ScanResult.FRAUDULENT,
        message: 'Fraudulent ticket detected - invalid cryptographic signature',
        scanId: scanRecord.id,
      };
    }

    // « App only » event: a bought ticket enters with the code of the moment shown by the ZAYA
    // app. A fixed QR (screenshot, old PDF) is turned away without touching the ticket: its
    // holder can still come in with the app. A scan synced from an offline phone was checked
    // there; its time is known only roughly, so the phone's answer stands.
    if (rotationRequired(ticket.event, ticket) && !(synced && rotation !== undefined)
      && !rotationCodeValid(eventId, ticket.id, ticket.serialNumber, rotation, scannedAt ?? new Date())) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: rotation === undefined
          ? 'Billet à présenter dans l’app ZAYA : son QR change toutes les 30 secondes (capture ou PDF refusés)'
          : 'QR expiré : demandez d’ouvrir le billet dans l’app ZAYA (capture d’écran, ou heure du téléphone fausse)',
        scanId: scanRecord.id,
      };
    }

    // Validity days of the tariff: several days = a pass, one entry per day
    const validDays = ticket.template.validDays ?? [];
    const isPass = validDays.length > 1;

    // Check ticket status (a pass already used another day can come back)
    if (ticket.status === TicketStatus.USED && !isPass) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.ALREADY_USED, dto, ipAddress);
      await this.broadcastScanResult(eventId, ScanResult.ALREADY_USED, ticket, scanRecord.id);
      return {
        result: ScanResult.ALREADY_USED,
        message: 'Ticket has already been used',
        scanId: scanRecord.id,
        checkedInAt: ticket.checkedInAt,
      };
    }

    if (ticket.status === TicketStatus.CANCELLED) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: 'Ticket has been cancelled',
        scanId: scanRecord.id,
      };
    }

    if (ticket.status === TicketStatus.FRAUDULENT) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.FRAUDULENT, dto, ipAddress);
      return {
        result: ScanResult.FRAUDULENT,
        message: 'Ticket is marked as fraudulent',
        scanId: scanRecord.id,
      };
    }

    if (ticket.status === TicketStatus.INVITED) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: 'Invitation not confirmed by the guest yet',
        scanId: scanRecord.id,
      };
    }

    if (ticket.status !== TicketStatus.VALID && ticket.status !== TicketStatus.PENDING && !(isPass && ticket.status === TicketStatus.USED)) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.INVALID, dto, ipAddress);
      return {
        result: ScanResult.INVALID,
        message: `Ticket status is ${ticket.status}`,
        scanId: scanRecord.id,
      };
    }

    // Check for event expiry (at the time of the scan, not of an offline sync)
    const now = scannedAt ?? new Date();

    // Wrong day for this tariff (French message, shown as is by the scanner app)
    // The day at the venue (the event's zone)
    const today = eventDay(now, ticket.event.timeZone);
    if (validDays.length > 0 && !validDays.includes(today)) {
      const past = today > validDays[validDays.length - 1];
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.EXPIRED, dto, ipAddress);
      return {
        result: ScanResult.EXPIRED,
        // "oct." already ends with a dot
        message: `Ce billet ${past ? 'était' : 'est'} valable ${formatDaysFr(validDays)}`.replace(/\.?$/, '.'),
        scanId: scanRecord.id,
      };
    }
    if (ticket.event.endDate && now > ticket.event.endDate) {
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.EXPIRED, dto, ipAddress);
      return {
        result: ScanResult.EXPIRED,
        message: 'Event has ended',
        scanId: scanRecord.id,
      };
    }

    // A pass enters once a day: refused only if it already entered today. The check and the
    // entry are made under a lock on the ticket: two doors scanning the same pass at the same
    // moment (or two phones syncing) cannot both let it in.
    if (isPass) {
      const { start, end } = dayBounds(today, ticket.event.timeZone);
      const entryAt = scannedAt ?? new Date();
      const entry = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ticket.id}, 0))`;
        const enteredToday = await tx.scanValidation.findFirst({
        where: {
          ticketId: ticket.id,
          result: ScanResult.VALID,
          OR: [
            { offlineScannedAt: { gte: start, lt: end } },
            { offlineScannedAt: null, scannedAt: { gte: start, lt: end } },
          ],
        },
        orderBy: { scannedAt: 'asc' },
        });
        if (enteredToday) return { enteredToday };
        // Entry of the day: the ticket shows as used, with the latest entry time
        await tx.ticket.update({ where: { id: ticket.id }, data: { status: TicketStatus.USED, checkedInAt: entryAt } });
        // The day it counts for is written now, inside the lock (an offline sync used to add it after)
        const scan = await tx.scanValidation.create({
          data: {
            ticketId: ticket.id, controllerId, result: ScanResult.VALID, deviceId: dto.deviceId, location: dto.location,
            ipAddress, notes: dto.notes, isSynced: true, ...(scannedAt && { offlineScannedAt: scannedAt }),
          },
        });
        return { scan };
      });
      if (entry.enteredToday) {
        const enteredToday = entry.enteredToday;
        const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.ALREADY_USED, dto, ipAddress);
        await this.broadcastScanResult(eventId, ScanResult.ALREADY_USED, ticket, scanRecord.id);
        return {
          result: ScanResult.ALREADY_USED,
          message: "Ce pass est déjà entré aujourd'hui.",
          scanId: scanRecord.id,
          checkedInAt: enteredToday.offlineScannedAt ?? enteredToday.scannedAt,
        };
      }
      const scanRecord = entry.scan!;
      await this.afterScan(controllerId, ticket.id, ScanResult.VALID);
      await this.broadcastScanResult(eventId, ScanResult.VALID, ticket, scanRecord.id);
      return {
        result: ScanResult.VALID,
        message: 'Ticket is valid - access granted',
        scanId: scanRecord.id,
        ticket: {
          id: ticket.id,
          serialNumber: ticket.serialNumber,
          holderName: ticket.holderName,
          ...(isPrivileged && { holderEmail: ticket.holderEmail, holderPhone: ticket.holderPhone }),
          templateName: ticket.template.name,
          checkedInAt: entryAt,
        },
      };
    }

    // Atomic claim: only one scanner (online or offline-sync) can mark this ticket USED.
    // updateMany with status filter prevents a second concurrent scan from double-using.
    const checkedInAt = scannedAt ?? new Date(); // real entry time for offline scans
    const claimed = await this.prisma.ticket.updateMany({
      where: { id: ticket.id, status: { in: [TicketStatus.VALID, TicketStatus.PENDING] } },
      data: { status: TicketStatus.USED, checkedInAt },
    });

    if (claimed.count === 0) {
      // A concurrent scan (e.g. two offline scanners syncing simultaneously) beat us
      const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.ALREADY_USED, dto, ipAddress);
      await this.broadcastScanResult(eventId, ScanResult.ALREADY_USED, ticket, scanRecord.id);
      return {
        result: ScanResult.ALREADY_USED,
        message: 'Ticket has already been used',
        scanId: scanRecord.id,
        checkedInAt: ticket.checkedInAt,
      };
    }

    const scanRecord = await this.recordScan(controllerId, ticket.id, ScanResult.VALID, dto, ipAddress);

    // Emit real-time event
    await this.broadcastScanResult(eventId, ScanResult.VALID, ticket, scanRecord.id);

    this.logger.log(`Ticket ${ticket.serialNumber} scanned valid at event ${eventId}`);

    return {
      result: ScanResult.VALID,
      message: 'Ticket is valid - access granted',
      scanId: scanRecord.id,
      ticket: {
        id: ticket.id,
        serialNumber: ticket.serialNumber,
        holderName: ticket.holderName,
        // Controllers only need what identifies the guest at the door
        ...(isPrivileged && { holderEmail: ticket.holderEmail, holderPhone: ticket.holderPhone }),
        templateName: ticket.template.name,
        checkedInAt,
      },
    };
  }

  async syncOfflineScans(userId: string, eventId: string, dto: OfflineScanDto, callerRole?: Role) {
    const results = [];

    // H3: deduplicate — same QR content submitted multiple times in one batch is a replay attempt
    // `index` is the scan's position in the request, echoed in results so the app can match them
    const seen = new Set<string>();
    const uniqueScans = dto.scans
      .map((scan, index) => ({ scan, index }))
      .filter(({ scan }) => {
        if (seen.has(scan.qrContent)) return false;
        seen.add(scan.qrContent);
        return true;
      });

    const MAX_OFFLINE_AGE_MS = 24 * 60 * 60 * 1000; // client timestamps clamped to 24h ago max
    const now = Date.now();
    // The phone tells its clock when sending: a phone set to another day or hour (by mistake
    // or to make a ticket enter outside its dates) has its scan times put back on server time
    const deviceNow = dto.deviceNow ? new Date(dto.deviceNow).getTime() : NaN;
    const skew = Number.isNaN(deviceNow) ? 0 : now - deviceNow;
    const CLOCK_TOLERANCE_MS = 2 * 60 * 1000;
    if (Math.abs(skew) > CLOCK_TOLERANCE_MS) {
      this.logger.warn(`Offline sync from device ${dto.deviceId}: clock off by ${Math.round(skew / 1000)} s — scan times corrected`);
    }

    for (const { scan, index } of uniqueScans) {
      try {
        // H3: clamp offline timestamp — reject timestamps in the future or >24h in the past
        let offlineTs: Date | null = null;
        if (scan.offlineScannedAt) {
          const parsed = new Date(scan.offlineScannedAt).getTime() + (Math.abs(skew) > CLOCK_TOLERANCE_MS ? skew : 0);
          if (!isNaN(parsed) && parsed <= now && parsed >= now - MAX_OFFLINE_AGE_MS) {
            offlineTs = new Date(parsed);
          }
        }

        const result = await this.scanTicket(
          userId,
          eventId,
          { qrContent: scan.qrContent, deviceId: scan.deviceId, location: scan.location },
          undefined,
          callerRole,
          offlineTs ?? undefined,
          true,
        );

        if (result.scanId) {
          await this.prisma.scanValidation.update({
            where: { id: result.scanId },
            data: { isSynced: true, offlineScannedAt: offlineTs },
          });
        }

        results.push({ ...result, index, offlineScannedAt: scan.offlineScannedAt });
      } catch (err) {
        results.push({ error: err.message, index, qrContent: scan.qrContent.substring(0, 50) });
      }
    }

    const skipped = dto.scans.length - uniqueScans.length;
    return {
      message: `Synced ${results.filter((r) => !r.error).length} of ${uniqueScans.length} scans${skipped > 0 ? ` (${skipped} duplicates rejected)` : ''}`,
      results,
    };
  }

  async getScanHistory(eventId: string, userId: string, role: Role, page: number = 1, limit: number = 50) {
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN) {
      const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { organizerId: true } });
      if (!event) throw new NotFoundException('Event not found');
      if (event.organizerId !== userId) throw new ForbiddenException('Access denied');
    }
    page = Math.max(1, Number(page) || 1);
    limit = Math.min(200, Math.max(1, Number(limit) || 50));
    const skip = (page - 1) * limit;

    const [scans, total] = await Promise.all([
      this.prisma.scanValidation.findMany({
        where: { ticket: { eventId } },
        skip,
        take: limit,
        include: {
          ticket: { select: { serialNumber: true, holderName: true, status: true } },
          controller: { select: { name: true, email: true } },
        },
        orderBy: { scannedAt: 'desc' },
      }),
      this.prisma.scanValidation.count({ where: { ticket: { eventId } } }),
    ]);

    return {
      data: scans,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  private async recordScan(
    controllerId: string,
    ticketId: string | null,
    result: ScanResult,
    dto: ScanTicketDto,
    ipAddress?: string,
  ) {
    // H4: ticketId is nullable — do not store 'unknown' which breaks FK integrity
    const scan = await this.prisma.scanValidation.create({
      data: {
        ...(ticketId ? { ticketId } : {}),
        controllerId,
        result,
        deviceId: dto.deviceId,
        location: dto.location,
        ipAddress,
        notes: dto.notes,
        isSynced: true,
      },
    });
    if (ticketId) await this.afterScan(controllerId, ticketId, result);
    return scan;
  }

  /** Ticket history and fraud alert for a recorded scan */
  private async afterScan(controllerId: string, ticketId: string, result: ScanResult) {
    // Ticket history: every scan of a known ticket (an unreadable QR has no event)
    {
      const info = await this.prisma.ticket.findUnique({
        where: { id: ticketId },
        select: { serialNumber: true, holderName: true, eventId: true, event: { select: { name: true } } },
      });
      const controller = await this.prisma.controller.findUnique({ where: { id: controllerId }, select: { name: true } });
      if (info) {
        await logTicketAction(this.prisma, {
          action: 'ticket.scan',
          eventId: info.eventId,
          values: {
            eventName: info.event.name,
            serialNumber: info.serialNumber,
            holderName: info.holderName,
            result,
            controllerName: controller?.name,
          },
        });
      }
      // The organizer is told right away (if they chose to be); never delays the answer to the scanner
      if (result === ScanResult.FRAUDULENT) void this.organizerAlerts.fraudDetected(ticketId, controller?.name);
    }
  }

  private async broadcastScanResult(
    eventId: string,
    result: ScanResult,
    ticket: any,
    scanId: string,
  ) {
    try {
      this.realtimeGateway.emitToEvent(eventId, 'ticket:scanned', {
        result,
        scanId,
        ticketSerial: ticket.serialNumber,
        holderName: ticket.holderName,
        templateName: ticket.template?.name,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      this.logger.warn('Failed to broadcast scan result via WebSocket', err);
    }
  }
}
