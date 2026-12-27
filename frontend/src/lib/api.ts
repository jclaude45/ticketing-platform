import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { getAccessToken, setTokens, clearTokens, tokenSubject, getTabAccountId, getTabWorkspace, switchWorkspace } from './auth';
import { useAuthStore } from '@/store/auth.store';
import { takeProof } from './proof-of-work';
import { takeCaptcha } from './captcha';
import type {
  ApiResponse,
  PaginatedResponse,
  AuthTokens,
  User,
  LoginCredentials,
  RegisterData,
  Event,
  CreateEventData,
  Ticket,
  TicketTemplate,
  GenerateTicketsData,
  Controller,
  CreateControllerData,
  EventAnalytics,
  GlobalAnalytics,
  AuditLog,
  FilterState,
  UserSettings,
  SubscriptionPlan,
  OrganizerSubscription,
  OrganizerLimits,
  SessionAccount,
  Workspace,
} from '@/types';

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
const MEDIA_BASE = BASE_URL.replace(/\/api\/v1\/?$/, '');

/** Remplace localhost:PORT par le vrai host du backend (utile en mobile/réseau) */
export function resolveMediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return url.replace(/^https?:\/\/localhost:\d+/, MEDIA_BASE);
}

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value: string) => void;
  reject: (reason: unknown) => void;
}> = [];

function processQueue(error: unknown, token: string | null) {
  failedQueue.forEach(prom => {
    if (error) prom.reject(error);
    else prom.resolve(token!);
  });
  failedQueue = [];
}

export const apiClient: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
  // C2: send the httpOnly refresh_token cookie automatically on every request
  withCredentials: true,
});

apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // Collaborator working in an organizer's account (ignored by personal routes)
    const workspace = getTabWorkspace();
    if (workspace) config.headers['X-Workspace'] = workspace;
    return config;
  },
  error => Promise.reject(error)
);

apiClient.interceptors.response.use(
  response => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };

    // Never retry these endpoints — they handle their own auth logic
    const skipRetryUrls = ['/auth/refresh', '/auth/login', '/auth/controller-login', '/auth/register', '/auth/forgot-password', '/auth/reset-password'];
    const shouldSkipRetry = skipRetryUrls.some(u => originalRequest.url?.includes(u));

    // Access to the workspace was withdrawn: go back to the person's own account
    const message = (error.response?.data as any)?.message;
    if (error.response?.status === 403 && message === 'Accès à cet espace de travail refusé' && getTabWorkspace()) {
      switchWorkspace(null);
      return new Promise(() => {}); // page is reloading
    }

    if (error.response?.status === 401 && !originalRequest._retry && !shouldSkipRetry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(token => {
          originalRequest.headers.Authorization = `Bearer ${token}`;
          return apiClient(originalRequest);
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // C2: no body needed — the httpOnly cookie is sent automatically (withCredentials)
        const { data } = await axios.post<ApiResponse<{ accessToken: string }>>(
          `${BASE_URL}/auth/refresh`,
          { accountId: getTabAccountId() },
          { withCredentials: true },
        );
        const newAccessToken = data.data.accessToken;
        // Safety net: never keep showing one account while acting as another
        const currentUserId = useAuthStore.getState().user?.id;
        if (currentUserId && tokenSubject(newAccessToken) !== currentUserId) {
          window.location.reload();
          return new Promise(() => {}); // page is reloading
        }
        setTokens({ accessToken: newAccessToken });
        processQueue(null, newAccessToken);
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        clearTokens();
        // Don't redirect if already on an auth page
        if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth')) {
          window.location.href = window.location.pathname.startsWith('/controle')
            ? '/auth/controller-login'
            : '/auth/login';
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

// --- Auth API ---
export const authApi = {
  login: (credentials: LoginCredentials) =>
    apiClient.post<ApiResponse<{ user: User; tokens: AuthTokens }>>(
      '/auth/login',
      credentials
    ),

  register: async (data: RegisterData) =>
    apiClient.post<ApiResponse<{ user: User; tokens: AuthTokens }>>(
      '/auth/register',
      { ...data, pow: await takeProof(), captcha: takeCaptcha() }
    ),

  logout: () => apiClient.post('/auth/logout'),

  /** Organizer accounts the signed-in person collaborates on */
  workspaces: () => apiClient.get<ApiResponse<Workspace[]>>('/workspaces'),

  /** Accounts signed in on this browser (multi-account switcher) */
  sessionAccounts: () =>
    apiClient.post<ApiResponse<SessionAccount[]>>('/auth/refresh/accounts', {}, { withCredentials: true }),

  refreshToken: (refreshToken: string) =>
    apiClient.post<ApiResponse<AuthTokens>>('/auth/refresh', { refreshToken }),

  forgotPassword: async (email: string) =>
    apiClient.post('/auth/forgot-password', { email, pow: await takeProof(), captcha: takeCaptcha() }),

  resetPassword: (token: string, password: string) =>
    apiClient.post('/auth/reset-password', { token, newPassword: password }),

  verifyEmail: (token: string) =>
    apiClient.get(`/auth/verify-email?token=${encodeURIComponent(token)}`),
  resendVerification: async (email: string) =>
    apiClient.post('/auth/resend-verification', { email, pow: await takeProof(), captcha: takeCaptcha() }),

  setupTwoFactor: () =>
    apiClient.post<ApiResponse<{ qrCode: string; secret: string }>>(
      '/auth/2fa/setup'
    ),

  verifyTwoFactor: (code: string) =>
    apiClient.post<ApiResponse<{ backupCodes: string[] }>>(
      '/auth/2fa/verify',
      { totpCode: code }
    ),

  disableTwoFactor: (code: string) =>
    apiClient.post('/auth/2fa/disable', { totpCode: code }),

  getProfile: () => apiClient.get<ApiResponse<User>>('/auth/me'),

  updateProfile: (data: Partial<User>) =>
    apiClient.patch<ApiResponse<User>>('/users/me', data),

  uploadAvatar: (formData: FormData) =>
    apiClient.post<ApiResponse<User>>('/users/me/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000, // slow mobile connections
    }),

  updateSettings: (settings: UserSettings) =>
    apiClient.patch<ApiResponse<UserSettings>>('/auth/settings', settings),
};

// --- Events API ---
export const eventsApi = {
  list: (filters?: FilterState & { page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Event>>('/events', { params: filters }),

  get: (id: string) => apiClient.get<ApiResponse<Event>>(`/events/${id}`),

  create: (data: CreateEventData) =>
    apiClient.post<ApiResponse<Event>>('/events', data),

  update: (id: string, data: Partial<CreateEventData>) =>
    apiClient.patch<ApiResponse<Event>>(`/events/${id}`, data),

  delete: (id: string) => apiClient.delete(`/events/${id}`),

  publish: (id: string) =>
    apiClient.post<ApiResponse<Event>>(`/events/${id}/publish`),

  cancel: (id: string) =>
    apiClient.post<ApiResponse<Event>>(`/events/${id}/cancel`),
};

// --- Event drafts: the creation form saved before the event exists ---
export interface EventDraftSummary {
  id: string;
  name: string | null;
  startDate: string | null;
  venue: string | null;
  city: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EventDraftData {
  values: Record<string, any>;
  tariffs: { name: string; price: number; quantity: number; color: string; validDays: string[] }[];
  /** A « Course »: its races as typed */
  races?: { name: string; distanceKm: string; startAt: string; capacity: string; price: string }[];
}

const unwrap = <T,>(res: { data: any }): T => (res.data?.data ?? res.data) as T;

export const eventDraftsApi = {
  list: async () => unwrap<EventDraftSummary[]>(await apiClient.get('/event-drafts')),
  get: async (id: string) =>
    unwrap<{ id: string; data: EventDraftData; updatedAt: string }>(await apiClient.get(`/event-drafts/${id}`)),
  create: async (data: EventDraftData) =>
    unwrap<{ id: string; updatedAt: string }>(await apiClient.post('/event-drafts', { data })),
  update: async (id: string, data: EventDraftData) =>
    unwrap<{ id: string; updatedAt: string }>(await apiClient.put(`/event-drafts/${id}`, { data })),
  remove: (id: string) => apiClient.delete(`/event-drafts/${id}`),
};

// --- Ticket template payload (design + tarif metadata) ---
export interface TemplateMeta {
  name: string;
  description?: string;
  price: number;
  currency: string;
  quantity: number;
  color?: string;
  /** Days the tariff is valid ('YYYY-MM-DD'); empty = the whole event; several = a pass */
  validDays?: string[];
}
export interface TemplatePayload {
  meta: TemplateMeta;
  customFields: {
    canvas: string;
    width: number;
    height: number;
    preview?: string;
    qrBounds?: { left: number; top: number; width: number; height: number };
    serialBounds?: { left: number; top: number; width: number; height: number };
    nameBounds?: { left: number; top: number; width: number; height: number; fontSize: number; fontFamily: string; fontWeight: string; fill: string; textAlign: string };
    presetWidth?: number;
    presetHeight?: number;
  };
}

// --- Tickets API ---
export const ticketsApi = {
  list: (
    eventId: string,
    filters?: FilterState & { page?: number; limit?: number }
  ) =>
    apiClient.get<PaginatedResponse<Ticket>>(`/events/${eventId}/tickets`, {
      params: filters,
    }),

  get: (id: string) => apiClient.get<ApiResponse<Ticket>>(`/tickets/${id}`),

  generate: (data: GenerateTicketsData) =>
    apiClient.post<ApiResponse<{ tickets: Ticket[]; count: number }>>(
      '/tickets/generate',
      data
    ),

  cancel: (id: string) =>
    apiClient.post<ApiResponse<Ticket>>(`/tickets/${id}/cancel`),

  exportPdf: (eventId: string) =>
    apiClient.get(`/events/${eventId}/tickets/export/pdf`, {
      responseType: 'blob',
    }),

  exportCsv: (eventId: string) =>
    apiClient.get(`/events/${eventId}/tickets/export/csv`, {
      responseType: 'blob',
    }),

  getTemplates: (eventId: string) =>
    apiClient.get<ApiResponse<TicketTemplate[]>>(
      `/events/${eventId}/templates`
    ),

  getTemplate: (eventId: string, templateId: string) =>
    apiClient.get<ApiResponse<TicketTemplate>>(
      `/events/${eventId}/templates/${templateId}`
    ),

  createTemplate: (eventId: string, payload: TemplatePayload) => {
    const body: Record<string, any> = {
      name: payload.meta.name,
      description: payload.meta.description,
      price: payload.meta.price,
      currency: payload.meta.currency,
      quantity: payload.meta.quantity,
      color: payload.meta.color,
    };
    if (payload.meta.validDays) body.validDays = payload.meta.validDays;
    if (payload.customFields) body.customFields = payload.customFields;
    return apiClient.post<ApiResponse<TicketTemplate>>(`/events/${eventId}/templates`, body);
  },

  updateTemplate: (eventId: string, templateId: string, payload: TemplatePayload) => {
    const body: Record<string, any> = {
      name: payload.meta.name,
      description: payload.meta.description,
      price: payload.meta.price,
      currency: payload.meta.currency,
      quantity: payload.meta.quantity,
      color: payload.meta.color,
    };
    if (payload.meta.validDays) body.validDays = payload.meta.validDays;
    if (payload.customFields) body.customFields = payload.customFields;
    return apiClient.patch<ApiResponse<TicketTemplate>>(`/events/${eventId}/templates/${templateId}`, body);
  },

  deleteTemplate: (eventId: string, templateId: string) =>
    apiClient.delete<ApiResponse<{ message: string }>>(
      `/events/${eventId}/templates/${templateId}`
    ),
};

// --- Controllers API ---
export const controllersApi = {
  list: (filters?: FilterState & { page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Controller>>('/controllers', {
      params: filters,
    }),

  get: (id: string) =>
    apiClient.get<ApiResponse<Controller>>(`/controllers/${id}`),

  create: (data: CreateControllerData) =>
    apiClient.post<ApiResponse<Controller>>('/controllers', data),

  update: (id: string, data: Partial<CreateControllerData>) =>
    apiClient.patch<ApiResponse<Controller>>(`/controllers/${id}`, data),

  delete: (id: string) => apiClient.delete(`/controllers/${id}`),

  assignEvent: (controllerId: string, eventId: string) =>
    apiClient.post<ApiResponse<Controller>>(
      `/controllers/${controllerId}/assign`,
      { eventId }
    ),
};

// --- Analytics API ---
export const analyticsApi = {
  getEventAnalytics: (eventId: string) =>
    apiClient.get<ApiResponse<EventAnalytics>>(
      `/analytics/events/${eventId}`
    ),

  getGlobalAnalytics: () =>
    apiClient.get<ApiResponse<GlobalAnalytics>>('/analytics/global'),

  getScanHistory: (
    eventId: string,
    filters?: { from?: string; to?: string }
  ) =>
    apiClient.get(`/analytics/events/${eventId}/scans`, { params: filters }),
};

// --- Audit API ---
export const auditApi = {
  list: (filters?: FilterState & { page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<AuditLog>>('/audit', { params: filters }),
};

// --- Team API ---
export const teamApi = {
  list:   (eventId: string) => apiClient.get(`/events/${eventId}/team`),
  create: (eventId: string, data: any) => apiClient.post(`/events/${eventId}/team`, data),
  update: (eventId: string, memberId: string, data: any) => apiClient.patch(`/events/${eventId}/team/${memberId}`, data),
  remove: (eventId: string, memberId: string) => apiClient.delete(`/events/${eventId}/team/${memberId}`),
  uploadPhoto: (eventId: string, memberId: string, file: File) => {
    const form = new FormData();
    form.append('photo', file);
    // Set Content-Type to undefined to remove the default 'application/json' from the axios
    // instance — the browser then sets multipart/form-data with the correct boundary
    return apiClient.post(`/events/${eventId}/team/${memberId}/photo`, form, {
      headers: { 'Content-Type': undefined },
    });
  },
  createAccreditation: (eventId: string, memberId: string, data: any) =>
    apiClient.post(`/events/${eventId}/team/${memberId}/accreditation`, data),
  updateAccreditation: (eventId: string, memberId: string, data: any) =>
    apiClient.patch(`/events/${eventId}/team/${memberId}/accreditation`, data),
  revokeAccreditation: (eventId: string, memberId: string) =>
    apiClient.delete(`/events/${eventId}/team/${memberId}/accreditation`),
  downloadBadge: (eventId: string, memberId: string) =>
    apiClient.get(`/events/${eventId}/team/${memberId}/accreditation/badge`, { responseType: 'arraybuffer' }),
  sendBadge: (eventId: string, memberId: string) =>
    apiClient.post(`/events/${eventId}/team/${memberId}/accreditation/send-badge`),
};

// --- Shop (event merchandise) API ---
export const shopApi = {
  listProducts: (eventId: string) => apiClient.get(`/events/${eventId}/shop/products`),
  createProduct: (eventId: string, data: unknown) => apiClient.post(`/events/${eventId}/shop/products`, data),
  updateProduct: (eventId: string, productId: string, data: unknown) =>
    apiClient.patch(`/events/${eventId}/shop/products/${productId}`, data),
  deleteProduct: (eventId: string, productId: string) => apiClient.delete(`/events/${eventId}/shop/products/${productId}`),
  uploadImage: (eventId: string, productId: string, file: File) => {
    const form = new FormData();
    form.append('image', file);
    return apiClient.post(`/events/${eventId}/shop/products/${productId}/image`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  getSettings: (eventId: string) => apiClient.get(`/events/${eventId}/shop/settings`),
  updateSettings: (eventId: string, data: { deliveryEnabled: boolean; deliveryFee?: number; pickupInfo?: string }) =>
    apiClient.patch(`/events/${eventId}/shop/settings`, data),
  listOrders: (eventId: string, status?: string) =>
    apiClient.get(`/events/${eventId}/shop/orders`, { params: status ? { status } : undefined }),
  updateOrder: (eventId: string, orderId: string, status: string) =>
    apiClient.patch(`/events/${eventId}/shop/orders/${orderId}`, { status }),
};

// --- Super Admin API ---
export const adminApi = {
  getOverview: () => apiClient.get('/admin/overview'),
  getOrganizers: (search?: string) => apiClient.get('/admin/organizers', { params: search ? { search } : {} }),
  getOrganizerDetail: (id: string) => apiClient.get(`/admin/organizers/${id}`),
  activateOrganizer: (id: string) => apiClient.post(`/admin/organizers/${id}/activate`),
  deactivateOrganizer: (id: string) => apiClient.post(`/admin/organizers/${id}/deactivate`),
};

// --- Subscription API ---
/** One plan change of the organizer's subscription */
export interface SubscriptionHistoryEntry {
  id: string;
  date: string;
  kind: 'start' | 'change' | 'status' | string;
  planName: string;
  price: number | null;
  previousPlanName: string | null;
  status: string | null;
  by: 'self' | 'admin' | string;
}

export const subscriptionApi = {
  // Plans (super admin)
  listPlans: () => apiClient.get<ApiResponse<SubscriptionPlan[]>>('/subscriptions/plans'),
  createPlan: (data: Partial<SubscriptionPlan>) => apiClient.post<ApiResponse<SubscriptionPlan>>('/subscriptions/plans', data),
  updatePlan: (id: string, data: Partial<SubscriptionPlan>) => apiClient.put<ApiResponse<SubscriptionPlan>>(`/subscriptions/plans/${id}`, data),
  deletePlan: (id: string) => apiClient.delete(`/subscriptions/plans/${id}`),

  // Organizer subscriptions (super admin)
  listSubscriptions: () => apiClient.get<ApiResponse<OrganizerSubscription[]>>('/subscriptions/organizers'),
  assignPlan: (organizerId: string, data: { planId: string; expiresAt?: string; notes?: string }) =>
    apiClient.post<ApiResponse<OrganizerSubscription>>(`/subscriptions/organizers/${organizerId}/assign`, data),
  updateSubscription: (organizerId: string, data: any) =>
    apiClient.put<ApiResponse<OrganizerSubscription>>(`/subscriptions/organizers/${organizerId}`, data),
  resetQuota: (organizerId: string) =>
    apiClient.post<ApiResponse<OrganizerSubscription>>(`/subscriptions/organizers/${organizerId}/reset-quota`, {}),

  // Current organizer
  getMySubscription: () =>
    apiClient.get<ApiResponse<{ subscription: OrganizerSubscription | null; limits: OrganizerLimits }>>('/subscriptions/me'),

  getMyHistory: () =>
    apiClient.get<ApiResponse<SubscriptionHistoryEntry[]>>('/subscriptions/me/history'),

  subscribePlan: (planId: string) =>
    apiClient.post<ApiResponse<OrganizerSubscription>>('/subscriptions/me/subscribe', { planId }),
};

// --- Billing: what the organizer pays ZAYA (FlexPay) and what ZAYA pays out ---
export type PrintKind = 'TICKETS' | 'BADGES';

/** Price of a print: plan quota first, then paid credits, then the per-unit price */
export interface PrintQuote {
  kind: PrintKind;
  count: number;
  included: number;
  used: number;
  remaining: number;
  credits: number;
  fromQuota: number;
  fromCredits: number;
  missing: number;
  unitPrice: number;
  amount: number;
  period: 'EVENT' | 'MONTH' | string;
}

export interface PayRequest {
  paymentMethod: 'mobile_money' | 'card';
  phone?: string;
  returnPath?: string;
}

export interface PayStart {
  status: 'PENDING' | 'COMPLETED';
  reference?: string;
  redirectUrl?: string;
  message?: string;
}

export interface BillingPaymentRow {
  id: string;
  reference: string;
  kind: 'PLAN' | PrintKind;
  label: string;
  quantity: number | null;
  amount: number;
  currency: string;
  paymentMethod: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | string;
  date: string;
  receiptNumber: string | null;
}

/** An online order of an event, for its organizer */
export interface EventOrder {
  id: string;
  reference: string;
  date: string;
  holderName: string;
  holderEmail: string;
  holderPhone: string | null;
  paymentMethod: string;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  status: 'COMPLETED' | 'REFUNDED' | 'PROCESSING' | string;
  tickets: number;
  items: number;
  merchCode: string | null;
  refund: { status: 'REQUESTED' | 'PAID'; amount: number; requestedAt: string; paidAt: string | null; reference: string | null; reason: string | null } | null;
  /** Race order: runners refunded one by one, and what they got back */
  runnersRefunded?: number;
  runnerRefundsAmount?: number;
}

export interface AdminRefund {
  id: string;
  status: 'REQUESTED' | 'PAID';
  amount: number;
  currency: string;
  reason: string | null;
  requestedAt: string;
  paidAt: string | null;
  reference: string | null;
  eventName: string;
  order: { reference: string; orderNumber: string | null; providerRef: string | null; paymentMethod: string; date: string };
  buyer: { name: string; email: string; phone: string | null };
}

export interface PayoutPartRow {
  part: 'MAIN' | 'RESERVE';
  amount: number;
  dueAt: string;
  /** OWED: refunds exceed what is left, the organizer owes the difference */
  status: 'PAID' | 'DUE' | 'UPCOMING' | 'OWED';
  paidAt: string | null;
  reference: string | null;
}

export interface PayoutRow {
  eventId: string;
  eventName: string;
  eventEnd: string;
  eventStatus: string;
  currency: string;
  orders: number;
  refundedOrders: number;
  refunded: number;
  gross: number;
  fees: number;
  net: number;
  payouts: PayoutPartRow[];
  organizer?: { id: string; firstName: string; lastName: string; email: string; payoutInfo: PayoutInfo | null };
}

export interface PayoutInfo {
  method: 'mobile_money' | 'bank';
  network?: string;
  phone?: string;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
}

const data = <T,>(res: { data: any }): T => (res.data?.data ?? res.data) as T;

export const billingApi = {
  quote: async (kind: PrintKind, count: number, eventId?: string) =>
    data<PrintQuote>(await apiClient.get('/billing/quote', { params: { kind, count, eventId } })),
  buyCredits: async (kind: PrintKind, quantity: number, pay: PayRequest) =>
    data<PayStart>(await apiClient.post('/billing/credits', { kind, quantity, ...pay })),
  buyPlan: async (planId: string, pay: PayRequest) =>
    data<PayStart>(await apiClient.post('/billing/plan', { planId, ...pay })),
  payments: async () => data<BillingPaymentRow[]>(await apiClient.get('/billing/payments')),
  payment: async (reference: string) => data<BillingPaymentRow>(await apiClient.get(`/billing/payments/${reference}`)),
  payouts: async () => data<PayoutRow[]>(await apiClient.get('/billing/payouts')),
  // An empty answer is a real null: never take the response envelope for the value
  getPayoutInfo: async () => {
    const body = (await apiClient.get('/billing/payout-info')).data as any;
    const info = body && 'success' in body ? body.data : body;
    return (info && typeof info === 'object' && 'method' in info ? info : null) as PayoutInfo | null;
  },
  setPayoutInfo: async (info: PayoutInfo) => data<PayoutInfo>(await apiClient.put('/billing/payout-info', { info })),
  adminPayouts: async () => data<PayoutRow[]>(await apiClient.get('/admin/payouts')),
  markPaid: async (body: { eventId: string; part: 'MAIN' | 'RESERVE'; reference?: string; note?: string }) =>
    data<unknown>(await apiClient.post('/admin/payouts', body)),
  /** PDF files: receipt of a payment to ZAYA, statement of an event's sales */
  receipt: async (reference: string) =>
    (await apiClient.get(`/billing/payments/${reference}/receipt`, { responseType: 'blob' })).data as Blob,
  statement: async (eventId: string) =>
    (await apiClient.get(`/billing/payouts/${eventId}/statement`, { responseType: 'blob' })).data as Blob,
  orders: async (eventId: string) => data<EventOrder[]>(await apiClient.get(`/events/${eventId}/orders`)),
  refund: async (eventId: string, paymentId: string, reason?: string) =>
    data<{ refunded: boolean; ticketsCancelled: number }>(await apiClient.post(`/events/${eventId}/orders/${paymentId}/refund`, { reason })),
  refundAll: async (eventId: string, reason?: string) =>
    data<{ refunded: number; total: number; skipped?: string[] }>(await apiClient.post(`/events/${eventId}/orders/refund-all`, { reason })),
  adminRefunds: async () => data<AdminRefund[]>(await apiClient.get('/admin/refunds')),
  markRefundPaid: async (id: string, body: { reference?: string; note?: string }) =>
    data<unknown>(await apiClient.post(`/admin/refunds/${id}/paid`, body)),
  closeAccount: async (password: string) =>
    data<{ closed: boolean; message?: string }>(await apiClient.post('/privacy/close-account', { password })),
};

// --- Project API ---
export const projectApi = {
  // Tasks
  getTasks: (eventId: string) =>
    apiClient.get(`/events/${eventId}/project/tasks`),

  createTask: (
    eventId: string,
    data: {
      title: string;
      description?: string;
      status?: string;
      priority?: string;
      category?: string;
      assigneeName?: string;
      assigneeIds?: string[];
      pendingAssigneeEmails?: string[];
      startDate?: string;
      dueDate?: string;
    }
  ) => apiClient.post(`/events/${eventId}/project/tasks`, data),

  updateTask: (
    eventId: string,
    taskId: string,
    data: {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      category?: string;
      assigneeName?: string;
      assigneeIds?: string[];
      pendingAssigneeEmails?: string[];
      startDate?: string;
      dueDate?: string;
    }
  ) => apiClient.patch(`/events/${eventId}/project/tasks/${taskId}`, data),

  /** Everyone a task can be assigned to (organizer, members, collaborators, pending invitees) */
  getAssignees: (eventId: string) =>
    apiClient.get(`/events/${eventId}/project/assignees`),

  deleteTask: (eventId: string, taskId: string) =>
    apiClient.delete(`/events/${eventId}/project/tasks/${taskId}`),

  // Budget
  getBudget: (eventId: string) =>
    apiClient.get(`/events/${eventId}/project/budget`),

  createLine: (
    eventId: string,
    data: { category: string; label: string; plannedAmount: number }
  ) => apiClient.post(`/events/${eventId}/project/budget/lines`, data),

  updateLine: (
    eventId: string,
    lineId: string,
    data: { category?: string; label?: string; plannedAmount?: number }
  ) => apiClient.patch(`/events/${eventId}/project/budget/lines/${lineId}`, data),

  deleteLine: (eventId: string, lineId: string) =>
    apiClient.delete(`/events/${eventId}/project/budget/lines/${lineId}`),

  addExpense: (
    eventId: string,
    lineId: string,
    data: { label: string; amount: number; date?: string; notes?: string }
  ) =>
    apiClient.post(
      `/events/${eventId}/project/budget/lines/${lineId}/expenses`,
      data
    ),

  updateExpense: (
    eventId: string,
    lineId: string,
    expenseId: string,
    data: { label?: string; amount?: number; date?: string; notes?: string }
  ) =>
    apiClient.patch(
      `/events/${eventId}/project/budget/lines/${lineId}/expenses/${expenseId}`,
      data
    ),

  deleteExpense: (eventId: string, lineId: string, expenseId: string) =>
    apiClient.delete(
      `/events/${eventId}/project/budget/lines/${lineId}/expenses/${expenseId}`
    ),

  // Members
  getMembers: (eventId: string) =>
    apiClient.get(`/events/${eventId}/project/members`),

  inviteMember: (eventId: string, data: { email: string; firstName: string; lastName: string; projectRole?: string }) =>
    apiClient.post(`/events/${eventId}/project/members/invite`, data),

  removeMember: (eventId: string, memberId: string) =>
    apiClient.delete(`/events/${eventId}/project/members/${memberId}`),
};

export const communicationApi = {
  // Channels
  getChannelStatus: () =>
    apiClient.get('/communication/channels/status'),

  // Templates
  getTemplates: () =>
    apiClient.get('/communication/templates'),
  initDefaultTemplates: () =>
    apiClient.post('/communication/templates/init-defaults'),
  createTemplate: (data: any) =>
    apiClient.post('/communication/templates', data),
  updateTemplate: (id: string, data: any) =>
    apiClient.put(`/communication/templates/${id}`, data),
  deleteTemplate: (id: string) =>
    apiClient.delete(`/communication/templates/${id}`),

  // Campaigns
  getCampaigns: (eventId: string) =>
    apiClient.get(`/communication/events/${eventId}/campaigns`),
  getEventStats: (eventId: string) =>
    apiClient.get(`/communication/events/${eventId}/stats`),
  createCampaign: (eventId: string, data: any) =>
    apiClient.post(`/communication/events/${eventId}/campaigns`, data),
  setupAutoReminders: (eventId: string) =>
    apiClient.post(`/communication/events/${eventId}/auto-reminders`),
  getCampaign: (id: string) =>
    apiClient.get(`/communication/campaigns/${id}`),
  updateCampaign: (id: string, data: any) =>
    apiClient.put(`/communication/campaigns/${id}`, data),
  deleteCampaign: (id: string) =>
    apiClient.delete(`/communication/campaigns/${id}`),
  sendCampaign: (id: string) =>
    apiClient.post(`/communication/campaigns/${id}/send`),
  scheduleCampaign: (id: string, scheduledAt: string) =>
    apiClient.post(`/communication/campaigns/${id}/schedule`, { scheduledAt }),
  getCampaignStats: (id: string) =>
    apiClient.get(`/communication/campaigns/${id}/stats`),

  // A design sent to oneself before the real send
  sendTest: (data: { eventId: string; subject?: string; body: string; to?: string }) =>
    apiClient.post<ApiResponse<{ to: string }>>('/communication/test', data),

  // Mailing lists, made of people already on the organizer's tickets
  getContacts: () =>
    apiClient.get('/communication/contacts'),
  getLists: () =>
    apiClient.get('/communication/lists'),
  getList: (id: string) =>
    apiClient.get(`/communication/lists/${id}`),
  createList: (data: { name: string; emails: string[] }) =>
    apiClient.post('/communication/lists', data),
  renameList: (id: string, name: string) =>
    apiClient.put(`/communication/lists/${id}`, { name }),
  addListMembers: (id: string, emails: string[]) =>
    apiClient.post(`/communication/lists/${id}/members`, { emails }),
  removeListMembers: (id: string, emails: string[]) =>
    apiClient.post(`/communication/lists/${id}/members/remove`, { emails }),
  deleteList: (id: string) =>
    apiClient.delete(`/communication/lists/${id}`),
  parseListImport: (formData: FormData) =>
    apiClient.post('/communication/lists/parse-import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    }),
  importListMembers: (id: string, rows: { email: string; firstName: string; lastName: string; phone: string | null }[], consent: boolean) =>
    apiClient.post(`/communication/lists/${id}/import`, { rows, consent }),

  // Pictures put in campaigns and templates (resized server-side, returned as a public URL)
  uploadImage: (formData: FormData) =>
    apiClient.post<ApiResponse<{ url: string }>>('/communication/images', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000, // slow mobile connections
    }),
};

export const invitationApi = {
  getInvitation: (token: string) =>
    apiClient.get(`/project/invitations/${token}`),

  acceptInvitation: (token: string, data: { password: string }) =>
    apiClient.post(`/project/invitations/${token}/accept`, data),
};

export const notificationsApi = {
  getAll: () => apiClient.get('/notifications'),
  markRead: (id: string) => apiClient.patch(`/notifications/${id}/read`),
  markAllRead: () => apiClient.patch('/notifications/read-all'),
  remove: (id: string) => apiClient.delete(`/notifications/${id}`),
};

// ─── Public ticketing API (no auth required) ─────────────────────────────────
// Always routes through the Next.js /api/public proxy (same origin, no CORS).
// The proxy (/api/public/[...path]/route.ts) forwards server-side to INTERNAL_API_URL.

const publicClient = axios.create({ baseURL: '/api' });

export const publicApi = {
  /** past: events already over that their organizer keeps on the site */
  listEvents: (params?: { page?: number; limit?: number; search?: string; city?: string; type?: string; past?: boolean }) =>
    publicClient.get('/public/events', { params }),
  getCities: () =>
    publicClient.get('/public/events/cities'),
  /** Ticketing home page rails: best sellers, most viewed, this week */
  getHighlights: () =>
    publicClient.get('/public/events/highlights'),
  getEvent: (id: string) =>
    publicClient.get(`/public/events/${id}`),
  /** A guest's invitation page (the token comes from the link in the e-mail) */
  getInvitation: (token: string) =>
    publicClient.get(`/public/invitations/${encodeURIComponent(token)}`),
  answerInvitation: (token: string, body: { attending: boolean; name?: string; phone?: string; email?: string; answers?: Record<string, string | boolean> }) =>
    publicClient.post(`/public/invitations/${encodeURIComponent(token)}`, body),
  /** Unsubscribe link of campaign e-mails */
  getUnsubscribe: (token: string) =>
    publicClient.get(`/public/unsubscribe/${encodeURIComponent(token)}`),
  unsubscribe: (token: string) =>
    publicClient.post(`/public/unsubscribe/${encodeURIComponent(token)}`),
  resubscribe: (token: string) =>
    publicClient.post(`/public/unsubscribe/${encodeURIComponent(token)}/resubscribe`),
  /** Shared invitation link (one QR printed on every paper invitation) */
  getOpenInvitation: (token: string) =>
    publicClient.get(`/public/invitations/open/${encodeURIComponent(token)}`),
  signUpOpenInvitation: (token: string, body: { name: string; email: string; phone?: string; answers?: Record<string, string | boolean>; captcha?: string }) =>
    publicClient.post(`/public/invitations/open/${encodeURIComponent(token)}`, body),
  /** Event shop: products on sale, delivery options */
  getShop: (id: string) =>
    publicClient.get(`/public/events/${id}/shop`),
  /** Audience stats: one visit of the event's public page (no cookie, anonymous) */
  trackView: (id: string, data: { referrer?: string; source?: string }) =>
    publicClient.post(`/public/events/${id}/view`, data),
  purchaseTicket: (eventId: string, data: {
    holderName: string;
    holderEmail: string;
    holderPhone: string;
    /** The tickets on WhatsApp too (the buyer's opt-in) */
    whatsapp?: boolean;
    captcha?: string;
    items: { templateId: string; quantity: number }[];
  }) =>
    publicClient.post(`/public/events/${eventId}/register`, data),

  initiatePayment: (eventId: string, data: {
    holderName: string;
    holderEmail: string;
    holderPhone: string;
    /** The tickets on WhatsApp too (the buyer's opt-in) */
    whatsapp?: boolean;
    captcha?: string;
    items: { templateId: string; quantity: number }[];
    merch?: { variantId: string; quantity: number }[];
    fulfillment?: 'PICKUP' | 'DELIVERY';
    deliveryAddress?: string;
    deliveryCity?: string;
    deliveryNotes?: string;
    paymentMethod: 'mobile_money' | 'card';
    currency?: string;
  }) =>
    publicClient.post(`/public/events/${eventId}/initiate-payment`, data),

  getPaymentStatus: (reference: string) =>
    publicClient.get(`/public/payments/${reference}/status`),

  /** "Parle-nous" form of the landing page */
  sendContact: (data: {
    lastName: string; firstName: string; email: string; phone?: string; service?: string; company?: string;
    country?: string; profile?: string; message: string; newsletter?: boolean; website?: string;
  }) =>
    publicClient.post('/public/contact', { ...data, captcha: takeCaptcha() }),
};

export default apiClient;

// --- Places and events moderation (Super Admin) ---
export interface AdminPlace {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  commune: string | null;
  address: string | null;
  phone: string | null;
  latitude: number;
  longitude: number;
  status: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
  partner: boolean;
  photoUrl: string | null;
  hiddenAt: string | null;
  hiddenReason: string | null;
  lockedFields: string[];
  updatedAt: string;
  sources: string[];
}
export interface AdminPlaceList {
  data: AdminPlace[];
  meta: { total: number; page: number; limit: number; totalPages: number };
  counts: Partial<Record<AdminPlace['status'], number>>;
  categories: { key: string; label: string }[];
  communes: string[];
}
export interface ImportRunRow {
  id: string;
  sources: string[];
  version: string;
  status: 'PENDING' | 'PUBLISHED' | 'ROLLED_BACK' | 'FAILED';
  records: number;
  added: number;
  updated: number;
  hidden: number;
  visibleBefore: number;
  visibleAfter: number;
  report: { leftOut?: Record<string, number>; errors?: string[] } | null;
  createdAt: string;
  decidedAt: string | null;
  canPublish: boolean;
  canRollback: boolean;
}
export interface CategoryRow {
  source: string;
  sourceCategory: string;
  places: number;
  zayaCategory: string | null;
  custom: boolean;
}
export interface AdminEventRow {
  id: string;
  name: string;
  venue: string;
  city: string;
  type: string;
  status: string;
  startDate: string;
  endDate: string;
  bannerUrl: string | null;
  hiddenAt: string | null;
  hiddenReason: string | null;
  organizer: { firstName: string; lastName: string; email: string };
}

export const moderationApi = {
  places: async (params: { search?: string; status?: string; category?: string; commune?: string; page?: number }) =>
    data<AdminPlaceList>(await apiClient.get('/admin/places', { params })),
  hidePlace: async (id: string, reason: string) => data<unknown>(await apiClient.post(`/admin/places/${id}/hide`, { reason })),
  showPlace: async (id: string) => data<unknown>(await apiClient.post(`/admin/places/${id}/show`)),
  updatePlace: async (id: string, body: Partial<Pick<AdminPlace, 'name' | 'category' | 'commune' | 'address' | 'phone' | 'latitude' | 'longitude'>>) =>
    data<AdminPlace>(await apiClient.patch(`/admin/places/${id}`, body)),
  setPlacePhoto: async (id: string, file: File) => {
    const form = new FormData();
    form.append('photo', file);
    // No JSON Content-Type: the browser sets multipart/form-data with its boundary
    return data<{ photoUrl: string }>(await apiClient.post(`/admin/places/${id}/photo`, form, { headers: { 'Content-Type': undefined } }));
  },
  removePlacePhoto: async (id: string) => data<unknown>(await apiClient.delete(`/admin/places/${id}/photo`)),
  imports: async () => data<ImportRunRow[]>(await apiClient.get('/admin/places/imports')),
  publishImport: async (id: string) => data<unknown>(await apiClient.post(`/admin/places/imports/${id}/publish`)),
  rollbackImport: async (id: string) => data<unknown>(await apiClient.post(`/admin/places/imports/${id}/rollback`)),
  categories: async () => data<{ categories: { key: string; label: string }[]; rows: CategoryRow[] }>(await apiClient.get('/admin/places/categories')),
  setCategory: async (body: { source: string; sourceCategory: string; zayaCategory: string | null }) =>
    data<{ changed: number; hidden: number }>(await apiClient.put('/admin/places/categories', body)),
  events: async (params: { search?: string; hidden?: boolean; page?: number }) =>
    data<{ data: AdminEventRow[]; meta: { total: number; page: number; limit: number; totalPages: number } }>(
      await apiClient.get('/admin/events', { params: { ...params, hidden: params.hidden ? 'true' : undefined } })),
  hideEvent: async (id: string, reason: string) => data<unknown>(await apiClient.post(`/admin/events/${id}/hide`, { reason })),
  showEvent: async (id: string) => data<unknown>(await apiClient.post(`/admin/events/${id}/show`)),
};
