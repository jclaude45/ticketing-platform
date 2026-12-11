import axios, { type AxiosRequestConfig } from 'axios';

/**
 * A runner's ZAYA account on zaya.live: the same account as the ZAYA app (phone number and a
 * 6-digit SMS code). Its tokens stay in this browser; every call goes through the same-origin
 * proxy /api/customer, which only lets the races' routes through.
 */

const KEY = 'zaya_compte';

interface Tokens { accessToken: string; refreshToken: string }

function read(): Tokens | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
}
function write(t: Tokens | null) {
  try { (t ? localStorage.setItem(KEY, JSON.stringify(t)) : localStorage.removeItem(KEY)); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event('zaya-compte'));
}

export const isSignedIn = () => typeof window !== 'undefined' && !!read();

const client = axios.create({ baseURL: '/api' });
const unwrap = <T>(res: { data: any }): T => (res.data?.data ?? res.data) as T;

let refreshing: Promise<Tokens | null> | null = null;

/** A call with the session; an expired access token is renewed once (refresh tokens rotate) */
async function call<T>(config: AxiosRequestConfig): Promise<T> {
  const send = (t: Tokens | null) => client.request({ ...config, headers: { ...config.headers, ...(t && { Authorization: `Bearer ${t.accessToken}` }) } });
  try {
    return unwrap<T>(await send(read()));
  } catch (err: any) {
    const tokens = read();
    if (err?.response?.status !== 401 || !tokens) throw err;
    refreshing ??= client.post('/customer/auth/refresh', { refreshToken: tokens.refreshToken })
      .then((r) => { const t = unwrap<Tokens>(r); write(t); return t; })
      .catch(() => { write(null); return null; })
      .finally(() => { refreshing = null; });
    const renewed = await refreshing;
    if (!renewed) throw err;
    return unwrap<T>(await send(renewed));
  }
}

export interface RunnerInput {
  raceId: string; firstName: string; lastName: string; birthDate: string; sex: 'F' | 'M' | '';
  nationality: string; email: string; phone: string; emergencyName: string; emergencyPhone: string;
  tshirtSize?: string; club?: string; answers: Record<string, string | boolean>; rulesAccepted: boolean;
}

export interface PaymentStart {
  status: 'CONFIRMED' | 'PENDING' | 'DONE';
  reference?: string; orderRef?: string; paymentMethod?: 'mobile_money' | 'card'; redirectUrl?: string;
  holdMinutes?: number; amount?: number; currency?: string; message?: string;
  runners?: { id: string; firstName: string; lastName: string; bibNumber: number | null; race: { name: string } }[];
  participantId?: string; bibNumber?: number;
}

export interface MyRegistration {
  id: string; orderRef: string; status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'TRANSFERRED' | 'DEFERRED';
  firstName: string; lastName: string; bibNumber: number | null; tshirtSize: string | null; checkedInAt: string | null;
  race: { id: string; name: string; distanceKm: number; startAt: string };
  event: { id: string; name: string; venue: string; city: string; timeZone: string; bannerUrl: string | null; currency: string };
  certificate: { status: 'TO_PROVIDE' | 'PENDING' | 'APPROVED' | 'REJECTED'; note: string | null; deadline: string | null; canSend: boolean } | null;
  files: { id: string; label: string; required: boolean; sent: boolean }[];
  transfer: { allowed: boolean; deadline: string | null; fee: number; pending: { to: string; expiresAt: string; paying: boolean } | null };
  deferral: { allowed: boolean; deadline: string | null; fee: number; requested: { status: string; reason: string } | null };
  payment: { reference: string; status: string } | null;
  qr: string | null;
  registeredByMe: boolean;
  canReview: boolean;
  review: MyReview | null;
  result: {
    id: string; status: 'FINISHED' | 'DNF' | 'DNS' | 'DSQ'; sex: string; officialTime: string; netTime: string;
    overallRank: number | null; sexRank: number | null; category: string | null; categoryRank: number | null;
  } | null;
}

export type PayChoice = { paymentMethod?: 'mobile_money' | 'card'; payerPhone?: string; /** The bibs on WhatsApp too (opt-in) */ whatsapp?: boolean };

export const runnerApi = {
  /** Sends the SMS code; `phone` as typed (089…, +243…) */
  sendCode: async (phone: string) => unwrap<{ phone: string; resendIn: number }>(await client.post('/customer/auth/code', { phone })),
  verify: async (phone: string, code: string) => {
    const r = unwrap<Tokens & { isNew: boolean }>(await client.post('/customer/auth/verify', { phone, code }));
    write({ accessToken: r.accessToken, refreshToken: r.refreshToken });
    return r;
  },
  signOut: async () => {
    await call({ method: 'POST', url: '/customer/auth/logout' }).catch(() => {});
    write(null);
  },
  me: () => call<{ phone: string; firstName: string | null; lastName: string | null; email: string | null }>({ method: 'GET', url: '/customer/me' }),

  register: (eventId: string, body: { runners: RunnerInput[]; waitlistToken?: string } & PayChoice) =>
    call<PaymentStart>({ method: 'POST', url: `/customer/events/${eventId}/registrations`, data: body }),
  mine: () => call<MyRegistration[]>({ method: 'GET', url: '/customer/registrations' }),

  sendCertificate: (id: string, file: File) => upload(`/customer/registrations/${id}/certificate`, file, 'file'),
  sendAnswerFile: (id: string, fieldId: string, file: File) => upload(`/customer/registrations/${id}/files/${fieldId}`, file, 'file'),
  startTransfer: (id: string, to: { email?: string; phone?: string }) =>
    call<{ sentTo: string; delivered: boolean }>({ method: 'POST', url: `/customer/registrations/${id}/transfer`, data: to }),
  cancelTransfer: (id: string) => call({ method: 'DELETE', url: `/customer/registrations/${id}/transfer` }),
  saveReview: (id: string, review: { rating: number; comment: string }) =>
    call<MyReview>({ method: 'PUT', url: `/customer/registrations/${id}/review`, data: review }),
  deleteReview: (id: string) => call({ method: 'DELETE', url: `/customer/registrations/${id}/review` }),
  acceptTransfer: (token: string, runner: Omit<RunnerInput, 'raceId'>, pay: PayChoice) =>
    call<PaymentStart>({ method: 'POST', url: `/customer/race-transfers/${token}/accept`, data: { runner, ...pay } }),
  defer: (id: string, reason: string, proof: File, pay: PayChoice) => {
    const form = new FormData();
    form.append('reason', reason);
    if (pay.paymentMethod) form.append('paymentMethod', pay.paymentMethod);
    if (pay.payerPhone) form.append('payerPhone', pay.payerPhone);
    form.append('proof', proof);
    return call<PaymentStart>({ method: 'POST', url: `/customer/registrations/${id}/deferral`, data: form });
  },
  joinWaitlist: (raceId: string) => call<{ position: number }>({ method: 'POST', url: `/customer/races/${raceId}/waitlist` }),
};

function upload<T = unknown>(url: string, file: File, field: string) {
  const form = new FormData();
  form.append(field, file);
  return call<T>({ method: 'POST', url, data: form });
}

/** The API's message of a failed call */
export const runnerError = (err: any, fallback: string) => {
  const m = err?.response?.data?.message;
  return Array.isArray(m) ? m[0] : m ?? fallback;
};

// ─── Public reads (no account) ────────────────────────────────────────────────

export interface FormQuestion {
  id: string; type: 'CHOICE' | 'TEXT' | 'YESNO' | 'DATE' | 'FILE'; label: string; help?: string | null; required: boolean;
  options?: { id: string; label: string }[]; templateIds?: string[];
}

export interface PublicRace {
  id: string; name: string; distanceKm: number; surface: 'ROAD' | 'TRAIL' | 'MIXED'; startAt: string; capacity: number; minAge: number | null;
  placesLeft: number; full: boolean; open: boolean;
  price: { label: string; amount: number; free: boolean; until: string } | null;
  nextPrice: { label: string; amount: number; from: string } | null;
  track: RaceTrack | null;
  gpxUrl: string | null;
}

/** A course read from the organizer's GPX: points [lat, lon, elevation] and their distance along the way */
export interface RaceTrack {
  points: [number, number, number | null][]; km: number[]; lengthKm: number;
  climb: number | null; descent: number | null; minEle: number | null; maxEle: number | null;
}

export interface RelatedRace {
  id: string; name: string; startDate: string; timeZone: string; city: string; bannerUrl: string | null;
  distances: number[]; minPrice: number | null; freeRace: boolean; currency: string;
}

export interface PublicRaces {
  currency: string;
  races: PublicRace[];
  conditions: {
    certificate: { required: boolean; deadline: string | null };
    transfer: { allowed: boolean; deadline: string | null; fee: number | null };
    deferral: { allowed: boolean; deadline: string | null; fee: number | null };
    /** null: every race is free, nothing to refund */
    refund: { policy: string | null; deadline: string | null } | null;
  };
  rules: string | null; tshirtSizes: string[]; customFields: FormQuestion[]; maxFreePerOrder: number;
  included: string[]; labels: string[]; faq: { q: string; a: string }[]; gallery: string[]; videoUrl: string | null;
  pickup: { place: string | null; hours: string | null; mapUrl: string | null } | null;
  resultsPublished?: boolean;
}

export interface TransferInfo {
  event: { id: string; name: string; venue: string; city: string };
  race: { id: string; name: string; startAt: string; minAge: number | null };
  from: string; bibNumber: number | null; fee: number; currency: string; expiresAt: string;
  tshirtSizes: string[]; customFields: FormQuestion[]; rules: string | null;
}

export interface RaceListing {
  id: string; name: string; startDate: string; timeZone: string; city: string; venue: string; bannerUrl: string | null; currency: string;
  races: { name: string; distanceKm: number; surface: PublicRace['surface'] }[];
  minPrice: number | null; freeRace: boolean; open: boolean;
}

export interface RaceSearchResult {
  results: RaceListing[]; cities: string[]; months: string[]; distances: { value: string; label: string }[];
}

export const publicRaceApi = {
  search: async (f: { distance?: string; surface?: string; month?: string; city?: string; ids?: string[] }) =>
    unwrap<RaceSearchResult>(await client.get('/public/races', {
      params: { ...f, ids: f.ids ? f.ids.join(',') || 'none' : undefined },
    })),
  races: async (eventId: string) => unwrap<PublicRaces>(await client.get(`/public/events/${eventId}/races`)),
  /** Without an account: no SMS code; the bibs show up after signing in with the first runner's number */
  register: async (eventId: string, body: { runners: RunnerInput[]; captcha?: string } & PayChoice) =>
    unwrap<PaymentStart>(await client.post(`/public/events/${eventId}/registrations`, body)),
  related: async (eventId: string) =>
    unwrap<{ sameOrganizer: RelatedRace[]; similar: RelatedRace[] }>(await client.get(`/public/events/${eventId}/races/related`)),
  event: async (eventId: string) => unwrap<{ id: string; name: string; venue: string; city: string; timeZone?: string; bannerUrl?: string | null; startDate: string; type?: string }>(
    await client.get(`/public/events/${eventId}`)),
  transfer: async (token: string) => unwrap<TransferInfo>(await client.get(`/public/race-transfers/${token}`)),
  waitlist: async (token: string) => unwrap<{ eventId: string; race: { id: string; name: string }; expiresAt: string }>(await client.get(`/public/race-waitlist/${token}`)),
  paymentStatus: async (reference: string) => unwrap<{ status: string }>(await client.get(`/public/payments/${reference}/status`)),
  reviews: async (eventId: string) => unwrap<PublicReviews>(await client.get(`/public/events/${eventId}/reviews`)),
  results: async (eventId: string, f: { raceId?: string; q?: string; page?: number }) =>
    unwrap<PublicResults>(await client.get(`/public/events/${eventId}/results`, { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) })),
};

export type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface MyReview { rating: number; comment: string; status: ReviewStatus; note: string | null }
export interface PublicReviews {
  count: number; average: number | null;
  reviews: { id: string; rating: number; comment: string; race: string; author: string; date: string | null }[];
}

/** The finisher's certificate (PDF), through the site's public proxy */
export const certificateUrl = (eventId: string, resultId: string) => `/api/public/events/${eventId}/results/${resultId}/certificate.pdf`;

export interface PublicResultRow {
  id: string; bib: number | null; firstName: string; lastName: string; sex: string; club: string | null;
  status: 'FINISHED' | 'DNF' | 'DNS' | 'DSQ'; officialTime: string; netTime: string;
  overallRank: number | null; sexRank: number | null; category: string | null; categoryRank: number | null;
}
export interface PublicResults {
  event: { id: string; name: string; startDate: string; city: string; timeZone: string };
  rankByNetTime: boolean;
  races: { id: string; name: string; distanceKm: number; finished: number; total: number }[];
  raceId: string | null;
  results: PublicResultRow[];
  meta: { total: number; page: number; totalPages: number };
}

export const SURFACES: Record<PublicRace['surface'], string> = { ROAD: 'Route', TRAIL: 'Trail', MIXED: 'Mixte' };

export const INCLUDED_NAMES: Record<string, string> = {
  MEDAL: 'Médaille', TIMING_CHIP: 'Puce de chronométrage', TSHIRT: 'T-shirt', REFRESHMENTS: 'Ravitaillements',
  BAG_DROP: 'Consigne', MEDICAL: 'Assistance médicale',
};

/** The embeddable address of a YouTube, Vimeo or Facebook video link, or null */
export function videoEmbed(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
    if (host === 'youtube.com') {
      const id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1];
      return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (host === 'vimeo.com') {
      const id = u.pathname.match(/^\/(\d+)/)?.[1];
      return id ? `https://player.vimeo.com/video/${id}` : null;
    }
    if (host === 'facebook.com' || host === 'fb.watch') return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false`;
  } catch { /* not a link */ }
  return null;
}

/** "dim. 13 juin, 06:00" in the event's zone */
export const raceTime = (iso: string, tz = 'Africa/Kinshasa', withYear = false) =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'long', ...(withYear && { year: 'numeric' }), hour: '2-digit', minute: '2-digit' });
