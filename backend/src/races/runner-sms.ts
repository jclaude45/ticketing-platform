import { includedText } from './included-names';

/**
 * The SMS to the runners: their bib, race, what the registration includes, the pickup and
 * their personal link (bib, pickup QR, start… without signing in). Sent by itself once a
 * registration is confirmed, and offered as the ready-made campaign message (frontend
 * communication page RUNNER_SMS: keep both alike). Within 2 SMS with a long pickup.
 */
export const RUNNER_SMS =
  '{{firstName}}, dossard {{bibNumber}} ({{raceName}}) confirmé pour {{eventName}}. ' +
  'Inclus : {{included}}. Retrait : {{pickup}}. Dossard et QR : {{runnerUrl}}';

/**
 * What a runner's message says of the registration and the bib pickup, as plain text (SMS):
 * what the registration includes, and where and when to pick the bib up (on site by default)
 */
export function runnerExtras(settings: { included?: string[] | null; pickupPlace?: string | null; pickupHours?: string | null } | null) {
  const included = includedText(settings?.included ?? []);
  const place = settings?.pickupPlace?.trim();
  const hours = settings?.pickupHours?.trim();
  return {
    included: included || 'voir la page de la course',
    pickup: place ? [place, hours].filter(Boolean).join(', ') : hours ? `sur place, ${hours}` : 'sur place, le jour de la course',
  };
}

export function fillRunnerSms(vars: Record<string, string>): string {
  return RUNNER_SMS.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
}
