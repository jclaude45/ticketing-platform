import { NextRequest, NextResponse } from 'next/server';

const BACKEND = (process.env.INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1')
  .replace(/\/$/, '');

/**
 * Same-origin proxy of a runner's ZAYA account (signed in by SMS code) on zaya.live: like the
 * public one, a strict whitelist; it also passes the session (Authorization) and the body as
 * sent, so certificates and proofs (multipart) reach the API untouched.
 */
const ALLOWED: RegExp[] = [
  /^\/customer\/auth\/(code|verify|refresh|logout)$/,
  /^\/customer\/me$/,
  /^\/customer\/events\/[\w-]+\/registrations$/,
  /^\/customer\/registrations$/,
  /^\/customer\/registrations\/[\w-]+\/(certificate|transfer|deferral|review)$/,
  /^\/customer\/registrations\/[\w-]+\/files\/[\w-]+$/,
  /^\/customer\/race-transfers\/[\w-]+\/accept$/,
  /^\/customer\/races\/[\w-]+\/waitlist$/,
];

const MAX_BODY = 6 * 1024 * 1024;

async function proxy(req: NextRequest) {
  const url = new URL(req.url);
  const backendPath = url.pathname.replace(/^\/api/, '');
  if (!ALLOWED.some(r => r.test(backendPath))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const headers: Record<string, string> = {};
  for (const name of ['authorization', 'content-type', 'x-real-ip', 'user-agent']) {
    const v = req.headers.get(name);
    if (v) headers[name] = v;
  }
  const init: RequestInit = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY) return NextResponse.json({ message: 'Fichier trop lourd : 5 Mo au plus' }, { status: 413 });
    if (body.byteLength) init.body = body;
  }

  try {
    const res = await fetch(`${BACKEND}${backendPath}${url.search}`, init);
    if (res.status === 204 || res.status === 304) return new NextResponse(null, { status: res.status });
    return new NextResponse(await res.arrayBuffer(), {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ success: false, message: 'Backend unreachable' }, { status: 503 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
