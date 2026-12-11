/**
 * Mailtrap held the e-mails sent while it suspended the Transactional stream and does not
 * deliver them: the runners confirmed by e-mail in that window are marked « e-mail not
 * received » again, so « Renvoyer la confirmation › Par e-mail » sends them their bib, to the
 * verified addresses only. Prints counts only.
 *   node dist/races/held-emails.cli.js 2026-12-11T09:30:00Z 2026-12-11T11:30:00Z            dry run
 *   node dist/races/held-emails.cli.js 2026-12-11T09:30:00Z 2026-12-11T11:30:00Z --apply
 */
import { PrismaClient } from '@prisma/client';

async function main() {
  const from = new Date(process.argv[2] ?? '');
  const to = new Date(process.argv[3] ?? '');
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) throw new Error('Début et fin attendus (ex. 2026-12-11T09:30:00Z 2026-12-11T11:30:00Z)');
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  const where = { status: 'CONFIRMED' as const, confirmEmailAt: { gte: from, lte: to } };
  const runners = await prisma.participant.groupBy({ by: ['eventId'], where, _count: { _all: true } });
  for (const r of runners) {
    const event = await prisma.event.findUnique({ where: { id: r.eventId }, select: { name: true } });
    console.log(`${event?.name ?? r.eventId} : ${r._count._all} coureur(s) dont l’e-mail a été retenu`);
  }
  if (apply) {
    const { count } = await prisma.participant.updateMany({ where, data: { confirmEmailAt: null } });
    console.log(`${count} coureur(s) remis en « e-mail non reçu »`);
  } else {
    console.log('Relancer avec --apply pour les remettre en « e-mail non reçu »');
  }
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
