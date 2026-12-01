import { z } from 'zod';

try {
  process.loadEnvFile();
} catch {
  /* no .env file: rely on the process environment */
}

const bool = (def) =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(def ? 'true' : 'false')
    .transform((v) => v === 'true' || v === '1');

const secret = z.string().min(32, 'must be at least 32 characters');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY: bool(false),

    DATABASE_URL: z.string().startsWith('mysql://'),

    JWT_ACCESS_SECRET: secret,
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    OTP_PEPPER: secret,
    OTP_TTL_SEC: z.coerce.number().int().min(60).max(900).default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_DEMO_ENABLED: bool(false),
    FILE_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 32 bytes in hex (64 chars)'),
    QR_SIGNING_SECRET: secret,
    QR_SIGNATURE_REQUIRED: bool(false),
    QR_REPLAY_PROTECTION: bool(true),
    PAYMENT_WEBHOOK_SECRET: secret,

    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
    RATE_LIMIT_MAX: z.coerce.number().int().min(10).default(300),
    DOCS_ENABLED: z.enum(['true', 'false', '1', '0']).optional(),
    JOBS_ENABLED: bool(true),

    DELIVERY_FEE_GNF: z.coerce.number().int().min(0).default(15_000),
    COURIER_FEE_GNF: z.coerce.number().int().min(0).default(10_000),
    QUOTE_TTL_MIN: z.coerce.number().int().min(5).default(60),
    ORDER_RESPONSE_TIMEOUT_MIN: z.coerce.number().int().min(5).default(120),
    PAYMENT_TIMEOUT_MIN: z.coerce.number().int().min(1).default(15),
    PROXY_PHONE_NUMBER: z.string().default('+224620000000'),
    /** console = logs only (dev); nimba = Nimba SMS. SMS_ENABLED=true selects nimba when SMS_PROVIDER is unset. */
    SMS_PROVIDER: z.enum(['console', 'nimba']).optional(),
    SMS_ENABLED: bool(false),
    SMS_API_URL: z.url().default('https://api.nimbasms.com/v1'),
    SMS_API_KEY: z.string().default(''),
    SMS_SENDER_NAME: z.string().max(11).default(''),
    /** Outside production, only these numbers (9 digits, comma-separated) get a real SMS; others go to the logs. */
    SMS_DEV_ALLOWLIST: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  })
  .superRefine((env, ctx) => {
    const provider = env.SMS_PROVIDER ?? (env.SMS_ENABLED ? 'nimba' : 'console');
    if (provider === 'nimba') {
      if (!/^[A-Za-z0-9+/=]{20,}$/.test(env.SMS_API_KEY)) ctx.addIssue({ code: 'custom', path: ['SMS_API_KEY'], message: 'Nimba key required (base64 service_id:secret)' });
      if (!env.SMS_SENDER_NAME) ctx.addIssue({ code: 'custom', path: ['SMS_SENDER_NAME'], message: 'accepted Nimba sender name required' });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.OTP_DEMO_ENABLED) ctx.addIssue({ code: 'custom', path: ['OTP_DEMO_ENABLED'], message: 'demo OTP must be disabled in production' });
    if (provider === 'console') ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: 'console SMS provider is not allowed in production' });
    if (env.CORS_ORIGINS.length === 0) ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'set explicit origins in production' });
    if (/^0+$/.test(env.FILE_ENCRYPTION_KEY)) ctx.addIssue({ code: 'custom', path: ['FILE_ENCRYPTION_KEY'], message: 'placeholder key' });
    const secrets = [env.JWT_ACCESS_SECRET, env.OTP_PEPPER, env.QR_SIGNING_SECRET, env.PAYMENT_WEBHOOK_SECRET];
    if (new Set(secrets).size !== secrets.length) ctx.addIssue({ code: 'custom', path: ['JWT_ACCESS_SECRET'], message: 'secrets must all differ' });
  });

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    // Never print values: only the variable names and the rule they break.
    throw new Error(`Invalid environment configuration:\n${lines}`);
  }
  const env = parsed.data;
  const docsEnabled = env.DOCS_ENABLED === undefined ? env.NODE_ENV !== 'production' : env.DOCS_ENABLED === 'true' || env.DOCS_ENABLED === '1';
  const SMS_PROVIDER = env.SMS_PROVIDER ?? (env.SMS_ENABLED ? 'nimba' : 'console');
  return Object.freeze({ ...env, SMS_PROVIDER, DOCS_ENABLED: docsEnabled, isProd: env.NODE_ENV === 'production' });
}

export const env = load();
