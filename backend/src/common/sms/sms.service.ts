import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { toInternationalPhone } from '../phone';
import { toGsm } from './gsm';

/** Longest text the gateway takes (it splits it into several SMS past 160 characters) */
export const SMS_MAX_LENGTH = 1000;

/**
 * The gateway takes nothing more for now (credits used up, too many requests): a campaign
 * stops and its recipients stay pending for "Reprendre", instead of all failing one by one.
 */
export class SmsUnavailableError extends Error {
  readonly quota = true;

  /** Too many requests (not out of credits): sending again after this pause works */
  constructor(message: string, readonly retryAfterMs?: number) {
    super(message);
  }
}

/** Elongo takes about 60 requests a minute: past that it answers 429 for a while */
export const SMS_RATE_LIMIT_PAUSE_MS = 60_000;

/**
 * SMS through Twilio when its account is set (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN), from a
 * Messaging Service or an alphanumeric sender (« ZAYA »: the one Twilio advises for the DRC,
 * where Airtel drops numeric senders). Otherwise through Elongo SMS (sms.elongocrea.com): its
 * application key is exchanged for a token, kept in memory and renewed on a 401. With neither,
 * SMS are off (`enabled` false).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private token: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  private get twilio() {
    const sid = this.config.get<string>('twilio.accountSid') || '';
    const token = this.config.get<string>('twilio.authToken') || '';
    if (!sid || !token) return null;
    return {
      sid,
      token,
      messagingServiceSid: this.config.get<string>('twilio.messagingServiceSid') || '',
      from: this.config.get<string>('twilio.smsFrom') || 'ZAYA',
    };
  }

  /** Which gateway sends: Twilio first, Elongo otherwise */
  get provider(): 'twilio' | 'elongo' | null {
    return this.twilio ? 'twilio' : this.key ? 'elongo' : null;
  }

  private get key() {
    return this.config.get<string>('sms.key') || '';
  }

  private get base() {
    return (this.config.get<string>('sms.url') || 'https://sms.elongocrea.com').replace(/\/+$/, '');
  }

  get enabled() {
    return this.provider !== null;
  }

  /**
   * Sends one SMS. `marketing`: campaigns, the gateway leaves out numbers that unsubscribed
   * there; tickets and codes are transactional and always go. Throws SmsUnavailableError when
   * the gateway refuses everything for now, an Error (French, shown to the organizer) otherwise.
   */
  async send(to: string, message: string, opts: { marketing?: boolean } = {}): Promise<void> {
    const phone = toInternationalPhone(to);
    if (!phone) throw new Error('Numéro de téléphone invalide (format attendu : +243 81 234 5678)');
    // In the SMS alphabet: one ê or ’ would send it all as Unicode, about twice the SMS
    const text = toGsm(message).trim();
    if (!text) throw new Error('Message vide');
    if (text.length > SMS_MAX_LENGTH) throw new Error(`Message trop long pour un SMS (${text.length} caractères, ${SMS_MAX_LENGTH} au plus)`);
    const twilio = this.twilio;
    if (twilio) return this.sendTwilio(twilio, phone, text);

    const sender = this.config.get<string>('sms.sender');
    const body = {
      phone_number: phone,
      message: text,
      ...(sender ? { sender_name: sender } : {}),
      usage: opts.marketing ? 'marketing' : 'transactionnel_otp',
    };
    let res = await this.post('/api/sms-transactions/send', body, await this.login());
    if (res.status === 401) {
      this.token = null;
      res = await this.post('/api/sms-transactions/send', body, await this.login());
    }
    if (res.ok && res.body?.success !== false) return;

    const type = res.body?.type;
    if (res.status === 429 || type === 'account' || type === 'provider') {
      this.logger.error(`SMS refusés par Elongo (${res.status}${type ? ` ${type}` : ''}) : ${res.body?.message ?? ''}`);
      throw new SmsUnavailableError(
        res.status === 429 ? 'Trop d’envois SMS en même temps : réessayez dans quelques minutes'
          // Elongo's own stock at its operator, not this account's credits
          : type === 'provider' ? 'Le fournisseur SMS (Elongo) n’a plus de stock chez son opérateur : contactez Elongo, l’envoi reprendra après'
            : 'Crédits SMS épuisés sur le compte Elongo : l’envoi reprendra après la recharge',
        res.status === 429 ? SMS_RATE_LIMIT_PAUSE_MS : undefined,
      );
    }
    if (type === 'opt_out') throw new Error('Ce numéro s’est désinscrit des SMS marketing');
    const detail = res.body?.errors ? Object.values(res.body.errors).flat().join(' ') : res.body?.message;
    throw new Error(`SMS refusé (${res.status})${detail ? ` : ${String(detail).slice(0, 300)}` : ''}`);
  }

  /**
   * Twilio's Messages API. A refusal for every message (credentials, balance, sending limits)
   * stops a campaign as SmsUnavailableError; one for this number only is an Error in French.
   */
  private async sendTwilio(t: NonNullable<SmsService['twilio']>, to: string, body: string) {
    const form = new URLSearchParams({ To: to, Body: body });
    if (t.messagingServiceSid) form.set('MessagingServiceSid', t.messagingServiceSid);
    else form.set('From', t.from);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) return;
    const err: any = await res.json().catch(() => null);
    const code = Number(err?.code);
    this.logger.error(`SMS refusé par Twilio (${res.status}${code ? ` ${code}` : ''}) : ${err?.message ?? ''}`);
    // Whole account: wrong credentials, suspended, no balance, too many requests
    if (res.status === 401 || res.status === 403 || res.status === 429 || [20003, 20005, 20429, 30002].includes(code)) {
      const tooMany = res.status === 429 || code === 20429;
      throw new SmsUnavailableError(tooMany
        ? 'Trop d’envois SMS en même temps : réessayez dans quelques minutes'
        : 'Envoi de SMS impossible pour le moment (compte Twilio à vérifier) : l’envoi reprendra plus tard',
        tooMany ? SMS_RATE_LIMIT_PAUSE_MS : undefined);
    }
    if (code === 21610) throw new Error('Ce numéro a refusé les SMS (STOP)');
    if (code === 21408) throw new Error('SMS vers ce pays non autorisés sur le compte Twilio (autorisations géographiques)');
    if (code === 21211 || code === 21614) throw new Error('Numéro de téléphone invalide ou qui ne reçoit pas de SMS');
    throw new Error(`SMS refusé (${code || res.status})${err?.message ? ` : ${String(err.message).slice(0, 300)}` : ''}`);
  }

  /** The access token, logging in once for every caller waiting on it */
  private login(): Promise<string> {
    this.token ??= (async () => {
      const res = await this.post('/api/applications/login', { key: this.key });
      const token = res.body?.data?.access_token;
      if (!res.ok || !token) {
        const reason = `connexion à Elongo refusée (${res.status}) : ${res.body?.message ?? 'pas de jeton'}`;
        // 5 logins a minute per IP: a wrong key must not hammer it
        if (res.status === 404 || res.status === 422) this.logger.error(`ELONGO_SMS_KEY invalide, ${reason}`);
        throw res.status === 429 ? new SmsUnavailableError(reason) : new Error(`SMS impossible : ${reason}`);
      }
      return token as string;
    })().catch((err) => {
      this.token = null;
      throw err;
    });
    return this.token;
  }

  private async post(path: string, body: unknown, token?: string) {
    const res = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const json: any = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body: json };
  }
}

@Global()
@Module({ providers: [SmsService], exports: [SmsService] })
export class SmsModule {}
