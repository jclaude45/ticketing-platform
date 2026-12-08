import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CertificateStatus, EventType, ParticipantStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addHistory } from './race-history';
import { participantIdFromBibQr } from './race-qr';

/** How far back an offline hand-over may be dated (the phone's clock is corrected by the sync) */
const MAX_OFFLINE_AGE_MS = 24 * 3600_000;

const RUNNER_FIELDS = {
  id: true, bibNumber: true, firstName: true, lastName: true, tshirtSize: true, status: true,
  certificateStatus: true, checkedInAt: true, race: { select: { name: true } },
} as const;

type Runner = {
  id: string; bibNumber: number | null; firstName: string; lastName: string; tshirtSize: string | null;
  status: ParticipantStatus; certificateStatus: CertificateStatus; checkedInAt: Date | null; race: { name: string };
};

/**
 * Bib pickup desk (ZCONTRÔLE, « Retrait des dossards »): the runner shows their pickup QR, the
 * controller sees the record and hands the bib over. Refused while a required medical
 * certificate is not validated; a bib already handed over is flagged with the time.
 */
@Injectable()
export class BibPickupService {
  constructor(private readonly prisma: PrismaService) {}

  /** The race event of a controller assigned to it (invitation accepted), with its rule */
  private async assertDesk(controllerId: string, eventId: string) {
    const assignment = await this.prisma.controllerEvent.findUnique({
      where: { controllerId_eventId: { controllerId, eventId } },
      select: { acceptedAt: true, event: { select: { type: true, raceSettings: { select: { certificateRequired: true } } } } },
    });
    if (!assignment?.acceptedAt) throw new ForbiddenException("Vous n'êtes pas assigné(e) à cet événement");
    if (assignment.event.type !== EventType.RACE) throw new BadRequestException("Cet événement n'est pas une course");
    return { certificateRequired: assignment.event.raceSettings?.certificateRequired ?? false };
  }

  /** What the desk shows: the record, and whether the bib may be handed over (or why not) */
  private card(r: Runner, certificateRequired: boolean) {
    let refusal: string | null = null;
    if (r.status !== ParticipantStatus.CONFIRMED || r.bibNumber === null) {
      refusal = r.status === ParticipantStatus.TRANSFERRED ? 'Dossard transmis à un autre coureur : ce QR ne vaut plus'
        : r.status === ParticipantStatus.DEFERRED ? 'Inscription reportée'
        : r.status === ParticipantStatus.PENDING_PAYMENT ? 'Inscription pas encore payée'
        : 'Inscription annulée';
    } else if (r.checkedInAt) {
      refusal = 'Dossard déjà retiré';
    } else if (certificateRequired && r.certificateStatus !== CertificateStatus.APPROVED) {
      refusal = r.certificateStatus === CertificateStatus.PENDING ? 'Certificat médical pas encore vérifié par l\'organisateur'
        : r.certificateStatus === CertificateStatus.REJECTED ? 'Certificat médical refusé'
        : 'Certificat médical manquant';
    }
    return {
      id: r.id,
      bibNumber: r.bibNumber,
      name: `${r.firstName} ${r.lastName}`,
      race: r.race.name,
      tshirtSize: r.tshirtSize,
      certificateRequired,
      certificateStatus: r.certificateStatus,
      checkedInAt: r.checkedInAt,
      canHandOver: refusal === null,
      refusal,
    };
  }

  /** The event's confirmed runners, for the desk without network */
  async pack(controllerId: string, eventId: string) {
    const { certificateRequired } = await this.assertDesk(controllerId, eventId);
    const runners = await this.prisma.participant.findMany({
      where: { eventId, status: ParticipantStatus.CONFIRMED, bibNumber: { not: null } },
      select: RUNNER_FIELDS,
      orderBy: { bibNumber: 'asc' },
    });
    return {
      generatedAt: new Date(),
      certificateRequired,
      runners: runners.map((r) => ({
        id: r.id, bibNumber: r.bibNumber, name: `${r.firstName} ${r.lastName}`, race: r.race.name,
        tshirtSize: r.tshirtSize, certificateStatus: r.certificateStatus, checkedInAt: r.checkedInAt,
      })),
    };
  }

  async lookup(controllerId: string, eventId: string, qrContent: string) {
    const { certificateRequired } = await this.assertDesk(controllerId, eventId);
    const id = participantIdFromBibQr(qrContent ?? '');
    if (!id) throw new BadRequestException('Ce QR n\'est pas un QR de retrait de dossard ZAYA');
    const r = await this.prisma.participant.findFirst({ where: { id, eventId }, select: RUNNER_FIELDS });
    if (!r) throw new NotFoundException('Coureur introuvable pour cette course');
    return this.card(r, certificateRequired);
  }

  /** « Remis »: once only, and only when the card allows it */
  async handOver(controllerId: string, eventId: string, participantId: string, at = new Date()) {
    const { certificateRequired } = await this.assertDesk(controllerId, eventId);
    const r = await this.prisma.participant.findFirst({ where: { id: participantId, eventId }, select: RUNNER_FIELDS });
    if (!r) throw new NotFoundException('Coureur introuvable pour cette course');
    const card = this.card(r, certificateRequired);
    if (!card.canHandOver) return { ...card, handedNow: false };
    // Two desks at the same moment: the first one hands it over, the other sees it already done
    const done = await this.prisma.participant.updateMany({
      where: { id: r.id, status: ParticipantStatus.CONFIRMED, checkedInAt: null },
      data: { checkedInAt: at },
    });
    if (done.count) {
      await addHistory(this.prisma, r.id, 'bib_picked_up', { bibNumber: r.bibNumber, at }, { type: 'controller', id: controllerId });
    }
    const after = await this.prisma.participant.findUniqueOrThrow({ where: { id: r.id }, select: RUNNER_FIELDS });
    return { ...this.card(after, certificateRequired), handedNow: done.count > 0 };
  }

  /**
   * Hand-overs made without network, in the order they happened: each is applied as if made
   * then (the phone's clock corrected by `deviceNow`); one already handed over elsewhere is a
   * conflict, a refused one (certificate, transfer...) says why.
   */
  async sync(controllerId: string, eventId: string, items: { participantId: string; handedAt: string }[], deviceNow?: string) {
    await this.assertDesk(controllerId, eventId);
    const now = Date.now();
    const device = deviceNow ? new Date(deviceNow).getTime() : NaN;
    const skew = Number.isNaN(device) ? 0 : now - device;
    const results = [];
    for (const [index, item] of items.entries()) {
      try {
        let at = new Date(new Date(item.handedAt).getTime() + skew);
        if (Number.isNaN(at.getTime()) || at.getTime() > now) at = new Date(now);
        if (at.getTime() < now - MAX_OFFLINE_AGE_MS) at = new Date(now - MAX_OFFLINE_AGE_MS);
        const card = await this.handOver(controllerId, eventId, item.participantId, at);
        results.push({
          index,
          result: card.handedNow ? 'HANDED' : card.checkedInAt ? 'ALREADY' : 'REFUSED',
          checkedInAt: card.checkedInAt,
          refusal: card.handedNow ? null : card.refusal,
        });
      } catch (err) {
        results.push({ index, error: (err as Error).message });
      }
    }
    return { results };
  }
}
