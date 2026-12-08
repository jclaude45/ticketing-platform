/**
 * Example data of the races module: a marathon with 4 races (one free), 2 price tiers each,
 * a medical certificate required, transfer, deferral and refund rules, and questions.
 *
 *   npx ts-node prisma/seed-race-demo.ts <organizer e-mail>
 *
 * Local databases only: it refuses any other host. Running it again replaces the example.
 */
import { EventStatus, EventType, PrismaClient, Role } from '@prisma/client';
import { RacesService } from '../src/races/races.service';

const NAME = 'Marathon de Kinshasa (exemple)';

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Base ${host} : ce script ne remplit que la base locale`);
  const email = process.argv[2];
  if (!email) throw new Error('Usage : npx ts-node prisma/seed-race-demo.ts <e-mail de l\'organisateur>');

  const prisma = new PrismaClient();
  try {
    const organizer = await prisma.user.findUnique({ where: { email } });
    if (!organizer) throw new Error(`Aucun compte ${email}`);
    // The previous example, with the registrations and orders made on it (local tests)
    const previous = await prisma.event.findMany({ where: { organizerId: organizer.id, name: NAME }, select: { id: true } });
    const ids = previous.map((e) => e.id);
    await prisma.participant.deleteMany({ where: { eventId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { eventId: { in: ids } } });
    await prisma.event.deleteMany({ where: { id: { in: ids } } });

    // Sunday 13 June 2027, Kinshasa (UTC+1)
    const event = await prisma.event.create({
      data: {
        name: NAME,
        description: 'Course sur route au cœur de Kinshasa : marathon, semi-marathon, 10 km et 5 km populaire.',
        venue: 'Boulevard du 30 Juin',
        address: 'Départ place de la Gare',
        city: 'Kinshasa',
        country: 'RDC',
        startDate: new Date('2027-06-13T04:00:00Z'),
        endDate: new Date('2027-06-13T14:00:00Z'),
        totalCapacity: 8000,
        status: EventStatus.PUBLISHED,
        type: EventType.RACE,
        currency: 'USD',
        organizerId: organizer.id,
      },
    });

    const races = new RacesService(prisma as any, {} as any);
    const as = [event.id, organizer.id, Role.ORGANIZER] as const;
    const tiers = (early: number, normal: number, start: string) => [
      { label: 'Early bird', amount: early, startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-03-01T00:00:00Z' },
      { label: 'Normal', amount: normal, startsAt: '2027-03-01T00:00:00Z', endsAt: start },
    ];
    const created = [];
    for (const r of [
      { name: 'Marathon', distanceKm: 42.195, startAt: '2027-06-13T05:00:00Z', capacity: 1500, minAge: 18, bibStart: 1, bibEnd: 1999, early: 40, normal: 50 },
      { name: 'Semi-marathon', distanceKm: 21.1, startAt: '2027-06-13T05:30:00Z', capacity: 2500, minAge: 16, bibStart: 2001, bibEnd: 4999, early: 25, normal: 35 },
      { name: '10 km', distanceKm: 10, startAt: '2027-06-13T06:30:00Z', capacity: 2500, minAge: 14, bibStart: 5001, bibEnd: 7999, early: 15, normal: 20 },
      { name: '5 km populaire', distanceKm: 5, startAt: '2027-06-13T07:30:00Z', capacity: 1500, minAge: 8, bibStart: 8001, bibEnd: 9999, early: 0, normal: 0 },
    ]) {
      created.push(await races.createRace(...as, {
        name: r.name, distanceKm: r.distanceKm, surface: 'ROAD', startAt: r.startAt, capacity: r.capacity,
        minAge: r.minAge, bibStart: r.bibStart, bibEnd: r.bibEnd, priceTiers: tiers(r.early, r.normal, r.startAt),
      }));
    }

    await races.saveSettings(...as, {
      certificateRequired: true,
      certificateDeadline: '2027-06-06T22:00:00Z',
      transferDeadline: '2027-05-30T22:00:00Z',
      transferFee: 5,
      deferralDeadline: '2027-05-15T22:00:00Z',
      deferralFee: 10,
      refundPolicy: 'Remboursement de 80 % du prix jusqu\'au 30 avril 2027, sur demande à l\'organisateur. Aucun remboursement ensuite.',
      refundDeadline: '2027-04-30T22:00:00Z',
      rules: 'Je certifie être en bonne santé et avoir pris connaissance du règlement de la course.',
      tshirtSizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
      maxFreePerOrder: 10,
      customFields: [
        { id: 'licence', type: 'FILE', label: 'Licence d\'athlétisme', help: 'Facultatif : licenciés d\'un club', required: false, templateIds: [created[0].id, created[1].id] },
        { id: 'record', type: 'DATE', label: 'Date de votre dernier marathon', required: false, templateIds: [created[0].id] },
        {
          id: 'source', type: 'CHOICE', label: 'Comment avez-vous connu la course ?', required: false,
          options: [{ id: 'radio', label: 'Radio' }, { id: 'social', label: 'Réseaux sociaux' }, { id: 'friend', label: 'Un ami' }],
        },
      ],
    });

    console.log(`« ${NAME} » créé (${event.id}) pour ${email} : ${created.map((r) => r.name).join(', ')}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
