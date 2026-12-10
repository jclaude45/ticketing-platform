/**
 * Submits ZAYA's WhatsApp templates to Meta through Kapso (once; Meta reviews them, usually
 * within 24 hours). Needs KAPSO_API_KEY and KAPSO_BUSINESS_ACCOUNT_ID (the WhatsApp Business
 * Account id, from the Kapso dashboard) in the environment.
 *
 *   npx ts-node -T src/common/whatsapp/templates.cli.ts           shows what would be sent
 *   npx ts-node -T src/common/whatsapp/templates.cli.ts --send    submits them
 *   npx ts-node -T src/common/whatsapp/templates.cli.ts --send --only=zaya_billet_app_v2   one of them
 *   On the server: docker exec ticketing_backend node dist/common/whatsapp/templates.cli.js --send
 *
 * An approved template cannot be edited: change its name (_v2) in whatsapp-templates.ts.
 */
import { WHATSAPP_TEMPLATES } from './whatsapp-templates';

const base = (process.env.KAPSO_BASE_URL || 'https://api.kapso.ai/meta/whatsapp/v24.0').replace(/\/+$/, '');
const apiKey = process.env.KAPSO_API_KEY;
const waba = process.env.KAPSO_BUSINESS_ACCOUNT_ID;
const send = process.argv.includes('--send');

function definition(t: (typeof WHATSAPP_TEMPLATES)[keyof typeof WHATSAPP_TEMPLATES]) {
  const button = t.button as { text: string; url: string; example?: string } | null;
  return {
    name: t.name,
    language: 'fr',
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: t.body, example: { body_text: [[...t.example]] } },
      ...(button
        ? [{ type: 'BUTTONS', buttons: [{ type: 'URL', text: button.text, url: button.url, ...(button.example && { example: [button.example] }) }] }]
        : []),
    ],
  };
}

async function main() {
  // --only=name: one template (a new version after a refusal)
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  for (const t of Object.values(WHATSAPP_TEMPLATES).filter((x) => !only || x.name === only)) {
    const body = definition(t);
    if (!send) {
      console.log(JSON.stringify(body, null, 2));
      continue;
    }
    if (!apiKey || !waba) throw new Error('KAPSO_API_KEY et KAPSO_BUSINESS_ACCOUNT_ID sont nécessaires');
    const res = await fetch(`${base}/${encodeURIComponent(waba)}/message_templates`, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json: any = await res.json().catch(() => null);
    console.log(`${t.name} : ${res.ok ? `soumis (${json?.status ?? '?'})` : `refusé ${res.status} ${JSON.stringify(json?.error ?? json)}`}`);
  }
  if (!send) console.log('\nRien n’a été envoyé. Relancer avec --send pour soumettre ces modèles à Meta.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
