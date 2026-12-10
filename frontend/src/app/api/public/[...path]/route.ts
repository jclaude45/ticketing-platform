import { NextRequest, NextResponse } from 'next/server';

const BACKEND = (process.env.INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1')
  .replace(/\/$/, '');

// Strict whitelist — only known public routes are allowed through
const ALLOWED: RegExp[] = [
  /^\/public\/events$/,
  /^\/public\/events\/cities$/,
  /^\/public\/plans$/,
  /^\/public\/contact$/,
  /^\/public\/events\/[\w-]+$/,
  /^\/public\/events\/[\w-]+\/register$/,
  /^\/public\/events\/[\w-]+\/view$/,
  /^\/public\/events\/[\w-]+\/shop$/,
  // Races of a « Course », a bib transfer link, a waiting-list invitation
  /^\/public\/events\/[\w-]+\/races$/,
  /^\/public\/events\/[\w-]+\/registrations$/,
  /^\/public\/events\/[\w-]+\/races\/related$/,
  // Published results of a « Course », a finisher's certificate
  /^\/public\/events\/[\w-]+\/results$/,
  /^\/public\/events\/[\w-]+\/reviews$/,
  /^\/public\/events\/[\w-]+\/results\/[\w-]+\/certificate\.pdf$/,
  // The « Courses » section
  /^\/public\/races$/,
  // A ticket opened from the link of its SMS (ZAYA app)
  /^\/public\/tickets\/[0-9a-z]{44}$/,
  // A runner's registration opened from their personal link (race SMS and e-mails)
  /^\/public\/registrations\/[0-9a-z]{44}$/,
  /^\/public\/race-transfers\/[\w-]+$/,
  /^\/public\/race-waitlist\/[\w-]+$/,
  /^\/public\/events\/[\w-]+\/initiate-payment$/,
  /^\/public\/payments\/[\w-]+\/status$/,
  /^\/public\/payments\/[\w-]+\/tickets\/[\w-]+\/pdf$/,
  /^\/public\/payments\/callback$/,
  // A guest's confirmation page: <ticket id>.<signature>
  /^\/public\/invitations\/[\w-]+\.[\w-]+$/,
  // Shared invitation link: <random token>
  /^\/public\/invitations\/open\/[\w-]+$/,
  // Unsubscribe link of campaign e-mails: <payload>.<signature>
  /^\/public\/unsubscribe\/[\w-]+\.[\w-]+(\/resubscribe)?$/,
];

async function proxy(req: NextRequest) {
  const url = new URL(req.url);

  // Strip /api prefix: /api/public/events → /public/events
  const backendPath = url.pathname.replace(/^\/api/, '');

  if (!ALLOWED.some(r => r.test(backendPath))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const backendUrl = `${BACKEND}${backendPath}${url.search}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // Pass the visitor's address and browser through (set by nginx, not by the client):
  // audience statistics geolocate and filter bots with them
  const realIp = req.headers.get('x-real-ip');
  if (realIp) headers['X-Real-IP'] = realIp;
  const userAgent = req.headers.get('user-agent');
  if (userAgent) headers['User-Agent'] = userAgent;
  const init: RequestInit = { method: req.method, headers };

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { init.body = await req.text(); } catch { /* empty body */ }
  }

  try {
    const res = await fetch(backendUrl, init);
    // A Response with a 204/304 status must not have a body
    if (res.status === 204 || res.status === 304) return new NextResponse(null, { status: res.status });
    const contentType = res.headers.get('Content-Type') ?? 'application/json';
    const body = await res.arrayBuffer();
    const resHeaders: Record<string, string> = { 'Content-Type': contentType };
    const disposition = res.headers.get('Content-Disposition');
    if (disposition) resHeaders['Content-Disposition'] = disposition;
    return new NextResponse(body, { status: res.status, headers: resHeaders });
  } catch {
    return NextResponse.json({ success: false, message: 'Backend unreachable' }, { status: 503 });
  }
}

export const GET  = proxy;
export const POST = proxy;
