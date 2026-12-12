export default () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 3001,
  database: {
    url: process.env.DATABASE_URL,
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB, 10) || 0,
    ttl: parseInt(process.env.REDIS_TTL, 10) || 3600,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  email: {
    host: process.env.EMAIL_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.EMAIL_PORT, 10) || 587,
    user: process.env.EMAIL_USER,
    password: process.env.EMAIL_PASSWORD,
    from: process.env.EMAIL_FROM || 'noreply@ticketing.com',
    /** Separate stream for campaigns (Mailtrap "Bulk"): marketing never weighs on tickets' delivery */
    bulk: {
      host: process.env.BULK_EMAIL_HOST,
      port: parseInt(process.env.BULK_EMAIL_PORT, 10) || 587,
      user: process.env.BULK_EMAIL_USER,
      password: process.env.BULK_EMAIL_PASSWORD,
    },
    /** Secret part of the URL Mailtrap posts bounces and complaints to */
    webhookSecret: process.env.MAILTRAP_WEBHOOK_SECRET,
    /** Mails.so: addresses ZAYA does not know are verified before any campaign or invitation */
    verifyApiKey: process.env.MAILS_SO_API_KEY,
  },
  aws: {
    region: process.env.AWS_REGION || 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    bucketName: process.env.AWS_S3_BUCKET,
  },
  frontend: {
    url: process.env.FRONTEND_URL || 'http://localhost:3000',
    publicUrl: process.env.PUBLIC_URL || 'http://localhost:3000',
  },
  throttle: {
    ttl: parseInt(process.env.THROTTLE_TTL, 10) || 60,
    limit: parseInt(process.env.THROTTLE_LIMIT, 10) || 100,
  },
  bcrypt: {
    saltRounds: parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12,
  },
  totp: {
    issuer: process.env.TOTP_ISSUER || 'TicketingPlatform',
  },
  crypto: {
    privateKeyEncryptionKey: process.env.PRIVATE_KEY_ENCRYPTION_KEY,
  },
  /** SMS: Twilio when its account is set (below), else this gateway (sms.elongocrea.com) */
  sms: {
    url: process.env.ELONGO_SMS_URL || 'https://sms.elongocrea.com',
    key: process.env.ELONGO_SMS_KEY || '',
    sender: process.env.ELONGO_SMS_SENDER || '',
  },
  /** WhatsApp through Kapso (official WhatsApp Business API): tickets and bibs, once set */
  kapso: {
    apiKey: process.env.KAPSO_API_KEY || '',
    phoneNumberId: process.env.KAPSO_PHONE_NUMBER_ID || '',
    businessAccountId: process.env.KAPSO_BUSINESS_ACCOUNT_ID || '',
    baseUrl: process.env.KAPSO_BASE_URL || 'https://api.kapso.ai/meta/whatsapp/v24.0',
    /** Signs Kapso's webhook (Meta's reports on each message): without it, the reports are refused */
    webhookSecret: process.env.KAPSO_WEBHOOK_SECRET || '',
  },
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    phoneNumber: process.env.TWILIO_PHONE_NUMBER || '',
    /** SMS sender: a Messaging Service (MG…), else this « From » (alphanumeric name, ZAYA by default) */
    messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID || '',
    smsFrom: process.env.TWILIO_SMS_FROM || 'ZAYA',
    /** An approved WhatsApp sender (whatsapp:+…); empty = no WhatsApp (never Twilio's test sandbox) */
    whatsappFrom: process.env.TWILIO_WHATSAPP_FROM || '',
  },
  APP_BASE_URL: process.env.APP_BASE_URL || '',
  accreditation: {
    hmacSecret: process.env.ACCREDITATION_HMAC_SECRET,
  },
});
