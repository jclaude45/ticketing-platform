import { apiClient } from '@/lib/api';

/** « Course » events: races, price tiers, rules and runners (organizer side) */

export type Surface = 'ROAD' | 'TRAIL' | 'MIXED';
export type RunnerStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'TRANSFERRED' | 'DEFERRED' | 'CANCELLED';
export type CertificateStatus = 'TO_PROVIDE' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type RaceFieldType = 'CHOICE' | 'TEXT' | 'YESNO' | 'DATE' | 'FILE';

export interface PriceTier { id?: string; label: string; amount: number; startsAt: string; endsAt: string; active?: boolean }

/** A course read from a GPX: simplified points [lat, lon, elevation] and their distance along the way */
export interface Track {
  points: [number, number, number | null][]; km: number[]; lengthKm: number;
  climb: number | null; descent: number | null; minEle: number | null; maxEle: number | null;
}

export interface Race {
  id: string; name: string; distanceKm: number; surface: Surface; startAt: string; capacity: number;
  minAge: number | null; position: number; bibStart: number; bibEnd: number; taken: number; priceTiers: PriceTier[];
  track?: Track | null; gpxUrl?: string | null;
}

export interface RaceField {
  id: string; type: RaceFieldType; label: string; help?: string | null; required: boolean;
  options?: { id: string; label: string; limit?: number | null }[];
  /** Races the question is asked on; empty = all */
  templateIds?: string[];
}

export interface RaceSettings {
  certificateRequired: boolean; certificateDeadline: string | null;
  transferDeadline: string | null; transferFee: number | null;
  deferralDeadline: string | null; deferralFee: number | null;
  refundPolicy: string | null; refundDeadline: string | null;
  rules: string | null; tshirtSizes: string[]; customFields: RaceField[]; maxFreePerOrder: number;
  included: string[]; labels: string[]; faq: { q: string; a: string }[]; gallery: string[]; videoUrl: string | null;
  pickupPlace: string | null; pickupHours: string | null; pickupMapUrl: string | null;
}

/** What a registration may include, as the race page names them */
export const INCLUDED_LABELS: Record<string, string> = {
  MEDAL: 'Médaille', TIMING_CHIP: 'Puce de chronométrage', TSHIRT: 'T-shirt', REFRESHMENTS: 'Ravitaillements',
  BAG_DROP: 'Consigne', MEDICAL: 'Assistance médicale',
};

export interface RaceSetup { currency: string; settings: RaceSettings; races: Race[] }

export interface RaceDashboard {
  currency: string;
  races: {
    id: string; name: string; capacity: number; confirmed: number; pendingPayment: number; deferred: number;
    available: number; heldForWaitlist: number; waitlist: number; pickedUp: number;
  }[];
  certificates: Partial<Record<CertificateStatus, number>>;
  takings: { gross: number; net: number; refundedRunners: number };
}

export interface RunnerRow {
  id: string; bibNumber: number | null; firstName: string; lastName: string; sex: string; birthDate: string;
  nationality: string; club: string | null; phone: string; email: string; tshirtSize: string | null;
  race: { id: string; name: string }; status: RunnerStatus; certificateStatus: CertificateStatus;
  checkedInAt: string | null; orderRef: string;
  /** When they last got their confirmation each way (null: not yet) */
  confirmSmsAt: string | null; confirmEmailAt: string | null; confirmWhatsappAt: string | null;
  /** Their number accepted WhatsApp: only then can it reach them */
  whatsappAccepted: boolean;
}

export type RunnerChannel = 'sms' | 'email' | 'whatsapp';

/** The ways a runner gets their confirmation, with the date field of each */
export const RUNNER_CHANNELS: { key: RunnerChannel; label: string; field: 'confirmSmsAt' | 'confirmEmailAt' | 'confirmWhatsappAt' }[] = [
  { key: 'sms', label: 'SMS', field: 'confirmSmsAt' },
  { key: 'email', label: 'E-mail', field: 'confirmEmailAt' },
  { key: 'whatsapp', label: 'WhatsApp', field: 'confirmWhatsappAt' },
];

export interface RunnerDetail extends Omit<RunnerRow, 'race'> {
  eventId: string; raceId: string; paymentId: string | null; price: number; tierLabel: string;
  emergencyName: string; emergencyPhone: string; confirmedAt: string | null; createdAt: string;
  certificateNote: string | null; certificateUploadedAt: string | null; hasCertificate: boolean;
  transferredFromId: string | null;
  race: { id: string; name: string; bibStart: number; bibEnd: number };
  history: { id: string; action: string; data: any; actorType: string; createdAt: string }[];
  transfers: { id: string; status: string; toEmail: string | null; toPhone: string | null; fee: number; createdAt: string; completedAt: string | null; newParticipantId: string | null }[];
  deferral: { reason: string; status: string; fee: number; createdAt: string; completedAt: string | null } | null;
  refund: { amount: number; currency: string; status: string; requestedAt: string; paidAt: string | null } | null;
  payment: { reference: string; status: string; paymentMethod: string; holderName: string; holderPhone: string | null } | null;
  answers: { id: string; label: string; type: RaceFieldType; value: string | boolean }[];
}

export interface RunnerFilters {
  raceId?: string; status?: RunnerStatus; certificate?: CertificateStatus; pickedUp?: 'yes' | 'no'; q?: string; page?: number;
  /** Confirmed runners who did not get their confirmation this way yet */
  missing?: RunnerChannel;
}

const unwrap = <T>(res: { data: any }): T => (res.data?.data ?? res.data) as T;

/** Files: without the client's default JSON type, the browser sets multipart with its boundary */
const MULTIPART = { headers: { 'Content-Type': undefined as unknown as string }, timeout: 120000 };

export const racesApi = {
  setup: async (eventId: string) => unwrap<RaceSetup>(await apiClient.get(`/events/${eventId}/race`)),
  saveSettings: async (eventId: string, s: Partial<RaceSettings>) => unwrap<RaceSettings>(await apiClient.put(`/events/${eventId}/race/settings`, s)),
  createRace: async (eventId: string, r: Omit<Race, 'id' | 'taken' | 'position'> & { position?: number }) =>
    unwrap<Race>(await apiClient.post(`/events/${eventId}/race/races`, r)),
  updateRace: async (eventId: string, raceId: string, r: Partial<Race>) => unwrap<Race>(await apiClient.patch(`/events/${eventId}/race/races/${raceId}`, r)),
  replaceTiers: async (eventId: string, raceId: string, priceTiers: PriceTier[]) =>
    unwrap<Race>(await apiClient.put(`/events/${eventId}/race/races/${raceId}/price-tiers`, { priceTiers })),
  deleteRace: async (eventId: string, raceId: string) => unwrap(await apiClient.delete(`/events/${eventId}/race/races/${raceId}`)),
  saveTrack: async (eventId: string, raceId: string, gpx: File) => {
    const form = new FormData();
    form.append('gpx', gpx);
    return unwrap<Race>(await apiClient.post(`/events/${eventId}/race/races/${raceId}/track`, form, MULTIPART));
  },
  deleteTrack: async (eventId: string, raceId: string) => unwrap<Race>(await apiClient.delete(`/events/${eventId}/race/races/${raceId}/track`)),
  addPhoto: async (eventId: string, photo: File) => {
    const form = new FormData();
    form.append('photo', photo);
    return unwrap<{ gallery: string[] }>(await apiClient.post(`/events/${eventId}/race/gallery`, form, MULTIPART));
  },
  removePhoto: async (eventId: string, url: string) =>
    unwrap<{ gallery: string[] }>(await apiClient.delete(`/events/${eventId}/race/gallery`, { params: { url } })),

  dashboard: async (eventId: string) => unwrap<RaceDashboard>(await apiClient.get(`/events/${eventId}/race/dashboard`)),
  runners: async (eventId: string, f: RunnerFilters) =>
    unwrap<{ data: RunnerRow[]; meta: { total: number; page: number; totalPages: number } }>(
      await apiClient.get(`/events/${eventId}/race/runners`, { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')) }),
    ),
  /** The confirmation to one runner again, one way */
  notifyRunner: async (eventId: string, id: string, channel: RunnerChannel, consent?: boolean) =>
    unwrap<{ sent: boolean; message?: string }>(await apiClient.post(`/events/${eventId}/race/runners/${id}/notify`, { channel, ...(consent && { consent }) })),
  /** The confirmation to the runners who did not get it, one way or each way they miss */
  notifyMissing: async (eventId: string, channel: RunnerChannel | 'all', raceId?: string) =>
    unwrap<{ queued: Partial<Record<RunnerChannel, number>> }>(await apiClient.post(`/events/${eventId}/race/runners/notify-missing`, { channel, ...(raceId && { raceId }) })),
  smsRunner: async (eventId: string, id: string, message: string) =>
    unwrap<{ sent: boolean }>(await apiClient.post(`/events/${eventId}/race/runners/${id}/sms`, { message })),
  runner: async (eventId: string, id: string) => unwrap<RunnerDetail>(await apiClient.get(`/events/${eventId}/race/runners/${id}`)),
  updateRunner: async (eventId: string, id: string, body: { bibNumber?: number; status?: 'CANCELLED' }) =>
    unwrap<RunnerDetail>(await apiClient.patch(`/events/${eventId}/race/runners/${id}`, body)),
  reviewCertificate: async (eventId: string, id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) =>
    unwrap(await apiClient.patch(`/events/${eventId}/race/runners/${id}/certificate`, { decision, reason })),
  refundRunner: async (eventId: string, paymentId: string, id: string, reason?: string) =>
    unwrap<{ amount: number; currency: string }>(await apiClient.post(`/events/${eventId}/orders/${paymentId}/runners/${id}/refund`, { reason })),
  /** A private file as a blob (the route checks the organizer's access) */
  file: async (eventId: string, id: string, kind: string) =>
    (await apiClient.get(`/events/${eventId}/race/runners/${id}/files/${kind}`, { responseType: 'blob' })).data as Blob,
  timingCsv: async (eventId: string) =>
    (await apiClient.get(`/events/${eventId}/race/runners/export/timing.csv`, { responseType: 'blob' })).data as Blob,

  results: async (eventId: string, f: { raceId?: string; q?: string }) =>
    unwrap<ResultsPage>(await apiClient.get(`/events/${eventId}/race/results`, { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) })),
  importResults: async (eventId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return unwrap<ImportReport>(await apiClient.post(`/events/${eventId}/race/results/import`, form, MULTIPART));
  },
  resultsSettings: async (eventId: string, s: { ageCategories?: AgeCategory[]; rankByNetTime?: boolean; published?: boolean }) =>
    unwrap<ResultsPage>(await apiClient.put(`/events/${eventId}/race/results/settings`, s)),
  reviews: async (eventId: string, status?: string) =>
    unwrap<{ counts: Record<'PENDING' | 'APPROVED' | 'REJECTED', number>; reviews: OrganizerReview[] }>(
      await apiClient.get(`/events/${eventId}/race/reviews`, { params: status ? { status } : {} })),
  moderateReview: async (eventId: string, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) =>
    unwrap(await apiClient.patch(`/events/${eventId}/race/reviews/${id}`, { decision, note })),
  clearResults: async (eventId: string, raceId?: string) =>
    unwrap<{ deleted: number }>(await apiClient.delete(`/events/${eventId}/race/results`, { params: raceId ? { raceId } : {} })),
};

// ─── Results ──────────────────────────────────────────────────────────────

export type ResultStatus = 'FINISHED' | 'DNF' | 'DNS' | 'DSQ';
export const RESULT_STATUS: Record<ResultStatus, string> = { FINISHED: 'Arrivé', DNF: 'Abandon', DNS: 'Non partant', DSQ: 'Disqualifié' };
export interface AgeCategory { label: string; min: number }
export interface ResultRow {
  id: string; raceId: string; race: string; bib: number | null; firstName: string; lastName: string; sex: string; club: string | null;
  status: ResultStatus; officialTime: string; netTime: string;
  overallRank: number | null; sexRank: number | null; category: string | null; categoryRank: number | null;
}
export interface ResultsPage {
  settings: { ageCategories: AgeCategory[]; rankByNetTime: boolean; publishedAt: string | null };
  races: { id: string; name: string; finished: number; dnf: number; dns: number; dsq: number }[];
  results: ResultRow[];
}
export interface OrganizerReview {
  id: string; rating: number; comment: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; note: string | null; updatedAt: string;
  runner: string; bib: number | null; race: string;
}
export interface ImportReport { imported: number; rejected: number; errors: { line: number; bib: string; message: string }[] }

export const SURFACE_LABELS: Record<Surface, string> = { ROAD: 'Route', TRAIL: 'Trail', MIXED: 'Mixte' };

export const RUNNER_STATUS: Record<RunnerStatus, { label: string; cls: string }> = {
  CONFIRMED: { label: 'Confirmé', cls: 'bg-black text-white dark:bg-white dark:text-black' },
  PENDING_PAYMENT: { label: 'Paiement en cours', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
  TRANSFERRED: { label: 'Transféré', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
  DEFERRED: { label: 'Reporté', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
  CANCELLED: { label: 'Annulé', cls: 'bg-gray-100 text-gray-500 line-through dark:bg-gray-800' },
};

export const CERTIFICATE_STATUS: Record<CertificateStatus, { label: string; cls: string }> = {
  TO_PROVIDE: { label: 'À fournir', cls: 'border border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300' },
  PENDING: { label: 'À vérifier', cls: 'bg-[#FFDD00] text-black' },
  APPROVED: { label: 'Validé', cls: 'bg-black text-white dark:bg-white dark:text-black' },
  REJECTED: { label: 'Refusé', cls: 'border border-red-300 text-red-600 dark:border-red-800 dark:text-red-400' },
};

/** Saves a blob under a name (CSV export, a runner's file) */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** The API's message of a failed call */
export const apiError = (err: any, fallback: string) => {
  const m = err?.response?.data?.message;
  return Array.isArray(m) ? m[0] : m ?? fallback;
};
