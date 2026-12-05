import { type OrderLimits, parseAppVersion } from '@mygronext/shared';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import {
  databaseUrlProblem,
  directUrlProblem,
  type FileReadable,
  fileReadable,
  isProduction,
  redisUrlProblem,
} from './prod-checks.js';
import { parseReviewCodeHash } from './auth/review-code.js';

const origins = z
  .string()
  .min(1)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((a) => a.length > 0, 'at least one origin');

/** An optional text key: empty or blank (as `.env.example` ships owner TODOs) counts as unset. */
const optionalText = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().min(1).optional(),
);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An exact origin (scheme://host[:port], nothing more), https only; http://localhost in dev/test. */
function originProblem(o: string, devOrTest: boolean): string | null {
  let u: URL;
  try {
    u = new URL(o);
  } catch {
    return `not a URL: ${o}`;
  }
  if (u.origin !== o) return `not an exact origin (no path, slash, query or credentials): ${o}`;
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && devOrTest && LOCAL_HOSTS.has(u.hostname)) return null;
  return `must use https: ${o}`;
}

/** A whole number of rupees, 1 to 10 crore; empty = the default. */
const rupees = (def: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(1).max(100_000_000).default(def),
  );

/** A pool size, 1 to 200; empty = 10. */
const poolMax = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.coerce.number().int().min(1).max(200).default(10),
);

const Env = z.object({
  NODE_ENV: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PORTAL_ORIGINS: origins,
  DATABASE_URL_API: z.string().min(1),
  DATABASE_URL_AUTH: z.string().min(1),
  /**
   * The revocation LISTEN (person-version cache) needs its own Postgres session: a direct URL,
   * never the transaction-pooling PgBouncer that DATABASE_URL_API/AUTH may point at
   * (docs/connection-pooler.md). Same role as DATABASE_URL_AUTH (portal_auth).
   */
  DATABASE_URL_AUTH_DIRECT: z.string().min(1),
  /**
   * Connections per API process in each request pool. 10 (the default) when the pools reach
   * Postgres directly; behind PgBouncer they are cheap client slots, and the compose files raise
   * them (docs/connection-pooler.md "Sizing").
   */
  DATABASE_POOL_MAX_API: poolMax,
  DATABASE_POOL_MAX_AUTH: poolMax,
  REDIS_URL: z.string().min(1),
  /** Header carrying the client IP behind the proxy (e.g. cf-connecting-ip). Required in production. */
  TRUST_PROXY_HEADER: optionalText,
  /** Edge header with the client's ISO country (e.g. cf-ipcountry). Required in production. */
  COUNTRY_HEADER: optionalText,
  /** Edge header with the client's city, for the device list (e.g. cf-ipcity). */
  CITY_HEADER: optionalText,
  TURNSTILE_MODE: z.enum(['cloudflare', 'fake']).default('cloudflare'),
  TURNSTILE_SECRET: optionalText,
  /**
   * Ruling 512: the read-only folder of signed app updates the offline publisher wrote
   * (scripts/ota-publish.ts), an absolute path. Unset: the update routes answer 404.
   */
  APP_UPDATES_DIR: optionalText,
  /** Task 12c: the only origin login-slide pictures may come from (unset: no server slides). */
  SLIDES_CDN_ORIGIN: optionalText,
  /** Ruling 58: while true, slide alt text may not promise ordering, carts, tracking or payment. */
  PILOT_READ_ONLY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('true'),
  ),
  /**
   * Ruling 92: the Deliveries page and `GET /v1/deliveries` (past facts only); Ruling 345: each
   * invoice in `GET /v1/documents` carries its dispatch details and delivery state. Off by
   * default. Allowed while PILOT_READ_ONLY is true (the owner's change of 23-11-2026, Ruling 345,
   * as for ordering on 22-11): still past facts only, never an expected date.
   */
  DELIVERIES_ENABLED: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Ruling 190: the message alert settings (`/v1/notifications/prefs`, `features.messages`). Off
   * by default; refused while PILOT_READ_ONLY is true (the pilot sends no message alerts).
   */
  NOTIFY_MESSAGES_ENABLED: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Ruling 193: the Meta webhook for STOP and START (`/v1/public/whatsapp`). All three or none;
   * refused while PILOT_READ_ONLY is true. The phone number id is the NOTIFICATION number's.
   */
  WA_WEBHOOK_APP_SECRET: optionalText,
  WA_WEBHOOK_VERIFY_TOKEN: optionalText,
  NOTIFY_WA_PHONE_NUMBER_ID: optionalText,
  /**
   * Ruling 225: the oldest app build the API still serves (plain x.y.z). An older
   * `X-App-Version`, or a bearer without the header, gets 426 app_upgrade_required. `0.0.0`
   * switches the check off (the ruling's undo).
   */
  MIN_APP_VERSION: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .default('0.1.0')
      .refine((v) => parseAppVersion(v) !== null, 'MIN_APP_VERSION must be a plain x.y.z version'),
  ),
  /**
   * Plan 13 (Ruling 260): the cart and order requests (`/v1/cart*`, `/v1/orders*`,
   * `features.ordering`). Off by default; every ordering route answers 404 while off. Allowed
   * while PILOT_READ_ONLY is true (the owner's change of 22-11-2026): the pilot still sends no
   * message alerts and takes no payment (deliveries: Ruling 345).
   */
  ORDERING_ENABLED: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Ruling 528 (owner 03-12-2026): the demo store (core.firm.demo) shows live partner prices and
   * can use the cart and place orders, like any firm. Off by default: every product is "price on
   * request" for it (Ruling 525).
   */
  DEMO_SHOW_PRICES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Ruling 445 (owner 26-11-2026, "no need to show bundle in app / web for prod"): bundles on
   * partner surfaces. Off by default: no bundle field, rail, filter, badge or banner leaves the
   * API, and a cart line goes as its plain item. The sync keeps storing bundles, so switching
   * it on later needs no backfill.
   */
  BUNDLES_ENABLED: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Plan 15 (Ruling 314): push on the app (bearer sessions) and on the web (cookie sessions). Off
   * by default; on only together with the worker's sender (the worker's heartbeat decides too).
   * No PILOT_READ_ONLY rule: push may be on in the pilot (Ruling 305).
   */
  PUSH_APP: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['off', 'on']).default('off')),
  PUSH_WEB: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['off', 'on']).default('off')),
  /** Ruling 252: one order may be worth at most this many rupees. */
  ORDER_MAX_VALUE_INR: rupees(1_000_000),
  /** Ruling 252: a firm's orders of one IST day may be worth at most this together. */
  ORDER_DAY_MAX_VALUE_INR: rupees(2_000_000),
  /**
   * Ruling 525 (owner 03-12-2026): the store reviewer's sign-in. Both or neither: the one
   * number (E.164, +91) and the scrypt hash of its fixed code (`review-code:hash`; never the
   * code). It works only while the owner's switch in Sales Connect is on (the contact feed).
   */
  REVIEW_LOGIN_PHONE: optionalText,
  REVIEW_LOGIN_CODE_HASH: optionalText,
  TURNSTILE_HOSTNAMES: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
});

/** Cloudflare's documented Turnstile test secrets (always pass, always fail, spent): never live. */
const TURNSTILE_TEST_SECRET = /^[0-9]x0+AA$/;

/** Every setting this service reads (the compose drift test checks them against the compose file). */
export const ENV_KEYS: readonly string[] = Object.keys(Env.shape);

/** An env key that looks like a login back door; its mere presence refuses start-up. */
const BYPASS_KEY = /BYPASS|FIXED_OTP|TEST_OTP|OTP_OVERRIDE/i;

export interface AppConfig {
  port: number;
  portalOrigins: string[];
  databaseUrlApi: string;
  databaseUrlAuth: string;
  /** Direct (never pooled) URL for the revocation LISTEN, role portal_auth. */
  databaseUrlAuthDirect: string;
  /** Client connections per process in the api and auth request pools. */
  poolMax: { api: number; auth: number };
  redisUrl: string;
  trustProxyHeader: string | undefined;
  countryHeader?: string;
  cityHeader?: string;
  turnstile: { mode: 'cloudflare' | 'fake'; secret?: string; hostnames: string[] };
  slides: { cdnOrigin: string | undefined; pilotReadOnly: boolean };
  /**
   * Ruling 92: deliveries are shown only when true (allowed in the read-only pilot since Ruling
   * 345). Ruling 190: the message alert settings likewise (still refused in the pilot).
   */
  demoShowPrices: boolean;
  features: { deliveries: boolean; messages: boolean; ordering: boolean; bundles: boolean };
  /** Plan 13: the order value limits and the confirmation threshold (Rulings 250, 252). */
  orders: OrderLimits;
  /**
   * Plan 15 (Ruling 314): the push settings; `allowFake` (development and test) lets a fake
   * heartbeat count as on.
   */
  push: { app: boolean; web: boolean; allowFake: boolean };
  /** Ruling 225: the oldest app version served; '0.0.0' = no check. */
  minAppVersion: string;
  /** Ruling 512: the read-only folder of signed app updates; absent = the update routes answer 404. */
  appUpdatesDir?: string;
  /**
   * Ruling 525: the store reviewer's number and code hash; absent = the feature is off. Even
   * when set, it works only while the Sales Connect switch is on (auth.review_login_open).
   */
  reviewLogin?: { phone: string; codeHash: string };
  /** Ruling 193: the Meta webhook; absent = the route answers 404. */
  whatsappWebhook?: { appSecret: string; verifyToken: string; phoneNumberId: string };
}

const WEBHOOK_KEYS = [
  'WA_WEBHOOK_APP_SECRET',
  'WA_WEBHOOK_VERIFY_TOKEN',
  'NOTIFY_WA_PHONE_NUMBER_ID',
] as const;

export function loadConfig(
  env: Record<string, string | undefined>,
  readable: FileReadable = fileReadable,
): AppConfig {
  const bypass = Object.keys(env).filter((k) => BYPASS_KEY.test(k));
  if (bypass.length > 0)
    throw new Error(`refusing to start: bypass-looking env key(s) present: ${bypass.join(', ')}`);
  const e = Env.superRefine((v, ctx) => {
    const devOrTest = !isProduction(v.NODE_ENV);
    const prod = !devOrTest;
    for (const o of v.PORTAL_ORIGINS) {
      const problem = originProblem(o, devOrTest);
      if (problem !== null)
        ctx.addIssue({ code: 'custom', path: ['PORTAL_ORIGINS'], message: problem });
    }
    const direct = directUrlProblem('DATABASE_URL_AUTH_DIRECT', v.DATABASE_URL_AUTH_DIRECT);
    if (direct !== null)
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL_AUTH_DIRECT'], message: direct });
    if (v.APP_UPDATES_DIR !== undefined && !isAbsolute(v.APP_UPDATES_DIR))
      ctx.addIssue({
        code: 'custom',
        path: ['APP_UPDATES_DIR'],
        message: 'APP_UPDATES_DIR must be an absolute path',
      });
    if (v.SLIDES_CDN_ORIGIN !== undefined) {
      // Pictures load in partners' browsers: https only, even in development.
      const problem = originProblem(v.SLIDES_CDN_ORIGIN, false);
      if (problem !== null)
        ctx.addIssue({ code: 'custom', path: ['SLIDES_CDN_ORIGIN'], message: problem });
    }
    if (v.ORDER_MAX_VALUE_INR > v.ORDER_DAY_MAX_VALUE_INR)
      ctx.addIssue({
        code: 'custom',
        path: ['ORDER_MAX_VALUE_INR'],
        message: 'ORDER_MAX_VALUE_INR may not be above ORDER_DAY_MAX_VALUE_INR',
      });
    if (v.NOTIFY_MESSAGES_ENABLED === 'true' && v.PILOT_READ_ONLY === 'true')
      ctx.addIssue({
        code: 'custom',
        path: ['NOTIFY_MESSAGES_ENABLED'],
        message: 'NOTIFY_MESSAGES_ENABLED is refused while PILOT_READ_ONLY is true',
      });
    const hooks = WEBHOOK_KEYS.filter((k) => v[k] !== undefined);
    if (hooks.length > 0) {
      if (v.PILOT_READ_ONLY === 'true')
        ctx.addIssue({
          code: 'custom',
          path: [hooks[0] ?? 'WA_WEBHOOK_APP_SECRET'],
          message: 'the WhatsApp webhook is refused while PILOT_READ_ONLY is true',
        });
      for (const k of WEBHOOK_KEYS)
        if (v[k] === undefined)
          ctx.addIssue({
            code: 'custom',
            path: [k],
            message: `${k} is required when the WhatsApp webhook is set`,
          });
      for (const k of ['WA_WEBHOOK_APP_SECRET', 'WA_WEBHOOK_VERIFY_TOKEN'] as const) {
        const value = v[k];
        if (value !== undefined && (value.length < 16 || /^(dev|test|change)/i.test(value)))
          ctx.addIssue({
            code: 'custom',
            path: [k],
            message: `${k} must be at least 16 characters and not a placeholder`,
          });
      }
      if (
        v.NOTIFY_WA_PHONE_NUMBER_ID !== undefined &&
        !/^\d{5,20}$/.test(v.NOTIFY_WA_PHONE_NUMBER_ID)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['NOTIFY_WA_PHONE_NUMBER_ID'],
          message: 'NOTIFY_WA_PHONE_NUMBER_ID must be the digits of a phone number id',
        });
    }
    // Ruling 525: both or neither; a half-set pair refuses to start (never a silent half-on).
    const phone = v.REVIEW_LOGIN_PHONE;
    const hash = v.REVIEW_LOGIN_CODE_HASH;
    if ((phone === undefined) !== (hash === undefined))
      ctx.addIssue({
        code: 'custom',
        path: [phone === undefined ? 'REVIEW_LOGIN_PHONE' : 'REVIEW_LOGIN_CODE_HASH'],
        message: 'REVIEW_LOGIN_PHONE and REVIEW_LOGIN_CODE_HASH must be set together',
      });
    if (phone !== undefined && !/^\+91[6-9]\d{9}$/.test(phone))
      ctx.addIssue({
        code: 'custom',
        path: ['REVIEW_LOGIN_PHONE'],
        message: 'REVIEW_LOGIN_PHONE must be one Indian mobile in E.164 (+91 and 10 digits)',
      });
    if (hash !== undefined && parseReviewCodeHash(hash) === null)
      ctx.addIssue({
        code: 'custom',
        path: ['REVIEW_LOGIN_CODE_HASH'],
        message: 'REVIEW_LOGIN_CODE_HASH must be the output of `review-code:hash` (scrypt:...)',
      });
    if (v.TURNSTILE_MODE === 'fake' && !devOrTest)
      ctx.addIssue({
        code: 'custom',
        path: ['TURNSTILE_MODE'],
        message: 'the fake Turnstile verifier is allowed only in development or test',
      });
    if (prod) {
      // Ruling 153: TLS with the private CA, the right role on each pool, no shipped passwords.
      for (const [key, url, role] of [
        ['DATABASE_URL_API', v.DATABASE_URL_API, 'portal_api'],
        ['DATABASE_URL_AUTH', v.DATABASE_URL_AUTH, 'portal_auth'],
        ['DATABASE_URL_AUTH_DIRECT', v.DATABASE_URL_AUTH_DIRECT, 'portal_auth'],
      ] as const) {
        const problem = databaseUrlProblem(key, url, role, readable);
        if (problem !== null) ctx.addIssue({ code: 'custom', path: [key], message: problem });
      }
      const redis = redisUrlProblem('REDIS_URL', v.REDIS_URL);
      if (redis !== null) ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: redis });
      if (v.TURNSTILE_SECRET !== undefined && TURNSTILE_TEST_SECRET.test(v.TURNSTILE_SECRET))
        ctx.addIssue({
          code: 'custom',
          path: ['TURNSTILE_SECRET'],
          message: "TURNSTILE_SECRET is one of Cloudflare's test secrets",
        });
      const required = [
        ['TRUST_PROXY_HEADER', v.TRUST_PROXY_HEADER],
        ['COUNTRY_HEADER', v.COUNTRY_HEADER],
      ] as const;
      for (const [key, value] of required)
        if (value === undefined)
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required in production`,
          });
    }
    // The Cloudflare verifier cannot work without these, in any environment: fail at start-up.
    if (v.TURNSTILE_MODE === 'cloudflare') {
      if (v.TURNSTILE_SECRET === undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['TURNSTILE_SECRET'],
          message: 'TURNSTILE_SECRET is required when TURNSTILE_MODE is cloudflare',
        });
      if (v.TURNSTILE_HOSTNAMES.length === 0)
        ctx.addIssue({
          code: 'custom',
          path: ['TURNSTILE_HOSTNAMES'],
          message: 'TURNSTILE_HOSTNAMES is required when TURNSTILE_MODE is cloudflare',
        });
    }
  }).parse(env);
  return {
    port: e.PORT,
    portalOrigins: e.PORTAL_ORIGINS,
    databaseUrlApi: e.DATABASE_URL_API,
    databaseUrlAuth: e.DATABASE_URL_AUTH,
    databaseUrlAuthDirect: e.DATABASE_URL_AUTH_DIRECT,
    poolMax: { api: e.DATABASE_POOL_MAX_API, auth: e.DATABASE_POOL_MAX_AUTH },
    redisUrl: e.REDIS_URL,
    trustProxyHeader: e.TRUST_PROXY_HEADER?.toLowerCase(),
    ...(e.COUNTRY_HEADER !== undefined && { countryHeader: e.COUNTRY_HEADER.toLowerCase() }),
    ...(e.CITY_HEADER !== undefined && { cityHeader: e.CITY_HEADER.toLowerCase() }),
    turnstile: {
      mode: e.TURNSTILE_MODE,
      secret: e.TURNSTILE_SECRET,
      hostnames: e.TURNSTILE_HOSTNAMES,
    },
    slides: { cdnOrigin: e.SLIDES_CDN_ORIGIN, pilotReadOnly: e.PILOT_READ_ONLY === 'true' },
    demoShowPrices: e.DEMO_SHOW_PRICES === 'true',
    features: {
      deliveries: e.DELIVERIES_ENABLED === 'true',
      messages: e.NOTIFY_MESSAGES_ENABLED === 'true',
      ordering: e.ORDERING_ENABLED === 'true',
      bundles: e.BUNDLES_ENABLED === 'true',
    },
    push: {
      app: e.PUSH_APP === 'on',
      web: e.PUSH_WEB === 'on',
      allowFake: !isProduction(e.NODE_ENV),
    },
    orders: {
      maxOrderInr: e.ORDER_MAX_VALUE_INR,
      maxDayInr: e.ORDER_DAY_MAX_VALUE_INR,
    },
    minAppVersion: e.MIN_APP_VERSION,
    ...(e.APP_UPDATES_DIR !== undefined && { appUpdatesDir: e.APP_UPDATES_DIR }),
    ...(e.REVIEW_LOGIN_PHONE !== undefined &&
      e.REVIEW_LOGIN_CODE_HASH !== undefined && {
        reviewLogin: { phone: e.REVIEW_LOGIN_PHONE, codeHash: e.REVIEW_LOGIN_CODE_HASH },
      }),
    ...(e.WA_WEBHOOK_APP_SECRET !== undefined &&
      e.WA_WEBHOOK_VERIFY_TOKEN !== undefined &&
      e.NOTIFY_WA_PHONE_NUMBER_ID !== undefined && {
        whatsappWebhook: {
          appSecret: e.WA_WEBHOOK_APP_SECRET,
          verifyToken: e.WA_WEBHOOK_VERIFY_TOKEN,
          phoneNumberId: e.NOTIFY_WA_PHONE_NUMBER_ID,
        },
      }),
  };
}

/**
 * Plan 5a: the problems loadConfig would refuse to start with, one line per problem as
 * `KEY: message`, never a value (`node dist/check-config.js`, the go-live checklist). Empty: fine.
 */
export function configProblems(
  env: Record<string, string | undefined>,
  readable: FileReadable = fileReadable,
): string[] {
  try {
    loadConfig(env, readable);
    return [];
  } catch (err) {
    if (err instanceof z.ZodError)
      return err.issues.map((i) => {
        const key = i.path.join('.') || '(env)';
        return i.message.startsWith(key) ? i.message : `${key}: ${i.message}`;
      });
    return [err instanceof Error ? err.message : 'invalid configuration'];
  }
}
