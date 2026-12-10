/**
 * WhatsApp message templates of ZAYA (UTILITY, French). Meta approves each one before it can
 * be sent, and an approved template cannot be edited: a change is a new name (_v2…).
 * Submitted by src/common/whatsapp/templates.cli.ts; sent by WhatsappService.
 */
const SITE = 'https://zaya.live';

export const WHATSAPP_TEMPLATES = {
  /** A ticket with its QR: the button opens its personal page (zaya.live/b/<token>) */
  ticket: {
    name: 'zaya_billet_v1',
    body: 'Bonjour {{1}}, votre billet pour {{2}} le {{3}} est confirmé ({{4}}). Présentez son QR code à l’entrée, depuis ce lien ou l’app ZAYA.',
    example: ['Grâce', 'Kinshasa Live Festival', 'samedi 20 mars à 18:00', 'VIP'],
    button: { text: 'Voir mon billet', url: `${SITE}/b/{{1}}`, example: `${SITE}/b/3f2b9c1e0d4a4b6c8e7f1a2b3c4d5e6fabcdefghij23` },
  },
  /**
   * « Billets uniquement dans l'app »: no QR outside the app. No button: Meta took the v1
   * (« Ouvrir l'app ZAYA ») for marketing (INCORRECT_CATEGORY)
   */
  appOnlyTicket: {
    name: 'zaya_billet_app_v2',
    body: 'Bonjour {{1}}, votre billet pour {{2}} le {{3}} est confirmé ({{4}}). Il se trouve dans l’application ZAYA associée à ce numéro de téléphone : présentez-le depuis l’application à l’entrée, son QR code change toutes les 30 secondes.',
    example: ['Grâce', 'Kinshasa Live Festival', 'samedi 20 mars à 18:00', 'VIP'],
    button: null,
  },
  /** A race registration confirmed, with its bib number */
  bib: {
    name: 'zaya_dossard_v1',
    body: 'Bonjour {{1}}, votre inscription à {{2}} ({{3}}) est confirmée : dossard n° {{4}}, départ le {{5}}. Votre QR de retrait du dossard est dans l’e-mail de confirmation et dans l’app ZAYA.',
    example: ['Grâce', 'Marathon de Kinshasa', '10 km', '8004', 'dimanche 13 juin à 06:30'],
    button: { text: 'Mes inscriptions', url: `${SITE}/courses/mes-inscriptions` },
  },
} as const;

export type WhatsappTemplateKey = keyof typeof WHATSAPP_TEMPLATES;
