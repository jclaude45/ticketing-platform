import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventType, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { cleanFields, RACE_FIELD_TYPES } from '../invitations/guest-form';
import { buyerUnitPrice } from '../billing/pricing';
import { activeTier, checkBibRange, checkTiers, nextTier } from './race-rules';
import { StorageService } from '../storage/storage.service';
import { buildTrack, MAX_GPX_BYTES, type Track } from './gpx';
import { DISTANCE_BANDS, RaceSearch, searchRaces } from './race-search';
import { randomUUID } from 'crypto';

/** What a registration may include (the race page shows them with an icon) */
export const INCLUDED = ['MEDAL', 'TIMING_CHIP', 'TSHIRT', 'REFRESHMENTS', 'BAG_DROP', 'MEDICAL'] as const;
const MAX_GALLERY = 12;
const IMAGE_TYPES = [
  { mime: 'image/jpeg', ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/webp', ext: 'webp', magic: [0x52, 0x49, 0x46, 0x46] },
];

/**
 * A race's price on its cards: the cheapest paid race (« Dès 15 $ »), and whether one race is
 * free; 0 only when every race open is free
 */
export function priceSummary(prices: number[]) {
  const paid = prices.filter((p) => p > 0);
  return {
    minPrice: paid.length ? Math.min(...paid) : prices.length ? 0 : null,
    freeRace: prices.some((p) => p === 0),
  };
}

/** An https link, or null; `hosts`: the sites it may point to */
function cleanUrl(v: string | null | undefined, what: string, hosts?: RegExp): string | null | undefined {
  if (v === undefined) return undefined;
  const s = v?.trim();
  if (!s) return null;
  let url: URL;
  try { url = new URL(s); } catch { throw new BadRequestException(`${what} : lien invalide`); }
  if (url.protocol !== 'https:') throw new BadRequestException(`${what} : lien https attendu`);
  if (hosts && !hosts.test(url.hostname)) throw new BadRequestException(`${what} : lien YouTube, Facebook ou Vimeo attendu`);
  return url.toString();
}
import { CreateRaceDto, PriceTierDto, RaceSettingsDto, UpdateRaceDto } from './dto/race.dto';

type Tx = Prisma.TransactionClient;

const tierRow = (t: { label: string; amount: Prisma.Decimal | number; startsAt: Date; endsAt: Date }) => ({
  label: t.label, amount: Number(t.amount), startsAt: t.startsAt, endsAt: t.endsAt,
});

/**
 * « Course » events: the organizer sets the races (places, price tiers, minimum age, bib
 * range) and the rules shown before buying (certificate, transfer, deferral, refund...);
 * the public site reads the races with today's price and the places left.
 */
@Injectable()
export class RacesService {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  private async assertRaceEvent(eventId: string, userId: string, role: Role) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, organizerId: true, type: true, currency: true, startDate: true, endDate: true, timeZone: true },
    });
    if (!event) throw new NotFoundException('Événement introuvable');
    if (role !== Role.ADMIN && role !== Role.SUPER_ADMIN && event.organizerId !== userId) {
      throw new ForbiddenException('Accès refusé');
    }
    if (event.type !== EventType.RACE) {
      throw new BadRequestException('Les épreuves se règlent sur un événement de type « Course »');
    }
    return event;
  }

  // ─── Organizer ──────────────────────────────────────────────────────────────

  /** Rules and races of the event, with the places taken on each race */
  async getForOrganizer(eventId: string, userId: string, role: Role) {
    const event = await this.assertRaceEvent(eventId, userId, role);
    const [settings, races] = await Promise.all([
      this.prisma.raceSettings.findUnique({ where: { eventId } }),
      this.prisma.race.findMany({
        where: { eventId },
        include: { priceTiers: { orderBy: { startsAt: 'asc' } } },
        orderBy: [{ position: 'asc' }, { startAt: 'asc' }],
      }),
    ]);
    return {
      currency: event.currency,
      settings: this.settingsOut(settings),
      races: races.map((r) => this.raceForOrganizer(r)),
    };
  }

  async saveSettings(eventId: string, userId: string, role: Role, dto: RaceSettingsDto) {
    const event = await this.assertRaceEvent(eventId, userId, role);
    const races = await this.prisma.race.findMany({ where: { eventId }, select: { id: true } });

    const date = (v: string | null | undefined, what: string) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      const d = new Date(v);
      if (d > event.endDate) throw new BadRequestException(`${what} : au plus tard à la fin de l'événement`);
      return d;
    };
    const fee = (v: number | null | undefined) => {
      if (v === undefined || v === null) return v;
      if (event.currency === 'CDF' && !Number.isInteger(v)) throw new BadRequestException('Frais en francs entiers');
      return new Prisma.Decimal(v);
    };
    const sizes = dto.tshirtSizes?.map((s) => s.trim()).filter(Boolean);
    if (sizes && new Set(sizes.map((s) => s.toUpperCase())).size !== sizes.length) {
      throw new BadRequestException('Tailles de t-shirt : chaque taille une seule fois');
    }

    const data = {
      certificateRequired: dto.certificateRequired,
      certificateDeadline: date(dto.certificateDeadline, 'Date limite du certificat'),
      transferDeadline: date(dto.transferDeadline, 'Date limite de transfert'),
      transferFee: fee(dto.transferFee),
      deferralDeadline: date(dto.deferralDeadline, 'Date limite de report'),
      deferralFee: fee(dto.deferralFee),
      refundPolicy: dto.refundPolicy === undefined ? undefined : dto.refundPolicy?.trim() || null,
      refundDeadline: date(dto.refundDeadline, 'Date limite de remboursement'),
      rules: dto.rules === undefined ? undefined : dto.rules?.trim() || null,
      tshirtSizes: sizes,
      customFields: dto.customFields === undefined
        ? undefined
        : (cleanFields(dto.customFields, races.map((r) => r.id), RACE_FIELD_TYPES) as unknown as Prisma.InputJsonValue),
      maxFreePerOrder: dto.maxFreePerOrder,
      ...this.pageFields(dto),
    };
    const saved = await this.prisma.raceSettings.upsert({
      where: { eventId },
      create: { eventId, ...data },
      update: data,
    });
    return this.settingsOut(saved);
  }

  async createRace(eventId: string, userId: string, role: Role, dto: CreateRaceDto) {
    const event = await this.assertRaceEvent(eventId, userId, role);
    const startAt = this.raceStart(dto.startAt, event);
    const tiers = checkTiers(this.tiersIn(dto.priceTiers), startAt, event.currency, event.timeZone);
    const others = await this.prisma.race.findMany({ where: { eventId }, select: { id: true, name: true, bibStart: true, bibEnd: true } });
    if (others.length >= 20) throw new BadRequestException('20 épreuves au plus par événement');
    checkBibRange({ name: dto.name, bibStart: dto.bibStart, bibEnd: dto.bibEnd }, dto.capacity, others);

    const race = await this.prisma.race.create({
      data: {
        eventId,
        name: dto.name.trim(),
        distanceKm: new Prisma.Decimal(dto.distanceKm),
        surface: dto.surface,
        startAt,
        capacity: dto.capacity,
        availableCount: dto.capacity,
        minAge: dto.minAge ?? null,
        bibStart: dto.bibStart,
        bibEnd: dto.bibEnd,
        position: dto.position ?? others.length,
        priceTiers: { create: tiers.map((t) => ({ ...t, amount: new Prisma.Decimal(t.amount) })) },
      },
      include: { priceTiers: { orderBy: { startsAt: 'asc' } } },
    });
    await this.syncEventCapacity(eventId);
    return this.raceForOrganizer(race);
  }

  /** A « Course » holds as many runners as its races: the event's capacity follows them */
  private async syncEventCapacity(eventId: string) {
    const { _sum } = await this.prisma.race.aggregate({ where: { eventId }, _sum: { capacity: true } });
    if (_sum.capacity) await this.prisma.event.update({ where: { id: eventId }, data: { totalCapacity: _sum.capacity } });
  }

  async updateRace(eventId: string, raceId: string, userId: string, role: Role, dto: UpdateRaceDto) {
    const event = await this.assertRaceEvent(eventId, userId, role);
    const race = await this.findRace(eventId, raceId);

    const startAt = dto.startAt ? this.raceStart(dto.startAt, event) : race.startAt;
    if (dto.startAt) checkTiers(race.priceTiers.map(tierRow), startAt, event.currency, event.timeZone);
    const capacity = dto.capacity ?? race.capacity;
    const range = { id: race.id, name: dto.name ?? race.name, bibStart: dto.bibStart ?? race.bibStart, bibEnd: dto.bibEnd ?? race.bibEnd };
    const others = await this.prisma.race.findMany({ where: { eventId }, select: { id: true, name: true, bibStart: true, bibEnd: true } });
    checkBibRange(range, capacity, others);

    // Places already taken (orders being paid, registrations) stay taken: the capacity moves
    // the free places only, in the same update as the orders taking them
    const delta = capacity - race.capacity;
    const updated = await this.prisma.$transaction(async (tx: Tx) => {
      const moved = await tx.race.updateMany({
        where: { id: race.id, ...(delta < 0 ? { availableCount: { gte: -delta } } : {}) },
        data: {
          name: dto.name?.trim(),
          distanceKm: dto.distanceKm === undefined ? undefined : new Prisma.Decimal(dto.distanceKm),
          surface: dto.surface,
          startAt,
          capacity,
          availableCount: { increment: delta },
          minAge: dto.minAge === undefined ? undefined : dto.minAge,
          bibStart: range.bibStart,
          bibEnd: range.bibEnd,
          position: dto.position,
        },
      });
      if (!moved.count) {
        const now = await tx.race.findUnique({ where: { id: race.id }, select: { capacity: true, availableCount: true } });
        const taken = now ? now.capacity - now.availableCount : 0;
        throw new ConflictException(`${taken} place(s) déjà prise(s) sur « ${race.name} » : le quota ne peut pas descendre sous ${taken}`);
      }
      return tx.race.findUniqueOrThrow({ where: { id: race.id }, include: { priceTiers: { orderBy: { startsAt: 'asc' } } } });
    });
    if (dto.capacity !== undefined) await this.syncEventCapacity(eventId);
    return this.raceForOrganizer(updated);
  }

  async replaceTiers(eventId: string, raceId: string, userId: string, role: Role, priceTiers: PriceTierDto[]) {
    const event = await this.assertRaceEvent(eventId, userId, role);
    const race = await this.findRace(eventId, raceId);
    const tiers = checkTiers(this.tiersIn(priceTiers), race.startAt, event.currency, event.timeZone);
    // A price paid stays on its order: replacing the tiers never changes what was charged
    await this.prisma.$transaction([
      this.prisma.racePriceTier.deleteMany({ where: { raceId } }),
      this.prisma.racePriceTier.createMany({
        data: tiers.map((t) => ({ raceId, ...t, amount: new Prisma.Decimal(t.amount) })),
      }),
    ]);
    const updated = await this.prisma.race.findUniqueOrThrow({ where: { id: raceId }, include: { priceTiers: { orderBy: { startsAt: 'asc' } } } });
    return this.raceForOrganizer(updated);
  }

  async deleteRace(eventId: string, raceId: string, userId: string, role: Role) {
    await this.assertRaceEvent(eventId, userId, role);
    const race = await this.findRace(eventId, raceId);
    // Only while no place is taken, in the same statement as an order that would take one
    const deleted = await this.prisma.race.deleteMany({ where: { id: race.id, availableCount: race.capacity, capacity: race.capacity } });
    if (!deleted.count) {
      throw new ConflictException(`Des coureurs sont déjà inscrits sur « ${race.name} » : elle ne peut plus être supprimée`);
    }
    await this.syncEventCapacity(eventId);
    return { deleted: true };
  }

  /** The race's course from a GPX: simplified for the map and profile, the file kept for download */
  async saveTrack(eventId: string, raceId: string, userId: string, role: Role, file?: Express.Multer.File) {
    await this.assertRaceEvent(eventId, userId, role);
    const race = await this.findRace(eventId, raceId);
    if (!file?.buffer?.length) throw new BadRequestException('Joignez le fichier GPX du parcours');
    if (file.buffer.length > MAX_GPX_BYTES) throw new BadRequestException('Fichier GPX trop lourd : 5 Mo au plus');
    const track = buildTrack(file.buffer.toString('utf8'));
    const stored = await this.storage.uploadBuffer(file.buffer, `${randomUUID()}.gpx`, 'application/gpx+xml', 'race-gpx');
    const updated = await this.prisma.race.update({
      where: { id: race.id },
      data: { track: track as unknown as Prisma.InputJsonValue, gpxUrl: stored.url },
      include: { priceTiers: { orderBy: { startsAt: 'asc' } } },
    });
    return this.raceForOrganizer(updated);
  }

  async deleteTrack(eventId: string, raceId: string, userId: string, role: Role) {
    await this.assertRaceEvent(eventId, userId, role);
    const race = await this.findRace(eventId, raceId);
    const updated = await this.prisma.race.update({
      where: { id: race.id },
      data: { track: Prisma.DbNull, gpxUrl: null },
      include: { priceTiers: { orderBy: { startsAt: 'asc' } } },
    });
    return this.raceForOrganizer(updated);
  }

  /** A photo of the race's gallery (JPEG, PNG or WebP, 5 MB at most, 12 photos at most) */
  async addPhoto(eventId: string, userId: string, role: Role, file?: Express.Multer.File) {
    await this.assertRaceEvent(eventId, userId, role);
    const buffer = file?.buffer;
    if (!buffer?.length) throw new BadRequestException('Joignez une photo');
    this.storage.validateFileSize(buffer.length, 5 * 1024 * 1024);
    const kind = IMAGE_TYPES.find((t) => t.magic.every((b, i) => buffer[i] === b));
    if (!kind) throw new BadRequestException('Photo : JPEG, PNG ou WebP');
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId }, select: { gallery: true } });
    if ((settings?.gallery.length ?? 0) >= MAX_GALLERY) throw new BadRequestException(`${MAX_GALLERY} photos au plus`);
    const stored = await this.storage.uploadBuffer(buffer, `${randomUUID()}.${kind.ext}`, kind.mime, 'race-gallery');
    const saved = await this.prisma.raceSettings.upsert({
      where: { eventId },
      create: { eventId, gallery: [stored.url] },
      update: { gallery: { push: stored.url } },
    });
    return { gallery: saved.gallery };
  }

  async removePhoto(eventId: string, userId: string, role: Role, url: string) {
    await this.assertRaceEvent(eventId, userId, role);
    const settings = await this.prisma.raceSettings.findUnique({ where: { eventId }, select: { gallery: true } });
    const gallery = (settings?.gallery ?? []).filter((u) => u !== url);
    await this.prisma.raceSettings.update({ where: { eventId }, data: { gallery } });
    return { gallery };
  }

  /** The race page's own fields, checked: what is included, labels, FAQ, video, bib pickup */
  private pageFields(dto: RaceSettingsDto) {
    const included = dto.included?.map((v) => v.toUpperCase());
    if (included?.some((v) => !(INCLUDED as readonly string[]).includes(v))) throw new BadRequestException('Élément inclus inconnu');
    const labels = dto.labels?.map((l) => l.trim()).filter(Boolean);
    if (labels && new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) throw new BadRequestException('Chaque label une seule fois');
    const faq = dto.faq?.map((x, i) => {
      const q = typeof x?.q === 'string' ? x.q.trim() : '';
      const a = typeof x?.a === 'string' ? x.a.trim() : '';
      if (!q || !a) throw new BadRequestException(`FAQ, question ${i + 1} : question et réponse requises`);
      if (q.length > 200 || a.length > 2000) throw new BadRequestException(`FAQ, question ${i + 1} : trop longue`);
      return { q, a };
    });
    const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
    return {
      included: included ? [...new Set(included)] : undefined,
      labels,
      faq: faq as Prisma.InputJsonValue | undefined,
      videoUrl: cleanUrl(dto.videoUrl, 'Vidéo', /(^|\.)(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com)$/i),
      pickupPlace: text(dto.pickupPlace),
      pickupHours: text(dto.pickupHours),
      pickupMapUrl: cleanUrl(dto.pickupMapUrl, 'Plan d\'accès'),
    };
  }

  // ─── Public ─────────────────────────────────────────────────────────────────

  /**
   * Races of a published « Course »: today's price (with ZAYA's fee when the buyer pays it),
   * the places left and the next tier, and the conditions shown before buying.
   */
  async getPublic(eventId: string, at = new Date()) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, type: true, status: true, endDate: true, showAfterEnd: true, currency: true, feePayer: true, hiddenAt: true },
    });
    const ended = !!event && event.endDate < at;
    const visible = !!event && (event.status === 'PUBLISHED' || (ended && event.status === 'COMPLETED'))
      && (!ended || event.showAfterEnd) && event.type === EventType.RACE && !event.hiddenAt;
    if (!visible) throw new NotFoundException('Cette course n\'est pas disponible');

    const [settings, races] = await Promise.all([
      this.prisma.raceSettings.findUnique({ where: { eventId } }),
      this.prisma.race.findMany({
        where: { eventId },
        include: { priceTiers: true },
        orderBy: [{ position: 'asc' }, { startAt: 'asc' }],
      }),
    ]);
    const s = this.settingsOut(settings);
    const price = (amount: number) => buyerUnitPrice(amount, event.feePayer, event.currency);

    return {
      currency: event.currency,
      races: races.map((r) => {
        const tiers = r.priceTiers.map(tierRow);
        const current = event.status === 'PUBLISHED' && r.startAt > at ? activeTier(tiers, at) : null;
        const next = r.startAt > at ? nextTier(tiers, at) : null;
        return {
          ...this.raceOut(r),
          placesLeft: r.availableCount,
          full: r.availableCount <= 0,
          // No active tier: registrations not open yet, or closed
          open: !!current && r.availableCount > 0,
          price: current ? { label: current.label, amount: price(current.amount), free: current.amount === 0, until: current.endsAt } : null,
          track: r.track as unknown as Track | null,
          gpxUrl: r.gpxUrl,
          nextPrice: next ? { label: next.label, amount: price(next.amount), from: next.startsAt } : null,
        };
      }),
      conditions: {
        certificate: { required: s.certificateRequired, deadline: s.certificateDeadline },
        transfer: { allowed: !!s.transferDeadline && s.transferDeadline > at, deadline: s.transferDeadline, fee: s.transferFee },
        deferral: { allowed: !!s.deferralDeadline && s.deferralDeadline > at, deadline: s.deferralDeadline, fee: s.deferralFee },
        // Only races someone pays for can be refunded
        refund: races.some((r) => r.priceTiers.some((t) => Number(t.amount) > 0)) ? { policy: s.refundPolicy, deadline: s.refundDeadline } : null,
      },
      rules: s.rules,
      tshirtSizes: s.tshirtSizes,
      customFields: s.customFields,
      maxFreePerOrder: s.maxFreePerOrder,
      included: s.included,
      labels: s.labels,
      faq: s.faq,
      gallery: s.gallery,
      videoUrl: s.videoUrl,
      pickup: s.pickupPlace || s.pickupHours ? { place: s.pickupPlace, hours: s.pickupHours, mapUrl: s.pickupMapUrl } : null,
      resultsPublished: !!settings?.resultsPublishedAt,
    };
  }

  /**
   * Under a race's page: the organizer's other upcoming races, and similar ones from other
   * organizers (same city, or a race distance within 25 % of one of this event's)
   */
  async related(eventId: string, at = new Date()) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { organizerId: true, city: true, races: { select: { distanceKm: true } } },
    });
    if (!event) throw new NotFoundException('Cette course n\'est pas disponible');
    const upcoming = await this.prisma.event.findMany({
      where: { type: EventType.RACE, status: 'PUBLISHED', hiddenAt: null, endDate: { gt: at }, id: { not: eventId } },
      select: {
        id: true, name: true, startDate: true, timeZone: true, city: true, bannerUrl: true, currency: true, feePayer: true, organizerId: true,
        races: { select: { distanceKm: true, startAt: true, priceTiers: true }, orderBy: { distanceKm: 'desc' } },
      },
      orderBy: { startDate: 'asc' },
      take: 200,
    });
    const mine = event.races.map((r) => Number(r.distanceKm));
    const near = (d: number) => mine.some((m) => Math.abs(d - m) <= m * 0.25);
    const card = (e: (typeof upcoming)[number]) => {
      const prices = e.races
        .map((r) => activeTier(r.priceTiers.map((t) => ({ ...t, amount: Number(t.amount) })), at))
        .filter((t): t is NonNullable<typeof t> => !!t)
        .map((t) => buyerUnitPrice(t.amount, e.feePayer, e.currency));
      return {
        id: e.id, name: e.name, startDate: e.startDate, timeZone: e.timeZone, city: e.city, bannerUrl: e.bannerUrl,
        distances: e.races.map((r) => Number(r.distanceKm)),
        ...priceSummary(prices), currency: e.currency,
      };
    };
    const sameOrganizer = upcoming.filter((e) => e.organizerId === event.organizerId).slice(0, 4).map(card);
    const similar = upcoming
      .filter((e) => e.organizerId !== event.organizerId)
      .filter((e) => e.city.trim().toLowerCase() === event.city.trim().toLowerCase() || e.races.some((r) => near(Number(r.distanceKm))))
      .slice(0, 4)
      .map(card);
    return { sameOrganizer, similar };
  }

  /** The « Courses » section: upcoming published races, filtered, by date, with the filters' choices */
  async search(f: RaceSearch, at = new Date()) {
    const upcoming = await this.prisma.event.findMany({
      where: { type: EventType.RACE, status: 'PUBLISHED', hiddenAt: null, endDate: { gt: at } },
      select: {
        id: true, name: true, startDate: true, timeZone: true, city: true, venue: true, bannerUrl: true, currency: true, feePayer: true,
        races: { select: { name: true, distanceKm: true, surface: true, startAt: true, availableCount: true, priceTiers: true }, orderBy: { distanceKm: 'desc' } },
      },
      orderBy: { startDate: 'asc' },
      take: 500,
    });
    const searchable = upcoming.map((e) => ({ ...e, races: e.races.map((r) => ({ ...r, distanceKm: Number(r.distanceKm) })) }));
    const { results, cities, months } = searchRaces(searchable, f);
    return {
      results: results.map((e) => {
        const open = e.races
          .map((r) => (r.startAt > at ? activeTier(r.priceTiers.map((t) => ({ ...t, amount: Number(t.amount) })), at) : null))
          .filter((t): t is NonNullable<typeof t> => !!t);
        return {
          id: e.id, name: e.name, startDate: e.startDate, timeZone: e.timeZone, city: e.city, venue: e.venue, bannerUrl: e.bannerUrl,
          currency: e.currency,
          races: e.races.map((r) => ({ name: r.name, distanceKm: r.distanceKm, surface: r.surface })),
          ...priceSummary(open.map((t) => buyerUnitPrice(t.amount, e.feePayer, e.currency))),
          open: open.length > 0 && e.races.some((r) => r.availableCount > 0),
        };
      }),
      cities,
      months,
      distances: Object.entries(DISTANCE_BANDS).map(([value, b]) => ({ value, label: b.label })),
    };
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private async findRace(eventId: string, raceId: string) {
    const race = await this.prisma.race.findFirst({
      where: { id: raceId, eventId },
      include: { priceTiers: { orderBy: { startsAt: 'asc' } } },
    });
    if (!race) throw new NotFoundException('Épreuve introuvable');
    return race;
  }

  /** A race starts during its event */
  private raceStart(value: string, event: { startDate: Date; endDate: Date }) {
    const d = new Date(value);
    if (d < event.startDate || d > event.endDate) {
      throw new BadRequestException('Le départ de l\'épreuve doit être pendant l\'événement (entre son début et sa fin)');
    }
    return d;
  }

  private tiersIn(tiers: PriceTierDto[]) {
    return tiers.map((t) => ({ label: t.label.trim(), amount: t.amount, startsAt: new Date(t.startsAt), endsAt: new Date(t.endsAt) }));
  }

  private raceOut(r: { id: string; name: string; distanceKm: Prisma.Decimal; surface: string; startAt: Date; capacity: number; minAge: number | null; position: number }) {
    return {
      id: r.id, name: r.name, distanceKm: Number(r.distanceKm), surface: r.surface,
      startAt: r.startAt, capacity: r.capacity, minAge: r.minAge, position: r.position,
    };
  }

  private raceForOrganizer(r: any) {
    const now = new Date();
    return {
      ...this.raceOut(r),
      bibStart: r.bibStart,
      bibEnd: r.bibEnd,
      taken: r.capacity - r.availableCount,
      priceTiers: r.priceTiers.map((t: any) => ({ id: t.id, ...tierRow(t), active: activeTier([tierRow(t)], now) !== null })),
      track: (r.track as Track | null) ?? null,
      gpxUrl: r.gpxUrl ?? null,
    };
  }

  /** Settings as numbers and dates; the defaults when the organizer has not saved any yet */
  private settingsOut(s: Awaited<ReturnType<PrismaService['raceSettings']['findUnique']>>) {
    return {
      certificateRequired: s?.certificateRequired ?? false,
      certificateDeadline: s?.certificateDeadline ?? null,
      transferDeadline: s?.transferDeadline ?? null,
      transferFee: s?.transferFee != null ? Number(s.transferFee) : null,
      deferralDeadline: s?.deferralDeadline ?? null,
      deferralFee: s?.deferralFee != null ? Number(s.deferralFee) : null,
      refundPolicy: s?.refundPolicy ?? null,
      refundDeadline: s?.refundDeadline ?? null,
      rules: s?.rules ?? null,
      tshirtSizes: s?.tshirtSizes ?? [],
      customFields: (s?.customFields as unknown[]) ?? [],
      maxFreePerOrder: s?.maxFreePerOrder ?? 10,
      included: s?.included ?? [],
      labels: s?.labels ?? [],
      faq: (s?.faq as { q: string; a: string }[]) ?? [],
      gallery: s?.gallery ?? [],
      videoUrl: s?.videoUrl ?? null,
      pickupPlace: s?.pickupPlace ?? null,
      pickupHours: s?.pickupHours ?? null,
      pickupMapUrl: s?.pickupMapUrl ?? null,
    };
  }
}
