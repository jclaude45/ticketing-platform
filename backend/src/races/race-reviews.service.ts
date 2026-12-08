import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Customer, EventType, ReviewStatus, Role } from '@prisma/client';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';

export class ReviewDto {
  @IsInt() @Min(1) @Max(5)
  rating: number;

  @IsOptional() @IsString() @MaxLength(1000)
  comment?: string;
}

export class ModerateReviewDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision: 'APPROVED' | 'REJECTED';

  @IsOptional() @IsString() @MaxLength(300)
  note?: string;
}

/** Text typed by a runner: no control characters, spaces tidied, a length cap */
const clean = (s: string | undefined, max: number) =>
  (s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

/** « Aline T. »: the public name of a review's author */
export const authorName = (first: string, last: string) => `${first.trim()} ${last.trim().charAt(0).toUpperCase()}.`.trim();

/**
 * Reviews of a race: left by the arrived runners only (one each, changed at will: back to the
 * organizer then), published once the organizer approves them.
 */
@Injectable()
export class RaceReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The runner's own registration (their phone number): not one they registered for someone else */
  private async ownFinisher(customer: Customer, participantId: string) {
    const r = await this.prisma.participant.findFirst({
      where: { id: participantId, phone: customer.phone },
      include: { result: { select: { status: true } }, race: { select: { event: { select: { raceSettings: { select: { resultsPublishedAt: true } } } } } } },
    });
    if (!r) throw new NotFoundException('Inscription introuvable');
    if (r.result?.status !== 'FINISHED' || !r.race.event.raceSettings?.resultsPublishedAt) {
      throw new ForbiddenException('Seuls les coureurs classés « arrivé » peuvent laisser un avis');
    }
    return r;
  }

  async submit(customer: Customer, participantId: string, dto: ReviewDto) {
    const r = await this.ownFinisher(customer, participantId);
    if (!Number.isInteger(dto.rating) || dto.rating < 1 || dto.rating > 5) throw new BadRequestException('Note de 1 à 5 étoiles');
    const data = { rating: dto.rating, comment: clean(dto.comment, 1000), status: ReviewStatus.PENDING, moderationNote: null, moderatedAt: null };
    const review = await this.prisma.raceReview.upsert({
      where: { participantId },
      create: { eventId: r.eventId, participantId, ...data },
      update: data,
    });
    return { rating: review.rating, comment: review.comment, status: review.status, note: null };
  }

  async remove(customer: Customer, participantId: string) {
    const r = await this.prisma.participant.findFirst({ where: { id: participantId, phone: customer.phone }, select: { id: true } });
    if (!r) throw new NotFoundException('Inscription introuvable');
    await this.prisma.raceReview.deleteMany({ where: { participantId } });
    return { deleted: true };
  }

  private async assertEvent(eventId: string, userId: string, role: Role) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { organizerId: true, type: true } });
    if (!event) throw new NotFoundException('Événement introuvable');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN && event.organizerId !== userId) throw new ForbiddenException('Accès refusé');
    if (event.type !== EventType.RACE) throw new BadRequestException('Cet événement n\'est pas une course');
  }

  /** Organizer: the reviews, the ones to moderate first */
  async list(eventId: string, userId: string, role: Role, status?: ReviewStatus) {
    await this.assertEvent(eventId, userId, role);
    const [reviews, counts] = await Promise.all([
      this.prisma.raceReview.findMany({
        where: { eventId, ...(status && { status }) },
        include: { participant: { select: { firstName: true, lastName: true, bibNumber: true, race: { select: { name: true } } } } },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        take: 500,
      }),
      this.prisma.raceReview.groupBy({ by: ['status'], where: { eventId }, _count: { _all: true } }),
    ]);
    return {
      counts: Object.fromEntries(Object.values(ReviewStatus).map((s) => [s, counts.find((c) => c.status === s)?._count._all ?? 0])),
      reviews: reviews.map((r) => ({
        id: r.id, rating: r.rating, comment: r.comment, status: r.status, note: r.moderationNote, updatedAt: r.updatedAt,
        runner: `${r.participant.firstName} ${r.participant.lastName}`, bib: r.participant.bibNumber, race: r.participant.race.name,
      })),
    };
  }

  async moderate(eventId: string, reviewId: string, userId: string, role: Role, dto: ModerateReviewDto) {
    await this.assertEvent(eventId, userId, role);
    const review = await this.prisma.raceReview.findFirst({ where: { id: reviewId, eventId } });
    if (!review) throw new NotFoundException('Avis introuvable');
    const note = dto.decision === 'REJECTED' ? clean(dto.note, 300) || null : null;
    const r = await this.prisma.raceReview.update({
      where: { id: reviewId },
      data: { status: dto.decision, moderationNote: note, moderatedAt: new Date() },
    });
    return { id: r.id, status: r.status, note: r.moderationNote };
  }

  /** Public: the approved reviews of a race event, the latest first, and their average */
  async published(eventId: string) {
    const where = { eventId, status: ReviewStatus.APPROVED };
    const [agg, reviews] = await Promise.all([
      this.prisma.raceReview.aggregate({ where, _avg: { rating: true }, _count: { _all: true } }),
      this.prisma.raceReview.findMany({
        where,
        include: { participant: { select: { firstName: true, lastName: true, race: { select: { name: true } } } } },
        orderBy: { moderatedAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      count: agg._count._all,
      average: agg._avg.rating === null ? null : Math.round(agg._avg.rating * 10) / 10,
      reviews: reviews.map((r) => ({
        id: r.id, rating: r.rating, comment: r.comment, race: r.participant.race.name,
        author: authorName(r.participant.firstName, r.participant.lastName), date: r.moderatedAt,
      })),
    };
  }
}
