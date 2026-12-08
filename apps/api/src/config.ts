import {
  ATTEST_FIRST_APP_VERSION,
  type AttestMode,
  type OrderLimits,
  parseAppVersion,
} from '@mygronext/shared';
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
import {
  DEFAULT_TRUSTED_PROXY_CIDRS,
  parseCidr,
  trustedPeerFrom,
  type TrustedPeer,
} from './auth/request-context.js';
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
  /**
   * Comma-separated CIDRs (or single IPs) of the proxies whose TRUST_PROXY_HEADER, COUNTRY_HEADER
   * and CITY_HEADER are believed; a request from any other TCP peer has them ignored. Empty =
   * loopback, RFC 1918 and IPv6 loopback/ULA.
   */
  TRUSTED_PROXY_CIDRS: optionalText,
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
   * Ruling 531: there is no inbound WhatsApp endpoint. These two names are still read only so a
   * stale env file is refused at start (see the check below); they do nothing.
   */
  WA_WEBHOOK_APP_SECRET: optionalText,
  WA_WEBHOOK_VERIFY_TOKEN: optionalText,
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
   * Owner 08-12-2026: brand logins see the price on product cards and pages exactly as a store
   * does (the catalogue NLC, the same for every store). `false` takes every price off the brand
   * view at once (the app shows the no-price line), without touching stores.
   */
  BRAND_VIEW_PRICES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('true'),
  ),
  /**
   * "No outside visitors" alert: the API counts requests from outside the office network per
   * minute (audit.outside_traffic) so the worker can tell when the internet stops reaching us.
   * On by default; `false` stops the counting (the worker alert then never fires).
   */
  OUTSIDE_TRAFFIC_COUNT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('true'),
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
  /**
   * Ruling 533: app attestation for app sign-in (Apple App Attest, Google Play Integrity).
   * `off` (default): proofs are ignored, Turnstile for everyone. `observe`: a proof is verified
   * and logged, Turnstile still decides. `enforce`: a passing proof is enough; a failing one is
   * answered `attest_failed` and the app falls back to Turnstile. `off` is the kill switch.
   */
  ATTEST_MODE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'observe', 'enforce']).default('off'),
  ),
  /** `production` (default) refuses an iPhone key attested in Apple's development environment. */
  ATTEST_ENV: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['production', 'development']).default('production'),
  ),
  /** The oldest app version that is given an attestation challenge (older: Turnstile only). */
  ATTEST_MIN_APP_VERSION: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .default(ATTEST_FIRST_APP_VERSION)
      .refine(
        (v) => parseAppVersion(v) !== null,
        'ATTEST_MIN_APP_VERSION must be a plain x.y.z version',
      ),
  ),
  /** Apple Developer Team ID (10 characters); with APP_BUNDLE_ID it names the iPhone app. Unset: no iPhone attestation. */
  APPLE_TEAM_ID: optionalText,
  APP_BUNDLE_ID: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .regex(/^[A-Za-z0-9.-]{3,155}$/)
      .default('in.gronext.my'),
  ),
  ANDROID_PACKAGE: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .regex(/^[A-Za-z0-9._]{3,155}$/)
      .default('in.gronext.my'),
  ),
  /**
   * Play Integrity (both or neither; unset: no Android attestation): the SHA-256 of the Play app
   * signing certificate (hex, colons allowed), and the absolute path of the service-account JSON
   * key that may call decodeIntegrityToken (a mounted secret file, never in the repository).
   */
  PLAY_SIGNING_CERT_SHA256: optionalText,
  PLAY_INTEGRITY_SA_KEY_FILE: optionalText,
  /** The lowest Android versionCode whose Play Integrity verdict is accepted. */
  PLAY_MIN_VERSION_CODE: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(1).max(2_100_000_000).default(1),
  ),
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
  /** True when the TCP peer is a proxy whose edge headers are believed (TRUSTED_PROXY_CIDRS). */
  trustedPeer: TrustedPeer;
  countryHeader?: string;
  cityHeader?: string;
  turnstile: { mode: 'cloudflare' | 'fake'; secret?: string; hostnames: string[] };
  slides: { cdnOrigin: string | undefined; pilotReadOnly: boolean };
  /**
   * Ruling 92: deliveries are shown only when true (allowed in the read-only pilot since Ruling
   * 345). Ruling 190: the message alert settings likewise (still refused in the pilot).
   */
  demoShowPrices: boolean;
  features: {
    deliveries: boolean;
    messages: boolean;
    ordering: boolean;
    bundles: boolean;
    /** Owner 08-12-2026: BRAND_VIEW_PRICES. */
    brandPrices: boolean;
  };
  /** Plan 13: the order value limits and the confirmation threshold (Rulings 250, 252). */
  orders: OrderLimits;
  /**
   * Plan 15 (Ruling 314): the push settings; `allowFake` (development and test) lets a fake
   * heartbeat count as on.
   */
  push: { app: boolean; web: boolean; allowFake: boolean };
  /** Ruling 225: the oldest app version served; '0.0.0' = no check. */
  minAppVersion: string;
  /** Count requests from outside the office network (OUTSIDE_TRAFFIC_COUNT, default true). */
  outsideTrafficCount: boolean;
  /** Ruling 512: the read-only folder of signed app updates; absent = the update routes answer 404. */
  appUpdatesDir?: string;
  /**
   * Ruling 525: the store reviewer's number and code hash; absent = the feature is off. Even
   * when set, it works only while the Sales Connect switch is on (auth.review_login_open).
   */
  reviewLogin?: { phone: string; codeHash: string };
  /**
   * Ruling 533: app attestation. A platform whose settings are absent is treated as `off`
   * (its apps get no challenge and use Turnstile).
   */
  attest: {
    mode: AttestMode;
    env: 'production' | 'development';
    minAppVersion: string;
    /** `<Team ID>.<bundle id>`. */
    ios?: { appId: string };
    android?: {
      packageName: string;
      /** Lower-case hex, no colons. */
      certSha256Hex: string;
      keyFile: string;
      minVersionCode: number;
    };
  };
}

/** A certificate SHA-256 as Play Console shows it (hex, with or without colons) to plain hex. */
const certHex = (v: string): string => v.replace(/[:\s]/g, '').toLowerCase();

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
    for (const k of ['WA_WEBHOOK_APP_SECRET', 'WA_WEBHOOK_VERIFY_TOKEN'] as const)
      if (v[k] !== undefined)
        ctx.addIssue({
          code: 'custom',
          path: [k],
          message: `${k} is no longer used (Ruling 531: no WhatsApp webhook); remove it from the env file`,
        });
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
    // Ruling 533: each platform's settings are complete or absent; a mode other than off needs one.
    if (v.APPLE_TEAM_ID !== undefined && !/^[A-Z0-9]{10}$/.test(v.APPLE_TEAM_ID))
      ctx.addIssue({
        code: 'custom',
        path: ['APPLE_TEAM_ID'],
        message: 'APPLE_TEAM_ID must be the 10-character Apple Team ID',
      });
    const cert = v.PLAY_SIGNING_CERT_SHA256;
    const keyFile = v.PLAY_INTEGRITY_SA_KEY_FILE;
    if ((cert === undefined) !== (keyFile === undefined))
      ctx.addIssue({
        code: 'custom',
        path: [cert === undefined ? 'PLAY_SIGNING_CERT_SHA256' : 'PLAY_INTEGRITY_SA_KEY_FILE'],
        message: 'PLAY_SIGNING_CERT_SHA256 and PLAY_INTEGRITY_SA_KEY_FILE must be set together',
      });
    if (cert !== undefined && !/^[0-9a-f]{64}$/.test(certHex(cert)))
      ctx.addIssue({
        code: 'custom',
        path: ['PLAY_SIGNING_CERT_SHA256'],
        message: 'PLAY_SIGNING_CERT_SHA256 must be a SHA-256 in hex (64 digits, colons allowed)',
      });
    if (keyFile !== undefined && !isAbsolute(keyFile))
      ctx.addIssue({
        code: 'custom',
        path: ['PLAY_INTEGRITY_SA_KEY_FILE'],
        message: 'PLAY_INTEGRITY_SA_KEY_FILE must be an absolute path',
      });
    if (v.ATTEST_MODE !== 'off') {
      if (v.APPLE_TEAM_ID === undefined && cert === undefined && keyFile === undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['ATTEST_MODE'],
          message:
            'ATTEST_MODE is not off but neither APPLE_TEAM_ID nor the Play Integrity settings are set',
        });
      if (keyFile !== undefined && isAbsolute(keyFile) && !readable(keyFile))
        ctx.addIssue({
          code: 'custom',
          path: ['PLAY_INTEGRITY_SA_KEY_FILE'],
          message: 'PLAY_INTEGRITY_SA_KEY_FILE cannot be read',
        });
      if (v.ATTEST_ENV === 'development' && prod)
        ctx.addIssue({
          code: 'custom',
          path: ['ATTEST_ENV'],
          message: 'ATTEST_ENV=development is allowed only in development or test',
        });
    }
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
    if (v.TRUSTED_PROXY_CIDRS !== undefined) {
      const entries = v.TRUSTED_PROXY_CIDRS.split(',').map((x) => x.trim());
      const bad = entries.find((x) => parseCidr(x) === null);
      if (bad !== undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['TRUSTED_PROXY_CIDRS'],
          message: `not an IP or CIDR: ${bad === '' ? '(empty entry)' : bad}`,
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
    trustedPeer: trustedPeerFrom(e.TRUSTED_PROXY_CIDRS?.split(',') ?? DEFAULT_TRUSTED_PROXY_CIDRS),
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
      brandPrices: e.BRAND_VIEW_PRICES !== 'false',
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
    outsideTrafficCount: e.OUTSIDE_TRAFFIC_COUNT === 'true',
    attest: {
      mode: e.ATTEST_MODE,
      env: e.ATTEST_ENV,
      minAppVersion: e.ATTEST_MIN_APP_VERSION,
      ...(e.APPLE_TEAM_ID !== undefined && {
        ios: { appId: `${e.APPLE_TEAM_ID}.${e.APP_BUNDLE_ID}` },
      }),
      ...(e.PLAY_SIGNING_CERT_SHA256 !== undefined &&
        e.PLAY_INTEGRITY_SA_KEY_FILE !== undefined && {
          android: {
            packageName: e.ANDROID_PACKAGE,
            certSha256Hex: certHex(e.PLAY_SIGNING_CERT_SHA256),
            keyFile: e.PLAY_INTEGRITY_SA_KEY_FILE,
            minVersionCode: e.PLAY_MIN_VERSION_CODE,
          },
        }),
    },
    ...(e.APP_UPDATES_DIR !== undefined && { appUpdatesDir: e.APP_UPDATES_DIR }),
    ...(e.REVIEW_LOGIN_PHONE !== undefined &&
      e.REVIEW_LOGIN_CODE_HASH !== undefined && {
        reviewLogin: { phone: e.REVIEW_LOGIN_PHONE, codeHash: e.REVIEW_LOGIN_CODE_HASH },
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
