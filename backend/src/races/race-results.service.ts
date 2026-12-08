import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { finisherCertificate } from './finisher-pdf';
import { EventType, ParticipantStatus, Prisma, ResultStatus, Role } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ageOn, raceDay } from './runner-form';
import {
  AgeCategory, DEFAULT_AGE_CATEGORIES, LineError, MAX_RESULTS_BYTES, checkedCategories, formatTime, rankResults, readResultsCsv,
} from './race-results';

/** Rankings settings; the scale is checked by checkedCategories */
export class ResultsSettingsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(12)
  ageCategories?: unknown[];

  @IsOptional() @IsBoolean()
  rankByNetTime?: boolean;

  @IsOptional() @IsBoolean()
  published?: boolean;
}

/** Organizer: the timer's results imported, the rankings computed, their publication */
@Injectable()
export class RaceResultsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertEvent(eventId: string, userId: string, role: Role) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true, type: true, timeZone: true } });
    if (!event) throw new NotFoundException('Événement introuvable');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN && event.organizerId !== userId) throw new ForbiddenException('Accès refusé');
    if (event.type !== EventType.RACE) throw new BadRequestException('Cet événement n\'est pas une course');
    return event;
  }

  private async scaleOf(eventId: string) {
    const s = await this.prisma.raceSettings.findUnique({ where: { eventId }, select: { ageCategories: true, rankByNetTime: true, resultsPublishedAt: true } });
    return {
      scale: (s?.ageCategories as unknown as AgeCategory[] | null) ?? DEFAULT_AGE_CATEGORIES,
      rankByNetTime: s?.rankByNetTime ?? false,
      publishedAt: s?.resultsPublishedAt ?? null,
    };
  }

  /**
   * The timer's CSV: each valid line saved (a runner already imported is replaced), each line in
   * error reported with its reason (bib unknown, double, unreadable time or status), then the
   * rankings of the whole event computed again.
   */
  async importCsv(eventId: string, userId: string, role: Role, file?: { buffer: Buffer; size: number }) {
    await this.assertEvent(eventId, userId, role);
    if (!file?.buffer?.length) throw new BadRequestException('Aucun fichier reçu');
    if (file.size > MAX_RESULTS_BYTES) throw new BadRequestException('Fichier trop lourd (2 Mo au plus)');
    const { lines, errors } = readResultsCsv(file.buffer.toString('utf8'));

    const runners = await this.prisma.participant.findMany({
      where: { eventId, status: ParticipantStatus.CONFIRMED, bibNumber: { in: [...new Set(lines.map((l) => l.bib))] } },
      select: { id: true, bibNumber: true, raceId: true },
    });
    const byBib = new Map(runners.map((r) => [r.bibNumber!, r]));
    const rows: Prisma.RaceResultCreateManyInput[] = [];
    const report: LineError[] = [...errors];
    for (const l of lines) {
      const r = byBib.get(l.bib);
      if (!r) { report.push({ line: l.line, bib: String(l.bib), message: `Dossard inconnu : aucun coureur confirmé ne porte le ${l.bib}` }); continue; }
      rows.push({ participantId: r.id, raceId: r.raceId, eventId, status: l.status as ResultStatus, officialMs: l.officialMs, netMs: l.netMs });
    }
    await this.prisma.$transaction([
      this.prisma.raceResult.deleteMany({ where: { participantId: { in: rows.map((r) => r.participantId) } } }),
      this.prisma.raceResult.createMany({ data: rows }),
    ]);
    await this.rank(eventId);
    report.sort((a, b) => a.line - b.line);
    return { imported: rows.length, rejected: report.length, errors: report };
  }

  /** Ranks of every result of the event, from the scale and the time chosen */
  async rank(eventId: string) {
    const [{ scale, rankByNetTime }, event, results] = await Promise.all([
      this.scaleOf(eventId),
      this.prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { timeZone: true } }),
      this.prisma.raceResult.findMany({
        where: { eventId },
        select: { id: true, raceId: true, status: true, officialMs: true, netMs: true, participant: { select: { sex: true, birthDate: true } }, race: { select: { startAt: true } } },
      }),
    ]);
    const ranks = rankResults(results.map((r) => ({
      id: r.id, raceId: r.raceId, status: r.status, officialMs: r.officialMs, netMs: r.netMs,
      sex: r.participant.sex, age: ageOn(r.participant.birthDate, raceDay(r.race.startAt, event.timeZone)),
    })), scale, rankByNetTime);
    const updates = [...ranks].map(([id, k]) => this.prisma.raceResult.update({ where: { id }, data: k }));
    for (let i = 0; i < updates.length; i += 200) await this.prisma.$transaction(updates.slice(i, i + 200));
  }

  /** Results of a race (or all), by rank, then the runners not arrived; searched by name or bib */
  async list(eventId: string, userId: string, role: Role, raceId?: string, q?: string) {
    await this.assertEvent(eventId, userId, role);
    const settings = await this.scaleOf(eventId);
    const races = await this.prisma.race.findMany({ where: { eventId }, orderBy: [{ position: 'asc' }, { startAt: 'asc' }], select: { id: true, name: true } });
    const counts = await this.prisma.raceResult.groupBy({ by: ['raceId', 'status'], where: { eventId }, _count: { _all: true } });
    const results = await this.prisma.raceResult.findMany({
      where: { eventId, ...(raceId && { raceId }), ...searchWhere(q) },
      include: { participant: { select: { firstName: true, lastName: true, sex: true, bibNumber: true, club: true } }, race: { select: { name: true } } },
      orderBy: [{ raceId: 'asc' }, { overallRank: { sort: 'asc', nulls: 'last' } }, { status: 'asc' }],
      take: 2000,
    });
    return {
      settings: { ageCategories: settings.scale, rankByNetTime: settings.rankByNetTime, publishedAt: settings.publishedAt },
      races: races.map((r) => {
        const n = (s: ResultStatus) => counts.find((c) => c.raceId === r.id && c.status === s)?._count._all ?? 0;
        return { ...r, finished: n('FINISHED'), dnf: n('DNF'), dns: n('DNS'), dsq: n('DSQ') };
      }),
      results: results.map(view),
    };
  }

  async settings(eventId: string, userId: string, role: Role, dto: ResultsSettingsDto) {
    await this.assertEvent(eventId, userId, role);
    const data: Prisma.RaceSettingsUpdateInput = {};
    if (dto.ageCategories !== undefined) data.ageCategories = checkedCategories(dto.ageCategories) as unknown as Prisma.InputJsonValue;
    if (dto.rankByNetTime !== undefined) data.rankByNetTime = !!dto.rankByNetTime;
    if (dto.published !== undefined) {
      if (dto.published && !(await this.prisma.raceResult.count({ where: { eventId } }))) throw new BadRequestException('Importez les résultats avant de les publier');
      data.resultsPublishedAt = dto.published ? new Date() : null;
    }
    await this.prisma.raceSettings.upsert({
      where: { eventId },
      create: { eventId, ...(data as Prisma.RaceSettingsUncheckedCreateInput) },
      update: data,
    });
    if (dto.ageCategories !== undefined || dto.rankByNetTime !== undefined) await this.rank(eventId);
    return this.list(eventId, userId, role);
  }

  /** Results of a race (or all) removed, to import a corrected file from scratch */
  async clear(eventId: string, userId: string, role: Role, raceId?: string) {
    await this.assertEvent(eventId, userId, role);
    const { count } = await this.prisma.raceResult.deleteMany({ where: { eventId, ...(raceId && { raceId }) } });
    await this.rank(eventId);
    return { deleted: count };
  }
}

const PUBLIC_PAGE = 100;

/** Public: the published results of a race event, and its finishers' certificates */
@Injectable()
export class PublicResultsService {
  constructor(private readonly prisma: PrismaService) {}

  private async published(eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, name: true, type: true, status: true, startDate: true, city: true, timeZone: true, raceSettings: { select: { resultsPublishedAt: true, rankByNetTime: true } } },
    });
    if (!event || event.type !== EventType.RACE || !['PUBLISHED', 'COMPLETED'].includes(event.status) || !event.raceSettings?.resultsPublishedAt) {
      throw new NotFoundException('Les résultats de cette course ne sont pas publiés');
    }
    return event;
  }

  /** One race's results by rank (the first race with results by default), searched by name or bib */
  async list(eventId: string, raceId?: string, q?: string, page = 1) {
    const event = await this.published(eventId);
    const [races, counts] = await Promise.all([
      this.prisma.race.findMany({ where: { eventId }, orderBy: [{ position: 'asc' }, { startAt: 'asc' }], select: { id: true, name: true, distanceKm: true } }),
      this.prisma.raceResult.groupBy({ by: ['raceId', 'status'], where: { eventId }, _count: { _all: true } }),
    ]);
    const n = (id: string, st?: ResultStatus) => counts.filter((c) => c.raceId === id && (!st || c.status === st)).reduce((a, c) => a + c._count._all, 0);
    const withResults = races.filter((r) => n(r.id) > 0);
    const race = withResults.find((r) => r.id === raceId) ?? withResults[0];
    const where: Prisma.RaceResultWhereInput = { eventId, raceId: race?.id ?? '-', ...searchWhere(q) };
    const p = Math.max(1, Math.floor(Number(page)) || 1);
    const [total, rows] = await Promise.all([
      this.prisma.raceResult.count({ where }),
      this.prisma.raceResult.findMany({
        where,
        include: { participant: { select: { firstName: true, lastName: true, sex: true, bibNumber: true, club: true } }, race: { select: { name: true } } },
        orderBy: [{ overallRank: { sort: 'asc', nulls: 'last' } }, { status: 'asc' }, { participant: { lastName: 'asc' } }],
        skip: (p - 1) * PUBLIC_PAGE,
        take: PUBLIC_PAGE,
      }),
    ]);
    return {
      event: { id: event.id, name: event.name, startDate: event.startDate, city: event.city, timeZone: event.timeZone },
      rankByNetTime: event.raceSettings!.rankByNetTime,
      races: withResults.map((r) => ({ id: r.id, name: r.name, distanceKm: Number(r.distanceKm), finished: n(r.id, 'FINISHED'), total: n(r.id) })),
      raceId: race?.id ?? null,
      results: rows.map(view),
      meta: { total, page: p, totalPages: Math.max(1, Math.ceil(total / PUBLIC_PAGE)) },
    };
  }

  /** The finisher's certificate: name, race, times and ranks (of an arrived runner only) */
  async certificate(eventId: string, resultId: string) {
    const event = await this.published(eventId);
    const r = await this.prisma.raceResult.findFirst({
      where: { id: resultId, eventId, status: 'FINISHED' },
      include: { participant: { select: { firstName: true, lastName: true, sex: true, bibNumber: true } }, race: { select: { name: true, distanceKm: true, startAt: true } } },
    });
    if (!r) throw new NotFoundException('Certificat introuvable : seuls les coureurs arrivés en ont un');
    const finished = { raceId: r.raceId, status: 'FINISHED' as const };
    const [all, sameSex, sameCategory] = await Promise.all([
      this.prisma.raceResult.count({ where: finished }),
      this.prisma.raceResult.count({ where: { ...finished, participant: { sex: r.participant.sex } } }),
      this.prisma.raceResult.count({ where: { ...finished, category: r.category, participant: { sex: r.participant.sex } } }),
    ]);
    const pdf = await finisherCertificate({
      eventName: event.name,
      date: r.race.startAt,
      timeZone: event.timeZone,
      city: event.city,
      runner: `${r.participant.firstName} ${r.participant.lastName}`,
      sex: r.participant.sex,
      bib: r.participant.bibNumber,
      race: r.race.name,
      distanceKm: Number(r.race.distanceKm),
      officialTime: formatTime(r.officialMs),
      netTime: formatTime(r.netMs),
      rankByNetTime: event.raceSettings!.rankByNetTime,
      overall: [r.overallRank!, all],
      sexRank: [r.sexRank!, sameSex],
      category: r.category ? { label: r.category, rank: r.categoryRank!, of: sameCategory } : null,
    });
    const file = `certificat-${r.participant.lastName}-${r.participant.firstName}-${r.race.name}`
      .normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
    return { pdf, fileName: `${file}.pdf` };
  }
}

export function searchWhere(q?: string): Prisma.RaceResultWhereInput {
  const s = q?.trim();
  if (!s) return {};
  if (/^\d+$/.test(s)) return { participant: { bibNumber: Number(s) } };
  return {
    AND: s.split(/\s+/).slice(0, 4).map((w) => ({
      OR: [
        { participant: { firstName: { contains: w, mode: 'insensitive' as const } } },
        { participant: { lastName: { contains: w, mode: 'insensitive' as const } } },
      ],
    })),
  };
}

export function view(r: {
  id: string; raceId: string; status: ResultStatus; officialMs: number | null; netMs: number | null;
  overallRank: number | null; sexRank: number | null; category: string | null; categoryRank: number | null;
  participant: { firstName: string; lastName: string; sex: string; bibNumber: number | null; club: string | null };
  race: { name: string };
}) {
  return {
    id: r.id,
    raceId: r.raceId,
    race: r.race.name,
    bib: r.participant.bibNumber,
    firstName: r.participant.firstName,
    lastName: r.participant.lastName,
    sex: r.participant.sex,
    club: r.participant.club,
    status: r.status,
    officialTime: formatTime(r.officialMs),
    netTime: formatTime(r.netMs),
    overallRank: r.overallRank,
    sexRank: r.sexRank,
    category: r.category,
    categoryRank: r.categoryRank,
  };
}
