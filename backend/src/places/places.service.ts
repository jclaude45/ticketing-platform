import { randomUUID } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { MAX_IMAGE_PIXELS } from '../common/image-limits';
import {
  CATEGORIES, CATEGORY_KEYS, COMMUNES, SOURCES, boundsAround, defaultCategory, distanceMeters, normalizeName, normalizePhone,
  searchScore, similarity,
} from './places.core';
import { Plan, applyPlan, categoryOf, rollbackPlan } from './places.import';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharp: typeof import('sharp').default = require('sharp');
const LABEL = new Map(CATEGORIES.map((c) => [c.key, c.label]));
/** At comparable distance a partner place comes first (LIE-07): it counts as this much closer */
const PARTNER_BOOST_METERS = Number(process.env.PLACES_PARTNER_BOOST_METERS) || 150;
const DISTANCES = [500, 1000, 3000, 5000];
const MAX_RADIUS = 20000;
/** Names of the visible places kept in memory for the search (a few thousand in Kinshasa) */
const SEARCH_CACHE_MS = 5 * 60 * 1000;
/** Fields the team may correct by hand (BO-07); an import never overwrites them afterwards */
const EDITABLE = ['name', 'category', 'latitude', 'longitude', 'address', 'commune', 'phone', 'website'] as const;

type Who = { id: string };

@Injectable()
export class PlacesService {
  private searchCache: { at: number; rows: { id: string; name: string; category: string; commune: string | null; latitude: number; longitude: number; partner: boolean; photoUrl: string | null }[] } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly storage?: StorageService) {}

  /** The app and the site show places only once the team turns PLACES_ENABLED on */
  static enabled() {
    return process.env.PLACES_ENABLED === 'true';
  }

  private card(p: { id: string; name: string; category: string; commune: string | null; latitude: number; longitude: number; partner: boolean; photoUrl?: string | null }, from?: { lat: number; lon: number }) {
    return {
      id: p.id, name: p.name, category: p.category, categoryLabel: LABEL.get(p.category) ?? p.category,
      commune: p.commune, latitude: p.latitude, longitude: p.longitude, partner: p.partner, photoUrl: p.photoUrl ?? null,
      distance: from ? Math.round(distanceMeters(from.lat, from.lon, p.latitude, p.longitude)) : null,
    };
  }

  /** The point the list starts from: the buyer's position, else the centre of the chosen commune (LIE-01) */
  private origin(lat?: number, lon?: number, commune?: string) {
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat: lat!, lon: lon! };
    const c = COMMUNES.find((x) => normalizeName(x.name) === normalizeName(commune)) ?? COMMUNES[0];
    return { lat: c.latitude, lon: c.longitude };
  }

  // ─── App and site ───────────────────────────────────────────────────────────

  /** LIE-01, LIE-03: visible places around a point, nearest first, by pages of `limit` */
  async list(q: { lat?: number; lon?: number; commune?: string; category?: string; radius?: number; openNow?: boolean; cursor?: string; limit?: number }) {
    const from = this.origin(q.lat, q.lon, q.commune);
    const radius = Math.min(MAX_RADIUS, Math.max(100, q.radius || 3000));
    const limit = Math.min(50, Math.max(1, q.limit || 20));
    const offset = Math.max(0, Number(q.cursor) || 0);
    // « Ouvert maintenant » only counts places whose hours ZAYA stores (partners, claimed
    // places: lot N4); none yet, so the filter shows nothing rather than a guess
    if (q.openNow) return { origin: from, radius, data: [], nextCursor: null };
    const b = boundsAround(from.lat, from.lon, radius);
    const rows = await this.prisma.place.findMany({
      where: {
        status: 'ACTIVE',
        latitude: { gte: b.south, lte: b.north },
        longitude: { gte: b.west, lte: b.east },
        ...(q.category && CATEGORY_KEYS.has(q.category) ? { category: q.category } : {}),
      },
      select: { id: true, name: true, category: true, commune: true, latitude: true, longitude: true, partner: true, photoUrl: true },
    });
    const ranked = rows
      .map((p) => ({ p, d: distanceMeters(from.lat, from.lon, p.latitude, p.longitude) }))
      .filter((x) => x.d <= radius)
      .sort((a, b) => (a.d - (a.p.partner ? PARTNER_BOOST_METERS : 0)) - (b.d - (b.p.partner ? PARTNER_BOOST_METERS : 0)));
    const page = ranked.slice(offset, offset + limit);
    return {
      origin: from,
      radius,
      data: page.map((x) => this.card(x.p, from)),
      nextCursor: offset + limit < ranked.length ? String(offset + limit) : null,
    };
  }

  /** LIE-02: the visible places of a map area, grouped by cells when zoomed out */
  async map(q: { south: number; west: number; north: number; east: number; zoom: number; category?: string }) {
    if (![q.south, q.west, q.north, q.east].every(Number.isFinite) || q.south >= q.north || q.west >= q.east) {
      throw new BadRequestException('Zone de carte invalide');
    }
    const rows = await this.prisma.place.findMany({
      where: {
        status: 'ACTIVE',
        latitude: { gte: q.south, lte: q.north },
        longitude: { gte: q.west, lte: q.east },
        ...(q.category && CATEGORY_KEYS.has(q.category) ? { category: q.category } : {}),
      },
      select: { id: true, name: true, category: true, commune: true, latitude: true, longitude: true, partner: true, photoUrl: true },
      take: 10000,
    });
    const zoom = Math.max(0, Math.min(22, Math.round(q.zoom || 12)));
    if (zoom >= 16 || rows.length <= 60) return { clusters: [], places: rows.map((p) => this.card(p)) };
    // Cells of about 60 screen pixels at this zoom (a 256-pixel tile spans 360 / 2^zoom degrees)
    const cell = (360 / 2 ** zoom) * (60 / 256);
    const cells = new Map<string, typeof rows>();
    for (const p of rows) {
      const k = `${Math.floor(p.latitude / cell)}:${Math.floor(p.longitude / cell)}`;
      (cells.get(k) ?? cells.set(k, []).get(k)!).push(p);
    }
    const clusters: { latitude: number; longitude: number; count: number }[] = [];
    const places: ReturnType<PlacesService['card']>[] = [];
    for (const group of cells.values()) {
      if (group.length === 1) places.push(this.card(group[0]));
      else clusters.push({
        latitude: group.reduce((s, p) => s + p.latitude, 0) / group.length,
        longitude: group.reduce((s, p) => s + p.longitude, 0) / group.length,
        count: group.length,
      });
    }
    return { clusters, places };
  }

  /** LIE-05: a visible place's page, from the stored data only, with its upcoming events */
  async get(id: string, from?: { lat: number; lon: number }) {
    const p = await this.prisma.place.findUnique({
      where: { id },
      include: { sources: { select: { source: true } } },
    });
    if (!p || p.status !== 'ACTIVE') throw new NotFoundException('Ce lieu n\'est pas disponible');
    // Until events are tied to a place (lot N3, AGX-02), the upcoming ones whose venue has this name
    const upcoming = await this.prisma.event.findMany({
      where: { status: 'PUBLISHED', hiddenAt: null, endDate: { gte: new Date() }, city: { contains: p.city, mode: 'insensitive' } },
      select: { id: true, name: true, venue: true, startDate: true, timeZone: true, bannerUrl: true },
      orderBy: { startDate: 'asc' },
      take: 300,
    });
    const events = upcoming
      .filter((e) => similarity(e.venue, p.name) >= 0.6)
      .slice(0, 10)
      .map(({ venue: _, ...e }) => e);
    const used = [...new Set(p.sources.map((s) => s.source))];
    return {
      ...this.card(p, from),
      address: p.address, city: p.city, phone: p.phone, website: p.website, socials: p.socials,
      events,
      sources: used.filter((s) => SOURCES[s]).map((s) => ({ key: s, ...SOURCES[s] })),
    };
  }

  private async searchRows() {
    if (this.searchCache && Date.now() - this.searchCache.at < SEARCH_CACHE_MS) return this.searchCache.rows;
    const rows = await this.prisma.place.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true, category: true, commune: true, latitude: true, longitude: true, partner: true, photoUrl: true },
    });
    this.searchCache = { at: Date.now(), rows };
    return rows;
  }

  /** LIE-04: places by name, tolerant of typos and accents, best match first */
  async searchPlaces(query: string, limit = 10, from?: { lat: number; lon: number }) {
    const q = (query ?? '').trim();
    if (q.length < 2) return [];
    const rows = await this.searchRows();
    return rows
      .map((p) => ({ p, s: searchScore(q, p.name) }))
      .filter((x) => x.s >= 0.45)
      .sort((a, b) => b.s - a.s || (from ? distanceMeters(from.lat, from.lon, a.p.latitude, a.p.longitude) - distanceMeters(from.lat, from.lon, b.p.latitude, b.p.longitude) : 0))
      .slice(0, limit)
      .map((x) => this.card(x.p, from));
  }

  /** What the app needs to draw its filters and the « Sources des données » page (LIE-03, LIE-10) */
  meta() {
    return {
      categories: CATEGORIES,
      distances: DISTANCES,
      communes: COMMUNES,
      sources: Object.entries(SOURCES).map(([key, s]) => ({ key, ...s })),
    };
  }

  // ─── Back-office ────────────────────────────────────────────────────────────

  private audit(who: Who, action: string, entityId: string, oldValues: any, newValues: any) {
    return this.prisma.auditLog.create({ data: { userId: who.id, action, entity: 'place', entityId, oldValues, newValues } });
  }

  async adminList(q: { search?: string; status?: string; category?: string; commune?: string; page?: number; limit?: number }) {
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
    const where: Prisma.PlaceWhereInput = {};
    if (q.status && ['ACTIVE', 'HIDDEN', 'CLOSED'].includes(q.status)) where.status = q.status as any;
    if (q.category && CATEGORY_KEYS.has(q.category)) where.category = q.category;
    if (q.commune) where.commune = q.commune;
    if (q.search?.trim()) where.nameNorm = { contains: normalizeName(q.search) };
    const [rows, total, counts] = await Promise.all([
      this.prisma.place.findMany({
        where, orderBy: [{ updatedAt: 'desc' }], skip: (page - 1) * limit, take: limit,
        select: {
          id: true, name: true, category: true, commune: true, address: true, phone: true, latitude: true, longitude: true,
          status: true, partner: true, photoUrl: true, hiddenAt: true, hiddenReason: true, lockedFields: true, updatedAt: true,
          sources: { select: { source: true } },
        },
      }),
      this.prisma.place.count({ where }),
      this.prisma.place.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    return {
      data: rows.map((p) => ({ ...p, categoryLabel: LABEL.get(p.category) ?? p.category, sources: [...new Set(p.sources.map((s) => s.source))] })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      categories: CATEGORIES,
      communes: COMMUNES.map((c) => c.name),
    };
  }

  /** Hides a place from the app and the site at once, without deleting it */
  async hide(id: string, reason: string, who: Who) {
    if (!reason?.trim()) throw new BadRequestException('Le motif est obligatoire');
    const p = await this.prisma.place.findUnique({ where: { id }, select: { status: true, hiddenReason: true } });
    if (!p) throw new NotFoundException('Lieu introuvable');
    await this.prisma.place.update({ where: { id }, data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: reason.trim().slice(0, 300), hiddenById: who.id } });
    await this.audit(who, 'place.hide', id, { status: p.status }, { status: 'HIDDEN', reason: reason.trim() });
    this.searchCache = null;
    return { id, status: 'HIDDEN' };
  }

  async show(id: string, who: Who) {
    const p = await this.prisma.place.findUnique({ where: { id }, select: { status: true, hiddenReason: true } });
    if (!p) throw new NotFoundException('Lieu introuvable');
    await this.prisma.place.update({ where: { id }, data: { status: 'ACTIVE', hiddenAt: null, hiddenReason: null, hiddenById: null } });
    await this.audit(who, 'place.show', id, { status: p.status, reason: p.hiddenReason }, { status: 'ACTIVE' });
    this.searchCache = null;
    return { id, status: 'ACTIVE' };
  }

  /** BO-07: a correction by hand; the corrected fields are locked against imports */
  async update(id: string, body: Record<string, any>, who: Who) {
    const p = await this.prisma.place.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Lieu introuvable');
    const data: Record<string, any> = {};
    for (const f of EDITABLE) {
      if (!(f in body)) continue;
      let v = body[f];
      if (f === 'name') { v = String(v ?? '').trim(); if (!v) throw new BadRequestException('Le nom est obligatoire'); }
      if (f === 'category' && !CATEGORY_KEYS.has(v)) throw new BadRequestException('Catégorie inconnue');
      if (f === 'latitude' || f === 'longitude') {
        v = Number(v);
        if (!Number.isFinite(v) || (f === 'latitude' ? Math.abs(v) > 90 : Math.abs(v) > 180)) throw new BadRequestException('Position invalide');
      }
      if (f === 'phone') { v = v ? normalizePhone(v) : null; if (body[f] && !v) throw new BadRequestException('Numéro invalide (+243…)'); }
      if (['address', 'commune', 'website'].includes(f)) v = v ? String(v).trim() : null;
      if (JSON.stringify(v) !== JSON.stringify((p as any)[f])) data[f] = v;
    }
    if (!Object.keys(data).length) return p;
    const locked = [...new Set([...p.lockedFields, ...Object.keys(data)])];
    const updated = await this.prisma.place.update({
      where: { id },
      data: { ...data, ...(data.name ? { nameNorm: normalizeName(data.name) } : {}), lockedFields: locked },
    });
    await this.audit(who, 'place.update', id, Object.fromEntries(Object.keys(data).map((k) => [k, (p as any)[k]])), data);
    this.searchCache = null;
    return updated;
  }

  /** The team's photo of a place (JPEG, PNG or WebP, 5 MB max): shown on its card and page */
  async setPhoto(id: string, file: { buffer: Buffer; mimetype: string }, who: Who) {
    if (!this.storage) throw new BadRequestException('Stockage indisponible');
    const p = await this.prisma.place.findUnique({ where: { id }, select: { photoUrl: true } });
    if (!p) throw new NotFoundException('Lieu introuvable');
    this.storage.validateFileType(file.mimetype, ['image/jpeg', 'image/png', 'image/webp']);
    this.storage.validateFileSize(file.buffer.length, 5 * 1024 * 1024);
    const meta = await sharp(file.buffer).metadata().catch(() => null);
    if (!meta?.width || !meta?.height) throw new BadRequestException('Image illisible');
    if (meta.width * meta.height > MAX_IMAGE_PIXELS) throw new BadRequestException('Image trop grande : 60 millions de pixels au maximum');
    // Light for the app's cards: 1200 px on the long side, JPEG
    const buffer = await sharp(file.buffer).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    // A name of our own: nothing from the request goes into the file path
    const stored = await this.storage.uploadBuffer(buffer, `${randomUUID()}.jpg`, 'image/jpeg', 'places');
    await this.prisma.place.update({ where: { id }, data: { photoUrl: stored.url } });
    await this.audit(who, 'place.photo', id, { photoUrl: p.photoUrl }, { photoUrl: stored.url });
    this.searchCache = null;
    return { id, photoUrl: stored.url };
  }

  async removePhoto(id: string, who: Who) {
    const p = await this.prisma.place.findUnique({ where: { id }, select: { photoUrl: true } });
    if (!p) throw new NotFoundException('Lieu introuvable');
    await this.prisma.place.update({ where: { id }, data: { photoUrl: null } });
    await this.audit(who, 'place.photo', id, { photoUrl: p.photoUrl }, { photoUrl: null });
    this.searchCache = null;
    return { id, photoUrl: null };
  }

  // ─── Imports (BO-04) ────────────────────────────────────────────────────────

  async imports() {
    const runs = await this.prisma.importRun.findMany({
      orderBy: { createdAt: 'desc' }, take: 30,
      select: {
        id: true, sources: true, version: true, area: true, status: true, records: true, added: true, updated: true, hidden: true,
        visibleBefore: true, visibleAfter: true, report: true, createdAt: true, decidedAt: true, decidedById: true,
      },
    });
    const lastPublished = runs.find((r) => r.status === 'PUBLISHED')?.id ?? null;
    return runs.map((r) => ({ ...r, canPublish: r.status === 'PENDING', canRollback: r.id === lastPublished }));
  }

  /** Writes an import that waited for validation */
  async publish(runId: string, who: Who) {
    const run = await this.prisma.importRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Import introuvable');
    if (run.status !== 'PENDING') throw new BadRequestException('Cet import n\'attend pas de validation');
    const newer = await this.prisma.importRun.count({ where: { createdAt: { gt: run.createdAt }, status: 'PUBLISHED' } });
    if (newer) throw new BadRequestException('Un import plus récent a déjà été publié');
    await applyPlan(this.prisma as any, run.id, run.plan as unknown as Plan);
    await this.prisma.importRun.update({ where: { id: runId }, data: { status: 'PUBLISHED', decidedAt: new Date(), decidedById: who.id } });
    await this.prisma.auditLog.create({ data: { userId: who.id, action: 'places.import.publish', entity: 'import', entityId: runId } });
    this.searchCache = null;
    return { id: runId, status: 'PUBLISHED' };
  }

  /** Back to the places visible before the last published import */
  async rollback(runId: string, who: Who) {
    const run = await this.prisma.importRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Import introuvable');
    const last = await this.prisma.importRun.findFirst({ where: { status: 'PUBLISHED' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (run.status !== 'PUBLISHED' || last?.id !== runId) throw new BadRequestException('Seul le dernier import publié peut être annulé');
    await rollbackPlan(this.prisma as any, run.plan as unknown as Plan);
    await this.prisma.importRun.update({ where: { id: runId }, data: { status: 'ROLLED_BACK', decidedAt: new Date(), decidedById: who.id } });
    await this.prisma.auditLog.create({ data: { userId: who.id, action: 'places.import.rollback', entity: 'import', entityId: runId } });
    this.searchCache = null;
    return { id: runId, status: 'ROLLED_BACK' };
  }

  // ─── Categories (BO-05) ─────────────────────────────────────────────────────

  async categories() {
    const [seen, mappings] = await Promise.all([
      this.prisma.placeSource.groupBy({ by: ['source', 'sourceCategory'], _count: { _all: true }, orderBy: { _count: { placeId: 'desc' } } }),
      this.prisma.categoryMapping.findMany(),
    ]);
    const map = new Map(mappings.map((m) => [`${m.source}|${m.sourceCategory}`, m]));
    return {
      categories: CATEGORIES,
      rows: seen.filter((s) => s.sourceCategory).map((s) => {
        const m = map.get(`${s.source}|${s.sourceCategory}`);
        return {
          source: s.source, sourceCategory: s.sourceCategory, places: s._count._all,
          zayaCategory: m ? m.zayaCategory : defaultCategory(s.source, s.sourceCategory),
          custom: !!m,
        };
      }),
    };
  }

  /**
   * Changes what a source's category becomes, at once on the existing places (BO-05): their
   * category is worked out again from their most recent source. Mapped to nothing, a place
   * left with no category is hidden. Places the team corrected by hand keep theirs.
   */
  async setCategory(body: { source: string; sourceCategory: string; zayaCategory: string | null }, who: Who) {
    const { source, sourceCategory } = body;
    const zaya = body.zayaCategory || null;
    if (!source || !sourceCategory) throw new BadRequestException('Source et catégorie d\'origine obligatoires');
    if (zaya && !CATEGORY_KEYS.has(zaya)) throw new BadRequestException('Catégorie ZAYA inconnue');
    const before = await this.prisma.categoryMapping.findUnique({ where: { source_sourceCategory: { source, sourceCategory } } });
    await this.prisma.categoryMapping.upsert({
      where: { source_sourceCategory: { source, sourceCategory } },
      create: { source, sourceCategory, zayaCategory: zaya, updatedById: who.id },
      update: { zayaCategory: zaya, updatedById: who.id },
    });
    await this.prisma.auditLog.create({
      data: { userId: who.id, action: 'places.category', entity: 'category', entityId: `${source}|${sourceCategory}`, oldValues: { zayaCategory: before?.zayaCategory ?? null }, newValues: { zayaCategory: zaya } },
    });

    const mapping = new Map((await this.prisma.categoryMapping.findMany()).map((m) => [`${m.source}|${m.sourceCategory}`, m.zayaCategory]));
    const places = await this.prisma.place.findMany({
      where: { sources: { some: { source, sourceCategory } }, partner: false, NOT: { lockedFields: { has: 'category' } } },
      select: { id: true, category: true, status: true, hiddenById: true, hiddenReason: true, sources: { select: { source: true, sourceCategory: true, sourceUpdatedAt: true } } },
    });
    let changed = 0;
    let hidden = 0;
    for (const p of places) {
      const sorted = [...p.sources].sort((a, b) => (b.sourceUpdatedAt?.getTime() ?? 0) - (a.sourceUpdatedAt?.getTime() ?? 0));
      const next = sorted.map((s) => categoryOf(mapping, s.source, s.sourceCategory)).find(Boolean) ?? null;
      if (!next) {
        if (p.status === 'ACTIVE') {
          await this.prisma.place.update({ where: { id: p.id }, data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: 'Catégorie retirée', hiddenById: who.id } });
          hidden++;
        }
      } else if (next !== p.category) {
        await this.prisma.place.update({ where: { id: p.id }, data: { category: next } });
        changed++;
      }
    }
    this.searchCache = null;
    return { changed, hidden };
  }
}

