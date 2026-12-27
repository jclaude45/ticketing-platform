/**
 * Import of places (brief, section 4 « Import mensuel »). planImport() is pure: from the
 * sources' records and the places already in the base, it decides what to add, update, hide
 * and bring back. applyPlan() writes it; rollbackRun() undoes a published import.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import {
  CATEGORY_KEYS, IMPORT_RULES, communeOf, defaultCategory, distanceMeters, normalizeName, normalizePhone, samePlace,
} from './places.core';

/** One line of the extraction file (scripts/places/extract_places.py) */
export interface SourceRecord {
  source: string;
  sourceId: string;
  name: string | null;
  sourceCategory: string | null;
  latitude: number;
  longitude: number;
  address?: string | null;
  locality?: string | null;
  phone?: string | null;
  website?: string | null;
  socials?: Record<string, string> | null;
  /** Overture's confidence score, 0 to 1 */
  confidence?: number | null;
  /** When the source last updated the record (ISO) */
  updatedAt?: string | null;
  closed?: boolean;
  license: string;
  raw: unknown;
}

export interface ExistingPlace {
  id: string;
  name: string;
  category: string;
  latitude: number;
  longitude: number;
  address: string | null;
  commune: string | null;
  phone: string | null;
  website: string | null;
  socials: unknown;
  status: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
  partner: boolean;
  lockedFields: string[];
  hiddenById: string | null;
  hiddenReason: string | null;
  sources: { source: string; sourceId: string; missedImports: number }[];
}

export interface Area { south: number; west: number; north: number; east: number }

/** Fields an import may write on a place (never the ones the team locked) */
const FIELDS = ['name', 'category', 'latitude', 'longitude', 'address', 'commune', 'phone', 'website', 'socials'] as const;
type Fields = { [K in (typeof FIELDS)[number]]: any };

export const HIDDEN_BY_IMPORT = 'Absent de deux imports';
export const HIDDEN_BY_ROLLBACK = 'Import annulé';

export interface Plan {
  creates: { id: string; fields: Fields; nameNorm: string }[];
  updates: { id: string; before: Partial<Fields>; after: Partial<Fields> }[];
  sources: {
    placeId: string; source: string; sourceId: string; license: string; sourceCategory: string | null;
    sourceUpdatedAt: string | null; raw: unknown;
  }[];
  /** Records of the sources in this import that were not in it: one more miss */
  missed: { source: string; sourceId: string }[];
  hides: string[];
  unhides: string[];
}

export interface PlanResult {
  plan: Plan;
  report: { records: number; leftOut: Record<string, number>; errors: string[] };
  visibleBefore: number;
  visibleAfter: number;
  /** The team must publish it: first import, or more than maxVariation of change */
  needsReview: boolean;
}

type Mapping = Map<string, string | null>; // `${source}|${sourceCategory}` → zaya category or null

export function categoryOf(mapping: Mapping, source: string, sourceCategory: string | null): string | null {
  const key = `${source}|${sourceCategory ?? ''}`;
  const z = mapping.has(key) ? mapping.get(key)! : defaultCategory(source, sourceCategory);
  return z && CATEGORY_KEYS.has(z) ? z : null;
}

/** A grid of ~100 m cells to find nearby places without comparing every pair */
class Grid<T extends { latitude: number; longitude: number }> {
  private cells = new Map<string, T[]>();
  private key(lat: number, lon: number) { return `${Math.floor(lat * 1000)}:${Math.floor(lon * 1000)}`; }
  add(item: T) {
    const k = this.key(item.latitude, item.longitude);
    (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(item);
  }
  near(lat: number, lon: number): T[] {
    const [a, b] = [Math.floor(lat * 1000), Math.floor(lon * 1000)];
    const out: T[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(this.cells.get(`${a + i}:${b + j}`) ?? []));
    return out;
  }
}

export function planImport(
  input: SourceRecord[],
  existing: ExistingPlace[],
  mapping: Mapping,
  area: Area,
  now = new Date(),
): PlanResult {
  const leftOut: Record<string, number> = {};
  const errors: string[] = [];
  const out = (reason: string) => { leftOut[reason] = (leftOut[reason] ?? 0) + 1; };
  const staleBefore = new Date(now);
  staleBefore.setMonth(staleBefore.getMonth() - IMPORT_RULES.staleMonths);
  const importedSources = new Set(input.map((r) => r.source));

  // 1. Filters
  type Rec = SourceRecord & { category: string; stale: boolean };
  const records: Rec[] = [];
  const seenIds = new Set<string>();
  for (const r of input) {
    const id = `${r.source}|${r.sourceId}`;
    if (seenIds.has(id)) { out('en double dans le fichier'); continue; }
    seenIds.add(id);
    if (!r.name?.trim()) { out('sans nom'); continue; }
    if (!Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) { errors.push(`${id} : position invalide`); continue; }
    if (r.latitude < area.south || r.latitude > area.north || r.longitude < area.west || r.longitude > area.east) { out('hors zone'); continue; }
    if (r.closed) { out('fermé'); continue; }
    if (r.source === 'overture' && (r.confidence ?? 1) < IMPORT_RULES.minConfidence) { out('confiance trop basse'); continue; }
    const category = categoryOf(mapping, r.source, r.sourceCategory);
    if (!category) { out('hors catégorie ZAYA'); continue; }
    const updated = r.updatedAt ? new Date(r.updatedAt) : null;
    records.push({ ...r, name: r.name.trim(), category, stale: !!updated && updated < staleBefore });
  }

  // 2. Each record to a place: the one already holding it, a nearby same place, or a new one
  const bySourceId = new Map<string, ExistingPlace>();
  const grid = new Grid<{ id: string; name: string; category: string; latitude: number; longitude: number }>();
  for (const p of existing) {
    for (const s of p.sources) bySourceId.set(`${s.source}|${s.sourceId}`, p);
    if (p.status !== 'CLOSED') grid.add(p);
  }
  const groups = new Map<string, Rec[]>(); // place id (existing or new) → its records
  const isNew = new Set<string>();
  for (const r of records) {
    let placeId = bySourceId.get(`${r.source}|${r.sourceId}`)?.id;
    if (!placeId) {
      const match = grid.near(r.latitude, r.longitude)
        .filter((p) => samePlace(r as any, p))
        .sort((a, b) => distanceMeters(r.latitude, r.longitude, a.latitude, a.longitude) - distanceMeters(r.latitude, r.longitude, b.latitude, b.longitude))[0];
      if (match) placeId = match.id;
      else {
        placeId = randomUUID();
        isNew.add(placeId);
        grid.add({ id: placeId, name: r.name!, category: r.category, latitude: r.latitude, longitude: r.longitude });
      }
    }
    (groups.get(placeId) ?? groups.set(placeId, []).get(placeId)!).push(r);
  }

  // 3. A record not updated for 24 months is kept only when another source confirms the place
  for (const [placeId, recs] of groups) {
    const fresh = recs.filter((r) => !r.stale);
    const confirmed = fresh.length > 0 && new Set(recs.map((r) => r.source)).size > 1;
    const kept = confirmed ? recs : fresh;
    for (let i = recs.length - kept.length; i > 0; i--) out('pas mis à jour depuis 24 mois');
    if (kept.length) groups.set(placeId, kept);
    else { groups.delete(placeId); isNew.delete(placeId); }
  }

  // 4. Fields: the most recently updated record first; the others fill the gaps
  const fieldsOf = (recs: Rec[]): Fields => {
    const sorted = [...recs].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    const first = <T>(f: (r: Rec) => T | null | undefined): T | null => {
      for (const r of sorted) { const v = f(r); if (v !== null && v !== undefined && v !== '') return v; }
      return null;
    };
    const top = sorted[0];
    const socials = Object.assign({}, ...sorted.slice().reverse().map((r) => r.socials ?? {}));
    return {
      name: top.name,
      category: top.category,
      latitude: Math.round(top.latitude * 1e6) / 1e6,
      longitude: Math.round(top.longitude * 1e6) / 1e6,
      address: first((r) => r.address?.trim()),
      commune: communeOf(top.latitude, top.longitude, ...sorted.map((r) => r.locality), ...sorted.map((r) => r.address)),
      phone: first((r) => normalizePhone(r.phone)),
      website: first((r) => r.website?.trim()),
      socials: Object.keys(socials).length ? socials : null,
    };
  };

  const plan: Plan = { creates: [], updates: [], sources: [], missed: [], hides: [], unhides: [] };
  const existingById = new Map(existing.map((p) => [p.id, p]));
  for (const [placeId, recs] of groups) {
    const fields = fieldsOf(recs);
    if (isNew.has(placeId)) {
      plan.creates.push({ id: placeId, fields, nameNorm: normalizeName(fields.name) });
    } else {
      const p = existingById.get(placeId)!;
      // A partner's or a claimed place is the manager's: an import only adds its sources
      const before: Partial<Fields> = {};
      const after: Partial<Fields> = {};
      if (!p.partner) {
        for (const f of FIELDS) {
          if (p.lockedFields.includes(f)) continue;
          if (JSON.stringify((p as any)[f] ?? null) !== JSON.stringify(fields[f] ?? null)) {
            before[f] = (p as any)[f] ?? null;
            after[f] = fields[f];
          }
        }
      }
      if (Object.keys(after).length) plan.updates.push({ id: placeId, before, after });
      if (p.status === 'HIDDEN' && !p.hiddenById && p.hiddenReason === HIDDEN_BY_IMPORT) plan.unhides.push(placeId);
    }
    for (const r of recs) {
      plan.sources.push({
        placeId, source: r.source, sourceId: r.sourceId, license: r.license, sourceCategory: r.sourceCategory,
        sourceUpdatedAt: r.updatedAt ?? null, raw: r.raw,
      });
    }
  }

  // 5. Places absent from two imports in a row in all their sources are hidden, not deleted
  const kept = new Set(plan.sources.map((s) => `${s.source}|${s.sourceId}`));
  for (const p of existing) {
    let allMissed = p.sources.length > 0;
    for (const s of p.sources) {
      const id = `${s.source}|${s.sourceId}`;
      if (kept.has(id)) { allMissed = false; continue; }
      if (!importedSources.has(s.source)) { if (s.missedImports < 2) allMissed = false; continue; }
      plan.missed.push({ source: s.source, sourceId: s.sourceId });
      if (s.missedImports + 1 < 2) allMissed = false;
    }
    if (allMissed && p.status === 'ACTIVE' && !p.partner) plan.hides.push(p.id);
  }

  const visibleBefore = existing.filter((p) => p.status === 'ACTIVE').length;
  const visibleAfter = visibleBefore + plan.creates.length - plan.hides.length + plan.unhides.length;
  const variation = visibleBefore ? Math.abs(visibleAfter - visibleBefore) / visibleBefore : 1;
  return {
    plan,
    report: { records: input.length, leftOut, errors },
    visibleBefore,
    visibleAfter,
    needsReview: visibleBefore === 0 || variation > IMPORT_RULES.maxVariation,
  };
}

// ─── Writing ────────────────────────────────────────────────────────────────

const CHUNK = 500;
function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

/** Writes a plan; the place list then is what the run's « Annuler » brings back */
export async function applyPlan(prisma: PrismaClient, runId: string, plan: Plan) {
  for (const part of chunks(plan.creates)) {
    await prisma.place.createMany({
      data: part.map((c) => ({ id: c.id, nameNorm: c.nameNorm, ...c.fields, socials: c.fields.socials ?? undefined })),
    });
  }
  for (const part of chunks(plan.updates)) {
    await prisma.$transaction(part.map((u) => prisma.place.update({
      where: { id: u.id },
      data: { ...u.after, ...(u.after.name ? { nameNorm: normalizeName(u.after.name) } : {}) } as any,
    })));
  }
  for (const part of chunks(plan.sources)) {
    await prisma.$transaction(part.map((s) => prisma.placeSource.upsert({
      where: { source_sourceId: { source: s.source, sourceId: s.sourceId } },
      create: {
        placeId: s.placeId, source: s.source, sourceId: s.sourceId, license: s.license, sourceCategory: s.sourceCategory,
        sourceUpdatedAt: s.sourceUpdatedAt ? new Date(s.sourceUpdatedAt) : null, raw: s.raw as any, lastImportId: runId,
      },
      update: {
        placeId: s.placeId, license: s.license, sourceCategory: s.sourceCategory,
        sourceUpdatedAt: s.sourceUpdatedAt ? new Date(s.sourceUpdatedAt) : null, raw: s.raw as any,
        missedImports: 0, lastImportId: runId,
      },
    })));
  }
  for (const part of chunks(plan.missed)) {
    await prisma.$transaction(part.map((m) => prisma.placeSource.update({
      where: { source_sourceId: { source: m.source, sourceId: m.sourceId } },
      data: { missedImports: { increment: 1 } },
    })));
  }
  if (plan.hides.length) {
    await prisma.place.updateMany({
      where: { id: { in: plan.hides }, status: 'ACTIVE' },
      data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: HIDDEN_BY_IMPORT, hiddenById: null },
    });
  }
  if (plan.unhides.length) {
    await prisma.place.updateMany({
      where: { id: { in: plan.unhides }, status: 'HIDDEN', hiddenById: null, hiddenReason: HIDDEN_BY_IMPORT },
      data: { status: 'ACTIVE', hiddenAt: null, hiddenReason: null },
    });
  }
}

/**
 * Undoes a published import: the places it added are hidden, the ones it hid come back, and the
 * fields it changed get their former values (unless the team corrected them since).
 */
export async function rollbackPlan(prisma: PrismaClient, plan: Plan) {
  const added = plan.creates.map((c) => c.id);
  if (added.length) {
    await prisma.place.updateMany({
      where: { id: { in: added }, status: 'ACTIVE' },
      data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: HIDDEN_BY_ROLLBACK, hiddenById: null },
    });
  }
  if (plan.hides.length) {
    await prisma.place.updateMany({
      where: { id: { in: plan.hides }, status: 'HIDDEN', hiddenById: null, hiddenReason: HIDDEN_BY_IMPORT },
      data: { status: 'ACTIVE', hiddenAt: null, hiddenReason: null },
    });
  }
  if (plan.unhides.length) {
    await prisma.place.updateMany({
      where: { id: { in: plan.unhides }, status: 'ACTIVE' },
      data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: HIDDEN_BY_IMPORT, hiddenById: null },
    });
  }
  const places = await prisma.place.findMany({ where: { id: { in: plan.updates.map((u) => u.id) } }, select: { id: true, lockedFields: true } });
  const locked = new Map(places.map((p) => [p.id, p.lockedFields]));
  for (const part of chunks(plan.updates)) {
    await prisma.$transaction(part.filter((u) => locked.has(u.id)).map((u) => {
      const data: any = {};
      for (const [k, v] of Object.entries(u.before)) if (!locked.get(u.id)!.includes(k)) data[k] = v;
      if (data.name) data.nameNorm = normalizeName(data.name);
      return prisma.place.update({ where: { id: u.id }, data });
    }));
  }
}
