/**
 * Asks Kapso to report Meta's answer on each WhatsApp message (sent, delivered, read, failed)
 * to ZAYA's webhook (once). Needs KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID and KAPSO_WEBHOOK_SECRET
 * in the environment; the URL is https://app.zaya.live/api/v1/webhooks/kapso unless given.
 *
 *   docker exec ticketing_backend node dist/common/whatsapp/webhook.cli.js            lists the webhooks
 *   docker exec ticketing_backend node dist/common/whatsapp/webhook.cli.js --create   adds ZAYA's
 */
const apiKey = process.env.KAPSO_API_KEY;
const phoneNumberId = process.env.KAPSO_PHONE_NUMBER_ID;
const secret = process.env.KAPSO_WEBHOOK_SECRET;
const url = process.argv.find((a) => a.startsWith('https://')) ?? 'https://app.zaya.live/api/v1/webhooks/kapso';
const EVENTS = ['whatsapp.message.sent', 'whatsapp.message.delivered', 'whatsapp.message.read', 'whatsapp.message.failed'];

async function main() {
  if (!apiKey || !phoneNumberId) throw new Error('KAPSO_API_KEY et KAPSO_PHONE_NUMBER_ID sont nécessaires');
  const endpoint = `https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}/webhooks`;
  const headers = { 'X-API-Key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' };
  const list: any = await (await fetch(endpoint, { headers })).json().catch(() => null);
  const hooks: any[] = list?.data ?? [];
  for (const h of hooks) console.log(`${h.id}  ${h.kind}  ${h.active ? 'actif' : 'inactif'}  ${h.url}  ${(h.events ?? []).join(', ')}`);
  if (!hooks.length) console.log('Aucun webhook');
  if (!process.argv.includes('--create')) return;
  if (hooks.some((h) => h.url === url)) return console.log(`Déjà en place : ${url}`);
  if (!secret || secret.length < 32) throw new Error('KAPSO_WEBHOOK_SECRET (32 caractères ou plus) est nécessaire');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ whatsapp_webhook: { kind: 'kapso', url, secret_key: secret, events: EVENTS, active: true } }),
  });
  const json: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Kapso a refusé (${res.status}) : ${JSON.stringify(json?.error ?? json)}`);
  console.log(`Webhook créé : ${json?.data?.id} → ${url}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
