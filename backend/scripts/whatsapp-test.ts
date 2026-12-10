/**
 * Sends a test ticket and a test bib on WhatsApp through the real WhatsappService (local use).
 * The number must have opted in (WhatsappContact). Prints only whether each message went.
 *   npx ts-node -T scripts/whatsapp-test.ts +243…
 */
import { PrismaClient } from '@prisma/client';
import { WhatsappService } from '../src/common/whatsapp/whatsapp.service';

async function main() {
  const phone = process.argv[2];
  if (!phone) throw new Error('Numéro manquant');
  const settings: Record<string, string | undefined> = {
    'kapso.apiKey': process.env.KAPSO_API_KEY,
    'kapso.phoneNumberId': process.env.KAPSO_PHONE_NUMBER_ID,
    'kapso.baseUrl': process.env.KAPSO_BASE_URL || 'https://api.kapso.ai/meta/whatsapp/v24.0',
  };
  const prisma = new PrismaClient();
  const wa = new WhatsappService({ get: (k: string) => settings[k] } as any, prisma as any);
  const bib = await wa.sendBib(phone, { name: 'Jean Claude', event: 'Marathon de Kinshasa (test)', race: '10 km', bib: 8004, start: 'dimanche 13 juin à 06:30' });
  const ticket = await wa.sendTicket(phone, { name: 'Jean Claude', event: 'Kinshasa Live Festival (test)', when: 'samedi 20 mars à 18:00', category: 'VIP', linkToken: 'test' });
  const appOnly = await wa.sendTicket(phone, { name: 'Jean Claude', event: 'Kinshasa Live Festival (test)', when: 'samedi 20 mars à 18:00', category: 'VIP', appOnly: true });
  console.log(`dossard: ${bib ? 'envoyé' : 'non envoyé'} · billet: ${ticket ? 'envoyé' : 'non envoyé'} · billet app: ${appOnly ? 'envoyé' : 'non envoyé'}`);
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
