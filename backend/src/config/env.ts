/**
 * Environment configuration. All secrets and deployment-specific values come
 * from environment variables (or a local .env file in development) and are
 * validated once at startup — nothing is hard-coded (SRS 12.2).
 */
try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: rely on real environment variables (normal in production).
}

function str(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable ${name}`);
  }
  return v;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    throw new Error(`Environment variable ${name} must be an integer`);
  }
  return n;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

const nodeEnv = str('NODE_ENV', 'development');
const isProd = nodeEnv === 'production';

const jwtSecret = str('JWT_SECRET');
if (jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}

export const env = Object.freeze({
  nodeEnv,
  isProd,
  port: int('PORT', 3006),
  /** Public origin of the web frontend (used for CORS and links in emails). */
  appUrl: str('APP_URL', 'http://localhost:3005').replace(/\/$/, ''),
  timezone: str('APP_TIMEZONE', 'Asia/Dhaka'),
  trustProxy: bool('TRUST_PROXY', isProd),
  logJson: bool('LOG_JSON', isProd),

  db: {
    host: str('DB_HOST', 'localhost'),
    port: int('DB_PORT', 5432),
    user: str('DB_USER'),
    password: str('DB_PASSWORD'),
    name: str('DB_NAME'),
    ssl: bool('DB_SSL', false),
    poolSize: int('DB_POOL_SIZE', 20),
    /** Run pending migrations automatically when the API starts. */
    migrationsRun: bool('DB_MIGRATIONS_RUN', false),
  },

  auth: {
    jwtSecret,
    accessTtlMinutes: int('ACCESS_TOKEN_TTL_MIN', 10),
    refreshTtlDays: int('REFRESH_TOKEN_TTL_DAYS', 7),
    cookieSecure: bool('COOKIE_SECURE', isProd),
    cookieDomain: process.env.COOKIE_DOMAIN || undefined,
    bcryptRounds: int('BCRYPT_ROUNDS', 12),
    /** Sign-in attempts allowed per client IP per minute. */
    loginRateLimit: int('LOGIN_RATE_LIMIT', 10),
  },

  uploadDir: str('UPLOAD_DIR', './storage/evidence'),

  smtp: {
    host: process.env.SMTP_HOST || '',
    port: int('SMTP_PORT', 587),
    secure: bool('SMTP_SECURE', false),
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: str('SMTP_FROM', 'KPI System <no-reply@localhost>'),
  },

  jobsEnabled: bool('JOBS_ENABLED', true),
});

export type Env = typeof env;
