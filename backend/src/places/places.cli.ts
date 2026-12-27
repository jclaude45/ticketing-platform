/**
 * Imports the places of an extraction file (scripts/places/extract_places.py: one JSON record
 * per line, Overture and Foursquare together) into the base, following the brief's import rules.
 * The first import, or one that changes the visible places by more than 20 %, waits for the
 * team's « Publier » in the back-office (Lieux › Imports).
 *
 *   docker cp places.ndjson ticketing_backend:/tmp/places.ndjson
 *   docker exec ticketing_backend node dist/places/places.cli.js /tmp/places.ndjson --version 2026-12-16.0 [--dry-run]
 */
import { createReadStream } from 'fs';
import { createInterface } from 'readline';
import { PrismaClient } from '@prisma/client';
import { Area, ExistingPlace, SourceRecord, applyPlan, planImport } from './places.import';

/** Kinshasa side of the river (brief: import zone in parameter). TODO(question-ouverte): RDC, world */
const AREA: Area = {
  south: Number(process.env.PLACES_AREA_SOUTH) || -4.75,
  west: Number(process.env.PLACES_AREA_WEST) || 15.05,
  north: Number(process.env.PLACES_AREA_NORTH) || -4.2,
  east: Number(process.env.PLACES_AREA_EAST) || 16.0,
};

async function main() {
  const file = process.argv[2];
  const version = process.argv[process.argv.indexOf('--version') + 1];
  const dryRun = process.argv.includes('--dry-run');
  if (!file || !process.argv.includes('--version') || !version) {
    throw new Error('Usage : places.cli.js <fichier.ndjson> --version <version des sources> [--dry-run]');
  }

  const records: SourceRecord[] = [];
  let line = 0;
  for await (const text of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    line++;
    if (!text.trim()) continue;
    try { records.push(JSON.parse(text)); } catch { throw new Error(`Ligne ${line} : JSON invalide`); }
  }

  const prisma = new PrismaClient();
  try {
    const pending = await prisma.importRun.count({ where: { status: 'PENDING' } });
    if (pending && !dryRun) throw new Error('Un import attend déjà une validation dans le back-office : publiez-le ou annulez-le d\'abord');
    const [existing, mappings] = await Promise.all([
      prisma.place.findMany({
        select: {
          id: true, name: true, category: true, latitude: true, longitude: true, address: true, commune: true, phone: true,
          website: true, socials: true, status: true, partner: true, lockedFields: true, hiddenById: true, hiddenReason: true,
          sources: { select: { source: true, sourceId: true, missedImports: true } },
        },
      }),
      prisma.categoryMapping.findMany(),
    ]);
    const mapping = new Map(mappings.map((m) => [`${m.source}|${m.sourceCategory}`, m.zayaCategory]));
    const result = planImport(records, existing as ExistingPlace[], mapping, AREA);
    const { plan, report } = result;

    console.log(`${records.length} fiches lues (${[...new Set(records.map((r) => r.source))].join(', ')})`);
    for (const [reason, n] of Object.entries(report.leftOut)) console.log(`  écartées, ${reason} : ${n}`);
    for (const e of report.errors.slice(0, 20)) console.log(`  erreur : ${e}`);
    console.log(`Lieux ajoutés ${plan.creates.length}, modifiés ${plan.updates.length}, masqués ${plan.hides.length}, réaffichés ${plan.unhides.length}`);
    console.log(`Lieux visibles : ${result.visibleBefore} → ${result.visibleAfter}`);
    if (dryRun) return console.log('Essai (--dry-run) : rien n\'a été écrit');

    const run = await prisma.importRun.create({
      data: {
        sources: [...new Set(records.map((r) => r.source))], version, area: AREA as any,
        status: result.needsReview ? 'PENDING' : 'PUBLISHED',
        records: records.length, added: plan.creates.length, updated: plan.updates.length, hidden: plan.hides.length,
        visibleBefore: result.visibleBefore, visibleAfter: result.visibleAfter, report: report as any, plan: plan as any,
        decidedAt: result.needsReview ? null : new Date(),
      },
    });
    if (result.needsReview) {
      return console.log(`En attente de validation (premier import ou variation de plus de 20 %) : back-office › Lieux › Imports (${run.id})`);
    }
    await applyPlan(prisma, run.id, plan);
    console.log(`Publié (${run.id})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
