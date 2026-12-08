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
}

export type PayChoice = { paymentMethod?: 'mobile_money' | 'card'; payerPhone?: string };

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
}

export interface PublicRaces {
  currency: string;
  races: PublicRace[];
  conditions: {
    certificate: { required: boolean; deadline: string | null };
    transfer: { allowed: boolean; deadline: string | null; fee: number | null };
    deferral: { allowed: boolean; deadline: string | null; fee: number | null };
    refund: { policy: string | null; deadline: string | null };
  };
  rules: string | null; tshirtSizes: string[]; customFields: FormQuestion[]; maxFreePerOrder: number;
}

export interface TransferInfo {
  event: { id: string; name: string; venue: string; city: string };
  race: { id: string; name: string; startAt: string; minAge: number | null };
  from: string; bibNumber: number | null; fee: number; currency: string; expiresAt: string;
  tshirtSizes: string[]; customFields: FormQuestion[]; rules: string | null;
}

export const publicRaceApi = {
  races: async (eventId: string) => unwrap<PublicRaces>(await client.get(`/public/events/${eventId}/races`)),
  event: async (eventId: string) => unwrap<{ id: string; name: string; venue: string; city: string; timeZone?: string; bannerUrl?: string | null; startDate: string; type?: string }>(
    await client.get(`/public/events/${eventId}`)),
  transfer: async (token: string) => unwrap<TransferInfo>(await client.get(`/public/race-transfers/${token}`)),
  waitlist: async (token: string) => unwrap<{ eventId: string; race: { id: string; name: string }; expiresAt: string }>(await client.get(`/public/race-waitlist/${token}`)),
  paymentStatus: async (reference: string) => unwrap<{ status: string }>(await client.get(`/public/payments/${reference}/status`)),
};

export const SURFACES: Record<PublicRace['surface'], string> = { ROAD: 'Route', TRAIL: 'Trail', MIXED: 'Mixte' };

/** "dim. 13 juin, 06:00" in the event's zone */
export const raceTime = (iso: string, tz = 'Africa/Kinshasa', withYear = false) =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'long', ...(withYear && { year: 'numeric' }), hour: '2-digit', minute: '2-digit' });
