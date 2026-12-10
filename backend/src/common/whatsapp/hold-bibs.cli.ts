/**
 * Queues the WhatsApp bib message of the confirmed runners registered since a date whose
 * number opted in: for those whose send failed while Meta was reviewing the template. Sent by
 * the 10-minute job once approved. Prints counts only.
 *   node dist/common/whatsapp/hold-bibs.cli.js 2026-12-10T00:00:00Z            dry run
 *   node dist/common/whatsapp/hold-bibs.cli.js 2026-12-10T00:00:00Z --apply
 */
import { PrismaClient } from '@prisma/client';
import { WhatsappService } from './whatsapp.service';
import { WHATSAPP_TEMPLATES } from './whatsapp-templates';

async function main() {
  const since = new Date(process.argv[2] ?? '');
  if (isNaN(since.getTime())) throw new Error('Date de début manquante (ex. 2026-12-10T00:00:00Z)');
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  const opted = await prisma.whatsappContact.findMany({ where: { optedInAt: { not: null } }, select: { phone: true, optedInAt: true, optedOutAt: true } });
  const phones = opted.filter((c) => !c.optedOutAt || c.optedOutAt < c.optedInAt!).map((c) => c.phone);
  const runners = await prisma.participant.findMany({
    where: { status: 'CONFIRMED', bibNumber: { not: null }, confirmedAt: { gte: since }, phone: { in: phones } },
    select: { phone: true, firstName: true, bibNumber: true, eventId: true, race: { select: { name: true, startAt: true } } },
  });
  const template = WHATSAPP_TEMPLATES.bib.name;
  const already = new Set((await prisma.whatsappPending.findMany({ where: { template }, select: { phone: true, params: true } }))
    .map((p) => `${p.phone}:${(p.params as string[])[3]}`));
  let queued = 0;
  for (const r of runners) {
    if (already.has(`${r.phone}:${r.bibNumber}`)) continue;
    const event = await prisma.event.findUniqueOrThrow({ where: { id: r.eventId }, select: { name: true, timeZone: true } });
    const start = r.race.startAt.toLocaleString('fr-FR', { timeZone: event.timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    if (apply) {
      await prisma.whatsappPending.create({ data: { phone: r.phone, template, params: [r.firstName, event.name, r.race.name, String(r.bibNumber), start] } });
    }
    queued++;
  }
  console.log(`${runners.length} coureur(s) concernés, ${queued} message(s) ${apply ? 'mis en attente' : 'à mettre en attente (relancer avec --apply)'}`);
  await prisma.$disconnect();
}

void WhatsappService; // same module as the 10-minute job that sends them
main().catch((e) => { console.error(e.message); process.exit(1); });
