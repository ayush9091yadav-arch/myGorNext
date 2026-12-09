import { isIP } from 'node:net';
import { HP_CONTENT_HOSTS_DEFAULT } from '@mygronext/shared';
import { z } from 'zod';
import {
  databaseUrlProblem,
  directUrlProblem,
  type FileReadable,
  fileReadable,
  isProduction,
  passwordProblem,
  redisUrlProblem,
} from './prod-checks.js';
import { BUCKET as S3_BUCKET, REGION as S3_REGION, s3EndpointProblem } from './account/s3-rules.js';
import {
  MESSAGE_KINDS,
  NotificationKind,
  OTP_GLOBAL_DAILY_CAP,
  type MessageKind,
} from '@mygronext/shared';
import { parseKeys } from './provisioning/signature.js';
import { provisioningTlsProblems } from './provisioning/tls.js';
import { type PushConfig, pushConfigOf, pushProblems } from './notify/push-config.js';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

/** An optional text key: empty or blank (as `.env.example` ships owner TODOs) counts as unset. */
const optionalText = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().min(1).optional(),
);

/** A comma-separated list; empty means none. */
const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const E164 = /^\+[1-9]\d{9,14}$/;

const Env = z.object({
  NODE_ENV: optionalText,
  DATABASE_URL_SYNC: z.string().min(1),
  REDIS_URL: z.string().min(1),
  SYNC_HEALTH_PORT: z.coerce.number().int().min(1).max(65535),
  // Loopback only: the health endpoint is never reachable from another host.
  SYNC_HEALTH_HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  SAP_SQL_HOST: z.string().min(1),
  SAP_SQL_DB: z.string().min(1),
  SAP_SQL_USER: z.string().min(1),
  SAP_SQL_PASSWORD: z.string().min(1),
  SAP_SQL_TRUST_SERVER_CERT: bool,
  LOG_LEVEL: z.string().default('info'),
  // Providers: the real ones by default, so a missing setting can never fall back to a fake.
  OTP_SENDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['fake', 'whatsapp']).default('whatsapp'),
  ),
  MAILER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['fake', 'smtp']).default('smtp')),
  WA_PHONE_NUMBER_ID: optionalText,
  WA_ACCESS_TOKEN: optionalText,
  WA_API_VERSION: optionalText,
  WA_TEMPLATE_OTP: optionalText,
  WA_TEMPLATE_LOGIN_ALERT: optionalText,
  WA_TEMPLATE_PROVISIONING: optionalText,
  WA_TEMPLATE_SECURITY_ALERT: optionalText,
  WA_LANGUAGE: optionalText,
  SMTP_URL: optionalText,
  MAIL_FROM: optionalText,
  ALERT_MOBILES: list,
  ALERT_EMAILS: list,
  BACKOFFICE_PHONE: optionalText,
  /** Task 12c: the only origin login-slide pictures may come from (admin CLI slides:set). */
  SLIDES_CDN_ORIGIN: optionalText,
  /** Ruling 58: while true, slide alt text may not promise ordering, carts, tracking or payment. */
  PILOT_READ_ONLY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('true'),
  ),
  // Provisioning receiver: the core VM address, never published through Cloudflare.
  PROVISIONING_HOST: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().default('127.0.0.1'),
  ),
  PROVISIONING_PORT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(65535).default(4102),
  ),
  PROVISIONING_ALLOWED_IPS: list,
  PROVISIONING_KEYS: z.string().optional(),
  /** Staff read of one person's activity (Sales Connect Partner User > Activity): its own keys. */
  PARTNER_ACTIVITY_KEYS: optionalText,
  /** Optional https for the receiver: PEM certificate + private key files, both or neither. */
  PROVISIONING_TLS_CERT_FILE: optionalText,
  PROVISIONING_TLS_KEY_FILE: optionalText,
  PROVISIONING_DAILY_NEW_USERS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(0).default(10),
  ),
  PROVISIONING_DAILY_CONTACT_CHANGES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(0).default(3),
  ),
  /**
   * Owner 05-12-2026: hours a new Owner on a store that has users, an unblock or a contact change
   * waits before it applies. 0 = applies at once (the Credit Head's approval is the check).
   */
  PROVISIONING_HOLD_HOURS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(0).max(24).default(24),
  ),
  DIGEST_EMAILS: list,
  /**
   * Ruling 391: real login codes in 24 h before new-device sign-in pauses for everyone
   * (auth.login_control.otp_daily_cap, written at start). Alerts go out at 70 % and 90 %.
   */
  OTP_GLOBAL_DAILY_CAP: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(1_000_000).default(OTP_GLOBAL_DAILY_CAP),
  ),
  /**
   * "No outside visitors" alert: every 5 minutes, in business hours (IST), alerts once when no
   * request from outside the office network reached the API for the last window although some
   * did earlier the same day. `NO_VISITORS_ALERT=false` is the kill switch.
   */
  NO_VISITORS_ALERT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('true'),
  ),
  NO_VISITORS_WINDOW_MINUTES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(5).max(240).default(20),
  ),
  NO_VISITORS_HOURS_START: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(0).max(23).default(8),
  ),
  NO_VISITORS_HOURS_END: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(24).default(22),
  ),
  /**
   * Review 09-12: the certificate check (cert_watch, daily 09:00 IST): the name on the public
   * certificate (empty: the check is off), an address to connect to instead of the name (the
   * R440's LAN address, so the check needs no hairpin through the firewall) and the port.
   */
  CERT_WATCH_HOST: z.preprocess(
    (v) => (v === undefined ? 'my.gronext.in' : v),
    z.union([z.literal(''), z.string().regex(/^[a-z0-9.-]{1,253}$/)]),
  ),
  CERT_WATCH_ADDRESS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[A-Za-z0-9.:-]{1,253}$/)
      .optional(),
  ),
  CERT_WATCH_PORT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(65535).default(443),
  ),
  /** Account sync (plan 3): scheduled every 15 minutes only when explicitly true. */
  ACCOUNT_SYNC_ENABLED: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /**
   * Ruling 95: `incremental` (default) probes each firm and skips the full refresh of an
   * unchanged one (the first run of each IST day is always full); `full` refreshes every run.
   */
  ACCOUNT_SYNC_MODE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['incremental', 'full']).default('incremental'),
  ),
  /** Development/test only: read SAP account rows from `<dir>/<cardCode>.json` instead of SAP. */
  ACCOUNT_FIXTURE_DIR: optionalText,
  /**
   * Development/test only: invoice/credit note PDFs from a directory in Inkwell's S3 layout
   * (`manifest/<FY>/documents.csv` + the keys). Never together with PDF_SOURCE=s3.
   */
  PDF_SOURCE_DIR: optionalText,
  /**
   * Rulings 282-287: document PDFs from Inkwell's S3 bucket (`s3`) or not at all (`off`, the
   * default; documents then read "PDF not available yet"). docs/pdf-store-contract.md.
   */
  PDF_SOURCE: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['off', 's3']).default('off')),
  PDF_S3_BUCKET: optionalText,
  PDF_S3_REGION: optionalText,
  /** An S3-compatible origin (MinIO / on-prem); unset = AWS's regional endpoint. */
  PDF_S3_ENDPOINT: optionalText,
  PDF_S3_PATH_STYLE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
  /** The portal's own read-only key (Ruling 287): GetObject + ListBucket, never Put or Delete. */
  PDF_S3_ACCESS_KEY_ID: optionalText,
  PDF_S3_SECRET_ACCESS_KEY: optionalText,
  /** A private CA (PEM) for PDF_S3_ENDPOINT's certificate; only with an endpoint. */
  PDF_S3_CA_FILE: optionalText,
  /**
   * Delivery states (plan 4, Rulings 94 and 177): off (default), fixture (development/test:
   * `<DELIVERY_FIXTURE_DIR>/<card>.json`) or http (SC-3, docs/delivery-contract.md, its own
   * DELIVERY_FEED_KEYS). Synced after each firm's account sync. http is allowed while
   * PILOT_READ_ONLY is true (Ruling 345, owner 23-11-2026: delivery status on the invoice).
   */
  DELIVERY_SOURCE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fixture', 'http']).default('off'),
  ),
  DELIVERY_FIXTURE_DIR: optionalText,
  /** The SC-3 endpoint; https outside development/test. */
  DELIVERY_FEED_URL: optionalText,
  /** keyId:base64[,keyId:base64]: the feed's own keys, never a provisioning, catalogue or push key. */
  DELIVERY_FEED_KEYS: optionalText,
  /** Catalogue feed (plan 6): every 30 minutes plus once at start, unless off (the default). */
  CATALOGUE_SOURCE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fixture', 'http']).default('off'),
  ),
  /** Development/test only: `<dir>/feed.json` + `<dir>/photos/` instead of Sales Connect. */
  CATALOGUE_FIXTURE_DIR: optionalText,
  /** SC-2 endpoint (docs/catalogue-contract.md); https outside development/test. */
  CATALOGUE_FEED_URL: optionalText,
  /** keyId:base64[,keyId:base64]: the feed's own signing keys, never the provisioning key. */
  CATALOGUE_KEYS: optionalText,
  /** The only hosts photo URLs may name. */
  CATALOGUE_PHOTO_HOSTS: list,
  /** The only hosts HP product pictures, documents and videos may link to (default: HP's own). */
  HP_CONTENT_HOSTS: list,
  /**
   * SC-2 offers endpoint (docs/offers-contract.md, plan 7), signed with CATALOGUE_KEYS; https
   * outside development/test. With CATALOGUE_SOURCE=http and no OFFERS_FEED_URL, offers are off.
   * With CATALOGUE_SOURCE=fixture, offers come from `<CATALOGUE_FIXTURE_DIR>/offers.json`.
   */
  OFFERS_FEED_URL: optionalText,
  /**
   * Ruling 402: the Sales Connect pickup feed (branches, slots, cut-off, open dates), signed with
   * CATALOGUE_KEYS; https outside development/test. Absent with CATALOGUE_SOURCE=http: the API
   * books against the defaults. With CATALOGUE_SOURCE=fixture: `<dir>/pickup.json` when present.
   */
  PICKUP_FEED_URL: optionalText,
  /**
   * SC-6 team feed (docs/team-issues-contract.md, plan 9), signed with CATALOGUE_KEYS; https
   * outside development/test. With CATALOGUE_SOURCE=http and no TEAM_FEED_URL, the team feed is
   * off (every card shows the desks). With CATALOGUE_SOURCE=fixture it is
   * `<CATALOGUE_FIXTURE_DIR>/team.json`.
   */
  TEAM_FEED_URL: optionalText,
  /**
   * SC-2 affinity feed ("Frequently bought together", docs/affinity-contract.md), signed with
   * CATALOGUE_KEYS; https outside development/test. With CATALOGUE_SOURCE=http and no
   * AFFINITY_FEED_URL the section is off (no pairs). With CATALOGUE_SOURCE=fixture it is
   * `<CATALOGUE_FIXTURE_DIR>/affinity.json`.
   */
  AFFINITY_FEED_URL: optionalText,
  /**
   * SC-8 letters feed and file address (docs/letters-contract.md, Ruling 401), signed with
   * CATALOGUE_KEYS; https outside development/test; both or neither. With CATALOGUE_SOURCE=http
   * and neither, letters are off. With CATALOGUE_SOURCE=fixture they are
   * `<CATALOGUE_FIXTURE_DIR>/letters.json` and `letters/<sha256>`.
   */
  LETTERS_FEED_URL: optionalText,
  LETTER_FILE_URL: optionalText,
  /**
   * Letter read counts to Sales Connect (Ruling 401): off, fake (development/test) or http (its
   * own LETTER_READS_KEYS, never another channel's).
   */
  LETTER_READS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'http']).default('off'),
  ),
  LETTER_READS_URL: optionalText,
  LETTER_READS_KEYS: optionalText,
  /**
   * SC-9 announcements feed (docs/announcements-contract.md, Ruling 411), signed with
   * CATALOGUE_KEYS; https outside development/test. With CATALOGUE_SOURCE=http and no
   * ANNOUNCEMENTS_FEED_URL the bar is off. With CATALOGUE_SOURCE=fixture it is
   * `<CATALOGUE_FIXTURE_DIR>/announcements.json`.
   */
  ANNOUNCEMENTS_FEED_URL: optionalText,
  /**
   * The GroNext Schemes feed (docs/schemes-contract.md), signed with CATALOGUE_KEYS; https
   * outside development/test. With CATALOGUE_SOURCE=http and no SCHEMES_FEED_URL schemes are
   * off (the API answers empty, 404 for a scheme). With CATALOGUE_SOURCE=fixture it is
   * `<CATALOGUE_FIXTURE_DIR>/schemes.json` when present.
   */
  SCHEMES_FEED_URL: optionalText,
  /**
   * docs/notify-settings-contract.md: the broadcasts feed ("Send notification"), signed with
   * CATALOGUE_KEYS; https outside development/test. Absent with CATALOGUE_SOURCE=http: off. With
   * CATALOGUE_SOURCE=fixture it is `<CATALOGUE_FIXTURE_DIR>/broadcasts.json` when present.
   */
  BROADCASTS_FEED_URL: optionalText,
  /**
   * docs/notify-settings-contract.md: the notification settings feed ("myGroNext Settings"),
   * signed with CATALOGUE_KEYS; https outside development/test. Absent with CATALOGUE_SOURCE=http:
   * off. With CATALOGUE_SOURCE=fixture it is `<CATALOGUE_FIXTURE_DIR>/settings.json` when present.
   */
  SETTINGS_FEED_URL: optionalText,
  /**
   * Ruling 525: the Sales Connect contact feed (contact number, the store reviewer switch),
   * signed with CATALOGUE_KEYS; https outside development/test. With CATALOGUE_SOURCE=http and
   * no CONTACT_FEED_URL it is off (the reviewer sign-in then stays off). With
   * CATALOGUE_SOURCE=fixture it is `<CATALOGUE_FIXTURE_DIR>/contact.json` when present.
   */
  CONTACT_FEED_URL: optionalText,
  /**
   * "Report a problem" push to Sales Connect (plan 9): off (reports wait in the outbox), fake
   * (development/test: an in-memory receiver on `/dev/issues`) or http (SC-6, signed with its own
   * ISSUE_PUSH_KEYS). Production requires http.
   */
  ISSUE_PUSH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'http']).default('off'),
  ),
  /** The SC-6 issue receiver; https outside development/test. */
  ISSUE_PUSH_URL: optionalText,
  /** keyId:base64[,keyId:base64]: the push's own keys, never a provisioning or catalogue key. */
  ISSUE_PUSH_KEYS: optionalText,
  /**
   * Ruling 157: resolved partner reports are deleted this many days after they were resolved
   * (open and in-progress ones are never deleted). At least 30.
   */
  ISSUE_RETENTION_DAYS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(30).max(3650).default(730),
  ),
  /**
   * Ruling 398: usage events (analytics.event) are deleted this many months after they happened.
   * Default 24 (the privacy notice says 24 months); at least 1, at most 120.
   */
  USAGE_RETENTION_MONTHS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(120).default(24),
  ),
  /**
   * SC-7 order intake (plan 13, Ruling 261, docs/order-request-contract.md): off (order requests
   * wait in the outbox), fake (development/test: an in-memory Sales Connect on `/dev/orders`) or
   * http (signed with its own ORDER_KEYS). Production allows off or http; it must be http
   * whenever the API runs with ORDERING_ENABLED=true (the go-live checklist checks both VMs).
   */
  ORDER_PUSH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'http']).default('off'),
  ),
  /** The SC-7 receiver of order and change requests; https outside development/test. */
  ORDER_PUSH_URL: optionalText,
  /** The SC-7 order status endpoint (the pull, Ruling 256); https outside development/test. */
  ORDER_STATUS_URL: optionalText,
  /** keyId:base64[,keyId:base64]: SC-7's own keys, never another channel's (Ruling 155). */
  ORDER_KEYS: optionalText,
  /**
   * Ruling 405: "Help with this order", two sibling endpoints on the SC-7 keys. Both or neither;
   * without them (ORDER_PUSH http) requests for help wait in their outbox.
   */
  ORDER_ISSUE_PUSH_URL: optionalText,
  ORDER_ISSUE_STATUS_URL: optionalText,
  /**
   * Ruling 502: "Delete my account" (docs/account-deletion-contract.md): off (requests wait in
   * their outbox), fake (development/test: an in-memory Sales Connect, decided on `/dev/account-deletions`)
   * or http (its own ACCOUNT_DELETION_KEYS, never another channel's; both URLs https outside
   * development/test). The fake is refused in production.
   */
  ACCOUNT_DELETION: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'http']).default('off'),
  ),
  ACCOUNT_DELETION_PUSH_URL: optionalText,
  ACCOUNT_DELETION_STATUS_URL: optionalText,
  ACCOUNT_DELETION_KEYS: optionalText,
  /**
   * Message alerts for notifications (plan 10, Rulings 190-191): off (default), fake
   * (development/test: kept in memory and shown on `/dev/notifications`) or meta (the Cloud API
   * from the NOTIFICATION number, its own NOTIFY_WA_* settings). meta is refused while
   * PILOT_READ_ONLY is true: the read-only pilot sends no new message to partners.
   */
  NOTIFY_WHATSAPP: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'meta']).default('off'),
  ),
  NOTIFY_WA_PHONE_NUMBER_ID: optionalText,
  NOTIFY_WA_ACCESS_TOKEN: optionalText,
  NOTIFY_WA_API_VERSION: optionalText,
  NOTIFY_WA_LANGUAGE: optionalText,
  /** `kind:template,...` with every notification kind once (docs/notifications-contract.md). */
  NOTIFY_WA_TEMPLATES: optionalText,
  /**
   * Ruling 194: an e-mail copy of each message alert. Ruling 205: refused while PILOT_READ_ONLY
   * is true unless the mailer is the fake (development and test only).
   */
  NOTIFY_EMAIL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'on']).default('off'),
  ),
  /**
   * Plan 15 push (Rulings 305, 308, 328, 329): the app straight to FCM and APNs, the web by VAPID.
   * Off by default; fake only in development and test. Push may be on while PILOT_READ_ONLY is
   * true (Ruling 305), so no pilot rule refuses these.
   */
  NOTIFY_PUSH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'direct']).default('off'),
  ),
  FCM_SERVICE_ACCOUNT_FILE: optionalText,
  APNS_KEY_FILE: optionalText,
  APNS_KEY_ID: optionalText,
  APNS_TEAM_ID: optionalText,
  APNS_BUNDLE_ID: optionalText,
  APNS_ENV: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.enum(['production', 'sandbox']).optional(),
  ),
  WEB_PUSH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'fake', 'vapid']).default('off'),
  ),
  WEB_PUSH_VAPID_PUBLIC_KEY: optionalText,
  WEB_PUSH_VAPID_PRIVATE_KEY: optionalText,
  WEB_PUSH_SUBJECT: optionalText,
  /**
   * Let a feed through that keeps no item or under half of the last run's (the shrink guard
   * rejects it otherwise). Set only for a deliberate clear-out, then unset again.
   */
  CATALOGUE_ALLOW_SHRINK: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).default('false'),
  ),
});

/** Every setting this service reads (the compose drift test checks them against the compose file). */
export const ENV_KEYS: readonly string[] = Object.keys(Env.shape);

/**
 * The development provisioning key shipped in `.env.example` (key id `dev`) and used by
 * scripts/dev-seed.ts. Public, so production refuses it.
 */
export const DEV_PROVISIONING_KEY_B64 = 'bXlncm9uZXh0LWRldi1wcm92aXNpb25pbmcta2V5ISE=';

/** A plain lower-case DNS host name: no scheme, port, path or wildcard. */
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** An env key that looks like a login back door; its mere presence refuses start-up. */
const BYPASS_KEY = /BYPASS|FIXED_OTP|TEST_OTP|OTP_OVERRIDE/i;

const WA_KEYS = [
  'WA_PHONE_NUMBER_ID',
  'WA_ACCESS_TOKEN',
  'WA_API_VERSION',
  'WA_TEMPLATE_OTP',
  'WA_TEMPLATE_LOGIN_ALERT',
  'WA_TEMPLATE_PROVISIONING',
  'WA_TEMPLATE_SECURITY_ALERT',
  'WA_LANGUAGE',
] as const;

export interface WhatsAppConfig {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
  templates: {
    otp: string;
    login_alert: string;
    provisioning_notice: string;
    security_alert: string;
  };
  language: string;
}

const NOTIFY_WA_KEYS = [
  'NOTIFY_WA_PHONE_NUMBER_ID',
  'NOTIFY_WA_ACCESS_TOKEN',
  'NOTIFY_WA_API_VERSION',
  'NOTIFY_WA_LANGUAGE',
  'NOTIFY_WA_TEMPLATES',
] as const;

/**
 * NOTIFY_WA_TEMPLATES: `invoice:name,credit_note:name,...`, every kind exactly once, names as Meta
 * allows them (lower case, digits, underscores). Throws a message naming the problem, never a value.
 */
export function parseNotifyTemplates(text: string): Record<MessageKind, string> {
  const out: Partial<Record<MessageKind, string>> = {};
  for (const part of text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [kind = '', name = '', ...rest] = part.split(':');
    // Plan 13 (Ruling 259): an in-app-only kind (order) has no message, so no template.
    const k = NotificationKind.exclude([
      'order',
      'issue',
      'letter',
      'scheme',
      'broadcast',
    ]).safeParse(kind);
    if (!k.success || rest.length > 0 || !/^[a-z0-9_]{1,512}$/.test(name))
      throw new Error('NOTIFY_WA_TEMPLATES must be kind:template pairs');
    if (out[k.data] !== undefined) throw new Error('NOTIFY_WA_TEMPLATES names a kind twice');
    out[k.data] = name;
  }
  const missing = MESSAGE_KINDS.filter((k) => out[k] === undefined);
  if (missing.length > 0)
    throw new Error(`NOTIFY_WA_TEMPLATES has no template for ${missing.join(', ')}`);
  return out as Record<MessageKind, string>;
}

export type NotifyWhatsAppConfig =
  | { mode: 'off' }
  | { mode: 'fake' }
  | {
      mode: 'meta';
      phoneNumberId: string;
      accessToken: string;
      apiVersion: string;
      language: string;
      templates: Record<MessageKind, string>;
    };

export interface SyncConfig {
  nodeEnv: string | undefined;
  databaseUrl: string;
  redisUrl: string;
  healthHost: '127.0.0.1';
  healthPort: number;
  logLevel: string;
  sap: {
    host: string;
    database: string;
    user: string;
    password: string;
    trustServerCertificate: boolean;
  };
  otpSender: 'fake' | 'whatsapp';
  mailer: 'fake' | 'smtp';
  /** Set when otpSender is `whatsapp`. */
  whatsapp?: WhatsAppConfig;
  /** Set when mailer is `smtp`. */
  smtp?: { url: string; from: string };
  alertMobiles: string[];
  alertEmails: string[];
  /** The number partners call when a notice was not them; empty only outside production. */
  backofficePhone: string;
  provisioning: {
    host: string;
    port: number;
    allowedIps: string[];
    keys: Map<string, Buffer>;
    /** PARTNER_ACTIVITY_KEYS: the staff activity read (empty = the route answers 404). */
    activityKeys: Map<string, Buffer>;
    dailyNewUsers: number;
    dailyContactChanges: number;
    holdHours: number;
    /** https when both files are set (PROVISIONING_TLS_*); plain http when absent. */
    tls?: { certFile: string; keyFile: string };
  };
  /** Daily provisioning digest (security owner and business owner). */
  digestEmails: string[];
  /** Ruling 391: the global daily cap of real login codes (OTP_GLOBAL_DAILY_CAP, default 2000). */
  otpDailyCap: number;
  /** Review 09-12: the daily certificate check (CERT_WATCH_*); null when CERT_WATCH_HOST is empty. */
  certWatch: { host: string; port: number; address?: string } | null;
  /** "No outside visitors" alert (NO_VISITORS_*); see sync-worker/src/outside-traffic/watch.ts. */
  noVisitors: { enabled: boolean; windowMinutes: number; startHour: number; endHour: number };
  /** Login slides (Task 12c): the same rules as the API's public route. */
  slides: { cdnOrigin: string | undefined; pilotReadOnly: boolean };
  /**
   * Account sync: `fixtureDir` (development/test only) replaces SAP with fixture files;
   * `pdfSourceDir` (development/test only) or `pdfS3` (Rulings 282-287) is where document PDFs
   * are read from; neither: PDFs are not published.
   */
  accountSync: {
    enabled: boolean;
    /** ACCOUNT_SYNC_MODE (Ruling 95). */
    mode: 'incremental' | 'full';
    fixtureDir: string | undefined;
    pdfSourceDir?: string;
    pdfS3?: PdfS3Config;
  };
  /**
   * Catalogue feed (plan 6): `fixtureDir` with source `fixture` (development/test only),
   * `http` with source `http` (SC-2, signed).
   */
  catalogue: {
    source: 'off' | 'fixture' | 'http';
    fixtureDir?: string;
    http?: { url: string; keys: Map<string, Buffer>; photoHosts: string[] };
    /** HP_CONTENT_HOSTS: the hosts an item's HP picture, document and video links may name. */
    hpHosts: string[];
    /** CATALOGUE_ALLOW_SHRINK=true only: the shrink guard is off. */
    allowShrink?: true;
    /** Offers feed (plan 7): pulled right after each catalogue run; absent = off. */
    offers?: { url: string } | { fixtureDir: string };
    /** Pickup feed (Ruling 402): pulled right after each catalogue run; absent = off. */
    pickup?: { url: string } | { fixtureDir: string };
    /** SC-6 team feed (plan 9): every 15 minutes on its own; absent = off. */
    team?: { url: string } | { fixtureDir: string };
    /** SC-2 affinity feed: every 6 hours on its own; absent = off. */
    affinity?: { url: string } | { fixtureDir: string };
    /** SC-8 letters (Ruling 401): right after each offers run; absent = off. */
    letters?: { url: string; fileUrl: string } | { fixtureDir: string };
    /** SC-9 announcements (Ruling 411): every 5 minutes on its own; absent = off. */
    announcements?: { url: string } | { fixtureDir: string };
    /** GroNext Schemes: every 15 minutes on its own; absent = off. */
    schemes?: { url: string } | { fixtureDir: string };
    /** The broadcasts feed ("Send notification"): every 2 minutes on its own; absent = off. */
    broadcasts?: { url: string } | { fixtureDir: string };
    /** The notification settings feed ("myGroNext Settings"): every 5 minutes; absent = off. */
    settings?: { url: string } | { fixtureDir: string };
    /** Ruling 525: the contact feed, every 5 minutes on its own; absent = off. */
    contact?: { url: string } | { fixtureDir: string };
  };
  /** Letter read counts to Sales Connect (Ruling 401). */
  letterReads:
    { mode: 'off' } | { mode: 'fake' } | { mode: 'http'; url: string; keys: Map<string, Buffer> };
  /** "Report a problem" push (plan 9). */
  issuePush:
    { mode: 'off' } | { mode: 'fake' } | { mode: 'http'; url: string; keys: Map<string, Buffer> };
  /** Days a resolved partner report is kept (Ruling 157). */
  issueRetentionDays: number;
  /** Months a usage event is kept (Ruling 398). */
  usageRetentionMonths: number;
  /** SC-7 order intake (plan 13, Ruling 261): the push and the status pull. */
  orderPush:
    | { mode: 'off' }
    | { mode: 'fake' }
    | {
        mode: 'http';
        url: string;
        statusUrl: string;
        keys: Map<string, Buffer>;
        /** Ruling 405: the order help endpoints, when set (both). */
        issueUrls?: { push: string; status: string };
      };
  /** "Delete my account" push and status pull (Ruling 502). */
  accountDeletion:
    | { mode: 'off' }
    | { mode: 'fake' }
    | { mode: 'http'; pushUrl: string; statusUrl: string; keys: Map<string, Buffer> };
  /** Message alerts for notifications (plan 10, Rulings 190-194). */
  notify: { whatsapp: NotifyWhatsAppConfig; email: boolean };
  /** Push (plan 15, Rulings 328, 329, 308). */
  push: PushConfig;
  /** Delivery states (plan 4, Ruling 177). */
  deliveries:
    | { source: 'off' }
    | { source: 'fixture'; fixtureDir: string }
    | { source: 'http'; url: string; keys: Map<string, Buffer> };
}

/** PDF_SOURCE=s3 (Ruling 283). */
export interface PdfS3Config {
  bucket: string;
  region: string;
  endpoint?: string;
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  caFile?: string;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  readable: FileReadable = fileReadable,
): SyncConfig {
  const bypass = Object.keys(env).filter((k) => BYPASS_KEY.test(k));
  if (bypass.length > 0)
    throw new Error(`refusing to start: bypass-looking env key(s) present: ${bypass.join(', ')}`);
  const e = Env.superRefine((v, ctx) => {
    const devOrTest = !isProduction(v.NODE_ENV);
    const prod = !devOrTest;
    const issue = (key: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message });
    // The worker LISTENs (otp_send) and takes session advisory locks: never through PgBouncer.
    const direct = directUrlProblem('DATABASE_URL_SYNC', v.DATABASE_URL_SYNC);
    if (direct !== null) issue('DATABASE_URL_SYNC', direct);
    if (prod) {
      // Ruling 153: TLS with the private CA, the sync role, no shipped passwords.
      const db = databaseUrlProblem(
        'DATABASE_URL_SYNC',
        v.DATABASE_URL_SYNC,
        'portal_sync',
        readable,
      );
      if (db !== null) issue('DATABASE_URL_SYNC', db);
      const redis = redisUrlProblem('REDIS_URL', v.REDIS_URL);
      if (redis !== null) issue('REDIS_URL', redis);
      // Ruling 154: the local placeholder SAP host (`*.invalid`) and dummy logins never go live.
      if (/\.invalid$/i.test(v.SAP_SQL_HOST) || v.SAP_SQL_HOST.includes('example'))
        issue('SAP_SQL_HOST', 'SAP_SQL_HOST is a placeholder host');
      if (['none', 'x', 'sa'].includes(v.SAP_SQL_USER.toLowerCase()))
        issue('SAP_SQL_USER', 'SAP_SQL_USER is a placeholder or the sa login');
      if (v.SAP_SQL_PASSWORD.length < 8 || v.SAP_SQL_PASSWORD.toLowerCase() === 'none')
        issue('SAP_SQL_PASSWORD', 'SAP_SQL_PASSWORD is a placeholder');
      if (v.BACKOFFICE_PHONE !== undefined && !E164.test(v.BACKOFFICE_PHONE))
        issue('BACKOFFICE_PHONE', 'BACKOFFICE_PHONE must be E.164 (+91...)');
      if (v.ALERT_MOBILES.some((m) => m.startsWith('+9100')))
        issue('ALERT_MOBILES', 'ALERT_MOBILES holds a synthetic +9100 number');
      if (v.BACKOFFICE_PHONE?.startsWith('+9100') === true)
        issue('BACKOFFICE_PHONE', 'BACKOFFICE_PHONE is a synthetic +9100 number');
    }
    if (v.OTP_SENDER === 'fake' && !devOrTest)
      issue('OTP_SENDER', 'the fake WhatsApp sender is allowed only in development or test');
    if (v.MAILER === 'fake' && !devOrTest)
      issue('MAILER', 'the fake mailer is allowed only in development or test');
    if (v.ACCOUNT_FIXTURE_DIR !== undefined && !devOrTest)
      issue('ACCOUNT_FIXTURE_DIR', 'ACCOUNT_FIXTURE_DIR is allowed only in development or test');
    if (v.PDF_SOURCE_DIR !== undefined && !devOrTest)
      issue('PDF_SOURCE_DIR', 'PDF_SOURCE_DIR is allowed only in development or test');
    // Rulings 283-284: the S3 PDF source.
    const s3Keys = [
      'PDF_S3_BUCKET',
      'PDF_S3_REGION',
      'PDF_S3_ENDPOINT',
      'PDF_S3_ACCESS_KEY_ID',
      'PDF_S3_SECRET_ACCESS_KEY',
      'PDF_S3_CA_FILE',
    ] as const;
    if (v.PDF_SOURCE !== 's3') {
      for (const key of s3Keys)
        if (v[key] !== undefined) issue(key, `${key} is used only when PDF_SOURCE is s3`);
    } else {
      if (v.PDF_SOURCE_DIR !== undefined)
        issue('PDF_SOURCE_DIR', 'PDF_SOURCE_DIR and PDF_SOURCE=s3 are never set together');
      for (const key of [
        'PDF_S3_BUCKET',
        'PDF_S3_REGION',
        'PDF_S3_ACCESS_KEY_ID',
        'PDF_S3_SECRET_ACCESS_KEY',
      ] as const)
        if (v[key] === undefined) issue(key, `${key} is required when PDF_SOURCE is s3`);
      if (v.PDF_S3_BUCKET !== undefined && !S3_BUCKET.test(v.PDF_S3_BUCKET))
        issue('PDF_S3_BUCKET', 'PDF_S3_BUCKET must be a lower-case bucket name without dots');
      if (v.PDF_S3_REGION !== undefined && !S3_REGION.test(v.PDF_S3_REGION))
        issue('PDF_S3_REGION', 'PDF_S3_REGION must be a region name such as ap-south-1');
      if (v.PDF_S3_ENDPOINT !== undefined) {
        const p = s3EndpointProblem(v.PDF_S3_ENDPOINT, v.NODE_ENV);
        if (p !== null) issue('PDF_S3_ENDPOINT', p);
      }
      if (v.PDF_S3_CA_FILE !== undefined) {
        if (v.PDF_S3_ENDPOINT === undefined)
          issue('PDF_S3_CA_FILE', 'PDF_S3_CA_FILE is used only with PDF_S3_ENDPOINT');
        else if (!readable(v.PDF_S3_CA_FILE))
          issue('PDF_S3_CA_FILE', 'PDF_S3_CA_FILE: the file cannot be read');
      }
      if (prod && v.PDF_S3_SECRET_ACCESS_KEY !== undefined) {
        const p = passwordProblem('PDF_S3_SECRET_ACCESS_KEY', v.PDF_S3_SECRET_ACCESS_KEY);
        if (p !== null) issue('PDF_S3_SECRET_ACCESS_KEY', p);
      }
    }
    if (v.CATALOGUE_FIXTURE_DIR !== undefined && !devOrTest)
      issue(
        'CATALOGUE_FIXTURE_DIR',
        'CATALOGUE_FIXTURE_DIR is allowed only in development or test',
      );
    if (v.CATALOGUE_SOURCE === 'fixture') {
      if (!devOrTest)
        issue('CATALOGUE_SOURCE', 'the fixture catalogue is allowed only in development or test');
      if (v.CATALOGUE_FIXTURE_DIR === undefined)
        issue(
          'CATALOGUE_FIXTURE_DIR',
          'CATALOGUE_FIXTURE_DIR is required when CATALOGUE_SOURCE is fixture',
        );
    }
    let catalogueKeys = new Map<string, Buffer>();
    let issuePushKeys = new Map<string, Buffer>();
    let orderKeys = new Map<string, Buffer>();
    let deliveryKeys = new Map<string, Buffer>();
    if (v.DELIVERY_FIXTURE_DIR !== undefined && !devOrTest)
      issue('DELIVERY_FIXTURE_DIR', 'DELIVERY_FIXTURE_DIR is allowed only in development or test');
    if (v.DELIVERY_SOURCE === 'fixture') {
      if (!devOrTest)
        issue(
          'DELIVERY_SOURCE',
          'the fixture delivery source is allowed only in development or test',
        );
      if (v.DELIVERY_FIXTURE_DIR === undefined)
        issue(
          'DELIVERY_FIXTURE_DIR',
          'DELIVERY_FIXTURE_DIR is required when DELIVERY_SOURCE is fixture',
        );
    }
    if (v.DELIVERY_SOURCE !== 'http')
      for (const key of ['DELIVERY_FEED_URL', 'DELIVERY_FEED_KEYS'] as const)
        if (v[key] !== undefined) issue(key, `${key} is used only when DELIVERY_SOURCE is http`);
    if (v.DELIVERY_SOURCE === 'http') {
      let url: URL | undefined;
      try {
        url = new URL(v.DELIVERY_FEED_URL ?? '');
      } catch {
        url = undefined;
      }
      if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('DELIVERY_FEED_URL', 'DELIVERY_FEED_URL is required when DELIVERY_SOURCE is http');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('DELIVERY_FEED_URL', 'DELIVERY_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('DELIVERY_FEED_URL', 'DELIVERY_FEED_URL must not carry credentials');
      try {
        deliveryKeys = parseKeys(v.DELIVERY_FEED_KEYS ?? '', 'DELIVERY_FEED_KEYS');
      } catch (err) {
        issue('DELIVERY_FEED_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (deliveryKeys.size === 0)
        issue('DELIVERY_FEED_KEYS', 'DELIVERY_FEED_KEYS is required when DELIVERY_SOURCE is http');
    }
    for (const h of v.HP_CONTENT_HOSTS)
      if (!HOST_NAME.test(h))
        issue('HP_CONTENT_HOSTS', 'HP_CONTENT_HOSTS must be plain lower-case host names');
    if (v.CATALOGUE_SOURCE === 'http') {
      let url: URL | undefined;
      try {
        url = new URL(v.CATALOGUE_FEED_URL ?? '');
      } catch {
        url = undefined;
      }
      if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('CATALOGUE_FEED_URL', 'CATALOGUE_FEED_URL is required when CATALOGUE_SOURCE is http');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('CATALOGUE_FEED_URL', 'CATALOGUE_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('CATALOGUE_FEED_URL', 'CATALOGUE_FEED_URL must not carry credentials');
      try {
        catalogueKeys = parseKeys(v.CATALOGUE_KEYS ?? '', 'CATALOGUE_KEYS');
      } catch (err) {
        issue('CATALOGUE_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (catalogueKeys.size === 0)
        issue('CATALOGUE_KEYS', 'CATALOGUE_KEYS is required when CATALOGUE_SOURCE is http');
      if (v.CATALOGUE_PHOTO_HOSTS.length === 0)
        issue(
          'CATALOGUE_PHOTO_HOSTS',
          'CATALOGUE_PHOTO_HOSTS is required when CATALOGUE_SOURCE is http',
        );
      for (const h of v.CATALOGUE_PHOTO_HOSTS)
        if (!HOST_NAME.test(h))
          issue(
            'CATALOGUE_PHOTO_HOSTS',
            'CATALOGUE_PHOTO_HOSTS must be plain lower-case host names',
          );
    }
    if (v.OFFERS_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.OFFERS_FEED_URL);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue('OFFERS_FEED_URL', 'OFFERS_FEED_URL is used only when CATALOGUE_SOURCE is http');
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('OFFERS_FEED_URL', 'OFFERS_FEED_URL must be a URL');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('OFFERS_FEED_URL', 'OFFERS_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('OFFERS_FEED_URL', 'OFFERS_FEED_URL must not carry credentials');
    }
    if (v.ANNOUNCEMENTS_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.ANNOUNCEMENTS_FEED_URL);
      } catch {
        url = undefined;
      }
      const K = 'ANNOUNCEMENTS_FEED_URL';
      if (v.CATALOGUE_SOURCE !== 'http')
        issue(K, `${K} is used only when CATALOGUE_SOURCE is http`);
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue(K, `${K} must be a URL`);
      else if (url.protocol !== 'https:' && !devOrTest) issue(K, `${K} must be https`);
      else if (url.username !== '' || url.password !== '')
        issue(K, `${K} must not carry credentials`);
    }
    for (const K of ['SCHEMES_FEED_URL', 'SETTINGS_FEED_URL', 'BROADCASTS_FEED_URL'] as const) {
      const raw = v[K];
      if (raw === undefined) continue;
      let url: URL | undefined;
      try {
        url = new URL(raw);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue(K, `${K} is used only when CATALOGUE_SOURCE is http`);
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue(K, `${K} must be a URL`);
      else if (url.protocol !== 'https:' && !devOrTest) issue(K, `${K} must be https`);
      else if (url.username !== '' || url.password !== '')
        issue(K, `${K} must not carry credentials`);
    }
    if (v.CONTACT_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.CONTACT_FEED_URL);
      } catch {
        url = undefined;
      }
      const K = 'CONTACT_FEED_URL';
      if (v.CATALOGUE_SOURCE !== 'http')
        issue(K, `${K} is used only when CATALOGUE_SOURCE is http`);
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue(K, `${K} must be a URL`);
      else if (url.protocol !== 'https:' && !devOrTest) issue(K, `${K} must be https`);
      else if (url.username !== '' || url.password !== '')
        issue(K, `${K} must not carry credentials`);
    }
    if (v.PICKUP_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.PICKUP_FEED_URL);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue('PICKUP_FEED_URL', 'PICKUP_FEED_URL is used only when CATALOGUE_SOURCE is http');
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('PICKUP_FEED_URL', 'PICKUP_FEED_URL must be a URL');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('PICKUP_FEED_URL', 'PICKUP_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('PICKUP_FEED_URL', 'PICKUP_FEED_URL must not carry credentials');
    }
    if (v.TEAM_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.TEAM_FEED_URL);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue('TEAM_FEED_URL', 'TEAM_FEED_URL is used only when CATALOGUE_SOURCE is http');
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('TEAM_FEED_URL', 'TEAM_FEED_URL must be a URL');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('TEAM_FEED_URL', 'TEAM_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('TEAM_FEED_URL', 'TEAM_FEED_URL must not carry credentials');
    }
    for (const key of ['LETTERS_FEED_URL', 'LETTER_FILE_URL'] as const) {
      const raw = v[key];
      if (raw === undefined) continue;
      let url: URL | undefined;
      try {
        url = new URL(raw);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue(key, `${key} is used only when CATALOGUE_SOURCE is http`);
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue(key, `${key} must be a URL`);
      else if (url.protocol !== 'https:' && !devOrTest) issue(key, `${key} must be https`);
      else if (url.username !== '' || url.password !== '')
        issue(key, `${key} must not carry credentials`);
    }
    if ((v.LETTERS_FEED_URL === undefined) !== (v.LETTER_FILE_URL === undefined))
      issue('LETTER_FILE_URL', 'LETTERS_FEED_URL and LETTER_FILE_URL are set together');
    let letterReadsKeys = new Map<string, Buffer>();
    if (v.LETTER_READS === 'fake' && !devOrTest)
      issue(
        'LETTER_READS',
        'the fake letter reads receiver is allowed only in development or test',
      );
    if (v.LETTER_READS === 'http') {
      let url: URL | undefined;
      try {
        url = new URL(v.LETTER_READS_URL ?? '');
      } catch {
        url = undefined;
      }
      if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('LETTER_READS_URL', 'LETTER_READS_URL is required when LETTER_READS is http');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('LETTER_READS_URL', 'LETTER_READS_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('LETTER_READS_URL', 'LETTER_READS_URL must not carry credentials');
      try {
        letterReadsKeys = parseKeys(v.LETTER_READS_KEYS ?? '', 'LETTER_READS_KEYS');
      } catch (err) {
        issue('LETTER_READS_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (letterReadsKeys.size === 0)
        issue('LETTER_READS_KEYS', 'LETTER_READS_KEYS is required when LETTER_READS is http');
    }
    if (v.AFFINITY_FEED_URL !== undefined) {
      let url: URL | undefined;
      try {
        url = new URL(v.AFFINITY_FEED_URL);
      } catch {
        url = undefined;
      }
      if (v.CATALOGUE_SOURCE !== 'http')
        issue('AFFINITY_FEED_URL', 'AFFINITY_FEED_URL is used only when CATALOGUE_SOURCE is http');
      else if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('AFFINITY_FEED_URL', 'AFFINITY_FEED_URL must be a URL');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('AFFINITY_FEED_URL', 'AFFINITY_FEED_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('AFFINITY_FEED_URL', 'AFFINITY_FEED_URL must not carry credentials');
    }
    if (v.ISSUE_PUSH === 'fake' && !devOrTest)
      issue('ISSUE_PUSH', 'the fake issue receiver is allowed only in development or test');
    if (prod && v.ISSUE_PUSH !== 'http')
      issue('ISSUE_PUSH', 'ISSUE_PUSH must be http in production');
    if (v.ISSUE_PUSH === 'http') {
      let url: URL | undefined;
      try {
        url = new URL(v.ISSUE_PUSH_URL ?? '');
      } catch {
        url = undefined;
      }
      if (url === undefined || !['https:', 'http:'].includes(url.protocol))
        issue('ISSUE_PUSH_URL', 'ISSUE_PUSH_URL is required when ISSUE_PUSH is http');
      else if (url.protocol !== 'https:' && !devOrTest)
        issue('ISSUE_PUSH_URL', 'ISSUE_PUSH_URL must be https');
      else if (url.username !== '' || url.password !== '')
        issue('ISSUE_PUSH_URL', 'ISSUE_PUSH_URL must not carry credentials');
      let pushKeys = new Map<string, Buffer>();
      try {
        pushKeys = parseKeys(v.ISSUE_PUSH_KEYS ?? '', 'ISSUE_PUSH_KEYS');
      } catch (err) {
        issue('ISSUE_PUSH_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (pushKeys.size === 0)
        issue('ISSUE_PUSH_KEYS', 'ISSUE_PUSH_KEYS is required when ISSUE_PUSH is http');
      issuePushKeys = pushKeys;
    }
    // Plan 13 (Ruling 261): SC-7 order intake, its own two URLs and its own keys.
    if (v.ORDER_PUSH === 'fake' && !devOrTest)
      issue('ORDER_PUSH', 'the fake order receiver is allowed only in development or test');
    if (v.ORDER_PUSH !== 'http')
      for (const key of [
        'ORDER_PUSH_URL',
        'ORDER_STATUS_URL',
        'ORDER_KEYS',
        'ORDER_ISSUE_PUSH_URL',
        'ORDER_ISSUE_STATUS_URL',
      ] as const)
        if (v[key] !== undefined) issue(key, `${key} is used only when ORDER_PUSH is http`);
    if (
      v.ORDER_PUSH === 'http' &&
      (v.ORDER_ISSUE_PUSH_URL === undefined) !== (v.ORDER_ISSUE_STATUS_URL === undefined)
    )
      issue(
        'ORDER_ISSUE_PUSH_URL',
        'set both ORDER_ISSUE_PUSH_URL and ORDER_ISSUE_STATUS_URL, or neither',
      );
    if (v.ORDER_PUSH === 'http') {
      const issueUrls =
        v.ORDER_ISSUE_PUSH_URL === undefined
          ? []
          : (['ORDER_ISSUE_PUSH_URL', 'ORDER_ISSUE_STATUS_URL'] as const);
      for (const key of ['ORDER_PUSH_URL', 'ORDER_STATUS_URL', ...issueUrls] as const) {
        let url: URL | undefined;
        try {
          url = new URL(v[key] ?? '');
        } catch {
          url = undefined;
        }
        if (url === undefined || !['https:', 'http:'].includes(url.protocol))
          issue(key, `${key} is required when ORDER_PUSH is http`);
        else if (url.protocol !== 'https:' && !devOrTest) issue(key, `${key} must be https`);
        else if (url.username !== '' || url.password !== '')
          issue(key, `${key} must not carry credentials`);
      }
      try {
        orderKeys = parseKeys(v.ORDER_KEYS ?? '', 'ORDER_KEYS');
      } catch (err) {
        issue('ORDER_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (orderKeys.size === 0)
        issue('ORDER_KEYS', 'ORDER_KEYS is required when ORDER_PUSH is http');
    }
    // Ruling 502: "Delete my account", its own two URLs and its own keys.
    let accountDeletionKeys = new Map<string, Buffer>();
    if (v.ACCOUNT_DELETION === 'fake' && !devOrTest)
      issue(
        'ACCOUNT_DELETION',
        'the fake account deletion receiver is allowed only in development or test',
      );
    if (v.ACCOUNT_DELETION !== 'http')
      for (const key of [
        'ACCOUNT_DELETION_PUSH_URL',
        'ACCOUNT_DELETION_STATUS_URL',
        'ACCOUNT_DELETION_KEYS',
      ] as const)
        if (v[key] !== undefined) issue(key, `${key} is used only when ACCOUNT_DELETION is http`);
    if (v.ACCOUNT_DELETION === 'http') {
      for (const key of ['ACCOUNT_DELETION_PUSH_URL', 'ACCOUNT_DELETION_STATUS_URL'] as const) {
        let url: URL | undefined;
        try {
          url = new URL(v[key] ?? '');
        } catch {
          url = undefined;
        }
        if (url === undefined || !['https:', 'http:'].includes(url.protocol))
          issue(key, `${key} is required when ACCOUNT_DELETION is http`);
        else if (url.protocol !== 'https:' && !devOrTest) issue(key, `${key} must be https`);
        else if (url.username !== '' || url.password !== '')
          issue(key, `${key} must not carry credentials`);
      }
      try {
        accountDeletionKeys = parseKeys(v.ACCOUNT_DELETION_KEYS ?? '', 'ACCOUNT_DELETION_KEYS');
      } catch (err) {
        issue('ACCOUNT_DELETION_KEYS', err instanceof Error ? err.message : 'invalid');
      }
      if (accountDeletionKeys.size === 0)
        issue(
          'ACCOUNT_DELETION_KEYS',
          'ACCOUNT_DELETION_KEYS is required when ACCOUNT_DELETION is http',
        );
    }
    // Plan 10 (Rulings 190, 191, 194): message alerts.
    if (v.NOTIFY_WHATSAPP === 'fake' && !devOrTest)
      issue(
        'NOTIFY_WHATSAPP',
        'the fake notification sender is allowed only in development or test',
      );
    if (v.NOTIFY_WHATSAPP !== 'meta')
      for (const key of NOTIFY_WA_KEYS)
        if (v[key] !== undefined) issue(key, `${key} is used only when NOTIFY_WHATSAPP is meta`);
    if (v.NOTIFY_WHATSAPP === 'meta') {
      if (v.PILOT_READ_ONLY === 'true')
        issue('NOTIFY_WHATSAPP', 'NOTIFY_WHATSAPP=meta is refused while PILOT_READ_ONLY is true');
      for (const key of NOTIFY_WA_KEYS)
        if (v[key] === undefined) issue(key, `${key} is required when NOTIFY_WHATSAPP is meta`);
      if (v.NOTIFY_WA_TEMPLATES !== undefined)
        try {
          parseNotifyTemplates(v.NOTIFY_WA_TEMPLATES);
        } catch (err) {
          issue('NOTIFY_WA_TEMPLATES', err instanceof Error ? err.message : 'invalid');
        }
      // Ruling 206: these three are put into the Cloud API address and body as they are, so
      // each must be exactly what Meta uses: nothing that could change the path of the request.
      for (const [key, shape, what] of [
        ['NOTIFY_WA_PHONE_NUMBER_ID', /^\d{5,20}$/, 'the digits of a phone number id'],
        ['NOTIFY_WA_API_VERSION', /^v\d{1,2}\.\d{1,2}$/, 'a Graph API version such as v21.0'],
        ['NOTIFY_WA_LANGUAGE', /^[a-z]{2,3}(_[A-Z]{2})?$/, 'a language code such as en or en_US'],
      ] as const) {
        const value = v[key];
        if (value !== undefined && !shape.test(value)) issue(key, `${key} must be ${what}`);
      }
      if (
        v.NOTIFY_WA_PHONE_NUMBER_ID !== undefined &&
        v.NOTIFY_WA_PHONE_NUMBER_ID === v.WA_PHONE_NUMBER_ID
      )
        issue(
          'NOTIFY_WA_PHONE_NUMBER_ID',
          'NOTIFY_WA_PHONE_NUMBER_ID must be the notification number, not the OTP number',
        );
    }
    // Ruling 205: while the pilot runs the copy may go to the fake mailer only (which exists only
    // in development and test), in every environment, as NOTIFY_WHATSAPP=meta is refused.
    if (v.NOTIFY_EMAIL === 'on' && v.PILOT_READ_ONLY === 'true' && v.MAILER !== 'fake')
      issue(
        'NOTIFY_EMAIL',
        'NOTIFY_EMAIL=on is refused while PILOT_READ_ONLY is true (only the fake mailer may carry it)',
      );
    // Plan 15 push (Ruling 305: no PILOT_READ_ONLY rule).
    for (const [key, message] of pushProblems(v, devOrTest)) issue(key, message);
    if (v.NO_VISITORS_HOURS_END <= v.NO_VISITORS_HOURS_START)
      issue(
        'NO_VISITORS_HOURS_END',
        'NO_VISITORS_HOURS_END must be later than NO_VISITORS_HOURS_START',
      );
    if (v.OTP_SENDER === 'whatsapp')
      for (const key of WA_KEYS)
        if (v[key] === undefined) issue(key, `${key} is required when OTP_SENDER is whatsapp`);
    if (v.MAILER === 'smtp')
      for (const key of ['SMTP_URL', 'MAIL_FROM'] as const)
        if (v[key] === undefined) issue(key, `${key} is required when MAILER is smtp`);
    for (const m of v.ALERT_MOBILES)
      if (!E164.test(m)) issue('ALERT_MOBILES', 'ALERT_MOBILES must be E.164 numbers (+91...)');
    if (v.SLIDES_CDN_ORIGIN !== undefined) {
      let ok = false;
      try {
        const u = new URL(v.SLIDES_CDN_ORIGIN);
        ok = u.protocol === 'https:' && u.origin === v.SLIDES_CDN_ORIGIN;
      } catch {
        ok = false;
      }
      if (!ok) issue('SLIDES_CDN_ORIGIN', 'SLIDES_CDN_ORIGIN must be an exact https origin');
    }
    if (isIP(v.PROVISIONING_HOST) === 0 || ['0.0.0.0', '::'].includes(v.PROVISIONING_HOST))
      issue('PROVISIONING_HOST', 'PROVISIONING_HOST must be one IP address of this host');
    for (const ip of v.PROVISIONING_ALLOWED_IPS)
      if (isIP(ip) === 0)
        issue('PROVISIONING_ALLOWED_IPS', 'PROVISIONING_ALLOWED_IPS must be IP addresses');
    for (const [key, message] of provisioningTlsProblems(
      v.PROVISIONING_TLS_CERT_FILE,
      v.PROVISIONING_TLS_KEY_FILE,
      prod,
    ))
      issue(key, message);
    let keys = new Map<string, Buffer>();
    try {
      keys = parseKeys(v.PROVISIONING_KEYS ?? '');
    } catch (err) {
      issue('PROVISIONING_KEYS', err instanceof Error ? err.message : 'invalid');
    }
    // The shipped dev key is public: development and test only.
    if (!devOrTest)
      for (const [id, key] of keys)
        if (key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')))
          issue('PROVISIONING_KEYS', `PROVISIONING_KEYS: ${id} is the shipped dev key`);
    // The catalogue feed has its own key (contract), never a provisioning one.
    for (const [id, key] of catalogueKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [...keys.values()].some((p) => p.equals(key))
      )
        issue('CATALOGUE_KEYS', `CATALOGUE_KEYS: ${id} is a provisioning key`);
    // The push has its own key (each direction its own): never a provisioning or catalogue one.
    for (const [id, key] of issuePushKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [...keys.values(), ...catalogueKeys.values()].some((k) => k.equals(key))
      )
        issue('ISSUE_PUSH_KEYS', `ISSUE_PUSH_KEYS: ${id} is a provisioning or catalogue key`);
    // The delivery feed has its own key too (Ruling 177).
    for (const [id, key] of deliveryKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [...keys.values(), ...catalogueKeys.values(), ...issuePushKeys.values()].some((k) =>
          k.equals(key),
        )
      )
        issue(
          'DELIVERY_FEED_KEYS',
          `DELIVERY_FEED_KEYS: ${id} is a provisioning, catalogue or issue push key`,
        );
    // The order channel has its own key too (Ruling 261): never any other channel's.
    for (const [id, key] of orderKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [
          ...keys.values(),
          ...catalogueKeys.values(),
          ...issuePushKeys.values(),
          ...deliveryKeys.values(),
        ].some((k) => k.equals(key))
      )
        issue(
          'ORDER_KEYS',
          `ORDER_KEYS: ${id} is a provisioning, catalogue, issue push or delivery feed key`,
        );
    // Ruling 401: the letter reads push has its own key too.
    for (const [id, key] of letterReadsKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [
          ...keys.values(),
          ...catalogueKeys.values(),
          ...issuePushKeys.values(),
          ...deliveryKeys.values(),
          ...orderKeys.values(),
        ].some((k) => k.equals(key))
      )
        issue('LETTER_READS_KEYS', `LETTER_READS_KEYS: ${id} is another channel's key`);
    // Ruling 502: the account deletion channel has its own key too: never any other channel's.
    for (const [id, key] of accountDeletionKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [
          ...keys.values(),
          ...catalogueKeys.values(),
          ...issuePushKeys.values(),
          ...deliveryKeys.values(),
          ...orderKeys.values(),
          ...letterReadsKeys.values(),
        ].some((k) => k.equals(key))
      )
        issue('ACCOUNT_DELETION_KEYS', `ACCOUNT_DELETION_KEYS: ${id} is another channel's key`);
    // The staff activity read has its own key too: never any other channel's.
    let partnerActivityKeys = new Map<string, Buffer>();
    try {
      partnerActivityKeys = parseKeys(v.PARTNER_ACTIVITY_KEYS ?? '', 'PARTNER_ACTIVITY_KEYS');
    } catch (err) {
      issue('PARTNER_ACTIVITY_KEYS', err instanceof Error ? err.message : 'invalid');
    }
    for (const [id, key] of partnerActivityKeys)
      if (
        key.equals(Buffer.from(DEV_PROVISIONING_KEY_B64, 'base64')) ||
        [
          ...keys.values(),
          ...catalogueKeys.values(),
          ...issuePushKeys.values(),
          ...deliveryKeys.values(),
          ...orderKeys.values(),
          ...letterReadsKeys.values(),
          ...accountDeletionKeys.values(),
        ].some((k) => k.equals(key))
      )
        issue('PARTNER_ACTIVITY_KEYS', `PARTNER_ACTIVITY_KEYS: ${id} is another channel's key`);
    // Ruling 155: one key, one job. Two lists that share a key, or a list that repeats a key
    // under two ids, are refused in every environment.
    for (const [name, list] of [
      ['PROVISIONING_KEYS', keys],
      ['CATALOGUE_KEYS', catalogueKeys],
      ['ISSUE_PUSH_KEYS', issuePushKeys],
      ['DELIVERY_FEED_KEYS', deliveryKeys],
      ['ORDER_KEYS', orderKeys],
      ['LETTER_READS_KEYS', letterReadsKeys],
      ['ACCOUNT_DELETION_KEYS', accountDeletionKeys],
      ['PARTNER_ACTIVITY_KEYS', partnerActivityKeys],
    ] as const) {
      const seen = [...list.values()];
      if (seen.some((k, i) => seen.findIndex((o) => o.equals(k)) !== i))
        issue(name, `${name} repeats one key under two ids`);
    }
    if (prod) {
      if (keys.size === 0)
        issue('PROVISIONING_KEYS', 'PROVISIONING_KEYS is required in production');
      if (v.PROVISIONING_ALLOWED_IPS.length === 0)
        issue('PROVISIONING_ALLOWED_IPS', 'PROVISIONING_ALLOWED_IPS is required in production');
      if (v.BACKOFFICE_PHONE === undefined)
        issue('BACKOFFICE_PHONE', 'BACKOFFICE_PHONE is required in production');
      if (v.ALERT_MOBILES.length === 0 && v.ALERT_EMAILS.length === 0)
        issue('ALERT_MOBILES', 'ALERT_MOBILES or ALERT_EMAILS is required in production');
    }
  }).parse(env);
  return {
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL_SYNC,
    redisUrl: e.REDIS_URL,
    healthHost: e.SYNC_HEALTH_HOST,
    healthPort: e.SYNC_HEALTH_PORT,
    logLevel: e.LOG_LEVEL,
    sap: {
      host: e.SAP_SQL_HOST,
      database: e.SAP_SQL_DB,
      user: e.SAP_SQL_USER,
      password: e.SAP_SQL_PASSWORD,
      trustServerCertificate: e.SAP_SQL_TRUST_SERVER_CERT,
    },
    otpSender: e.OTP_SENDER,
    mailer: e.MAILER,
    ...(e.OTP_SENDER === 'whatsapp' && {
      whatsapp: {
        phoneNumberId: e.WA_PHONE_NUMBER_ID ?? '',
        accessToken: e.WA_ACCESS_TOKEN ?? '',
        apiVersion: e.WA_API_VERSION ?? '',
        templates: {
          otp: e.WA_TEMPLATE_OTP ?? '',
          login_alert: e.WA_TEMPLATE_LOGIN_ALERT ?? '',
          provisioning_notice: e.WA_TEMPLATE_PROVISIONING ?? '',
          security_alert: e.WA_TEMPLATE_SECURITY_ALERT ?? '',
        },
        language: e.WA_LANGUAGE ?? '',
      },
    }),
    ...(e.MAILER === 'smtp' && { smtp: { url: e.SMTP_URL ?? '', from: e.MAIL_FROM ?? '' } }),
    alertMobiles: e.ALERT_MOBILES,
    alertEmails: e.ALERT_EMAILS,
    backofficePhone: e.BACKOFFICE_PHONE ?? '',
    slides: { cdnOrigin: e.SLIDES_CDN_ORIGIN, pilotReadOnly: e.PILOT_READ_ONLY === 'true' },
    provisioning: {
      host: e.PROVISIONING_HOST,
      port: e.PROVISIONING_PORT,
      allowedIps: e.PROVISIONING_ALLOWED_IPS,
      keys: parseKeys(e.PROVISIONING_KEYS ?? ''),
      activityKeys: parseKeys(e.PARTNER_ACTIVITY_KEYS ?? '', 'PARTNER_ACTIVITY_KEYS'),
      dailyNewUsers: e.PROVISIONING_DAILY_NEW_USERS,
      dailyContactChanges: e.PROVISIONING_DAILY_CONTACT_CHANGES,
      holdHours: e.PROVISIONING_HOLD_HOURS,
      ...(e.PROVISIONING_TLS_CERT_FILE !== undefined &&
        e.PROVISIONING_TLS_KEY_FILE !== undefined && {
          tls: { certFile: e.PROVISIONING_TLS_CERT_FILE, keyFile: e.PROVISIONING_TLS_KEY_FILE },
        }),
    },
    digestEmails: e.DIGEST_EMAILS,
    otpDailyCap: e.OTP_GLOBAL_DAILY_CAP,
    certWatch:
      e.CERT_WATCH_HOST === ''
        ? null
        : {
            host: e.CERT_WATCH_HOST,
            port: e.CERT_WATCH_PORT,
            ...(e.CERT_WATCH_ADDRESS !== undefined && { address: e.CERT_WATCH_ADDRESS }),
          },
    noVisitors: {
      enabled: e.NO_VISITORS_ALERT === 'true',
      windowMinutes: e.NO_VISITORS_WINDOW_MINUTES,
      startHour: e.NO_VISITORS_HOURS_START,
      endHour: e.NO_VISITORS_HOURS_END,
    },
    accountSync: {
      enabled: e.ACCOUNT_SYNC_ENABLED === 'true',
      mode: e.ACCOUNT_SYNC_MODE,
      fixtureDir: e.ACCOUNT_FIXTURE_DIR,
      ...(e.PDF_SOURCE_DIR !== undefined && { pdfSourceDir: e.PDF_SOURCE_DIR }),
      ...(e.PDF_SOURCE === 's3' && {
        pdfS3: {
          bucket: e.PDF_S3_BUCKET ?? '',
          region: e.PDF_S3_REGION ?? '',
          ...(e.PDF_S3_ENDPOINT !== undefined && { endpoint: e.PDF_S3_ENDPOINT }),
          pathStyle: e.PDF_S3_PATH_STYLE === 'true',
          accessKeyId: e.PDF_S3_ACCESS_KEY_ID ?? '',
          secretAccessKey: e.PDF_S3_SECRET_ACCESS_KEY ?? '',
          ...(e.PDF_S3_CA_FILE !== undefined && { caFile: e.PDF_S3_CA_FILE }),
        },
      }),
    },
    issuePush:
      e.ISSUE_PUSH === 'http'
        ? {
            mode: 'http',
            url: e.ISSUE_PUSH_URL ?? '',
            keys: parseKeys(e.ISSUE_PUSH_KEYS ?? '', 'ISSUE_PUSH_KEYS'),
          }
        : { mode: e.ISSUE_PUSH },
    issueRetentionDays: e.ISSUE_RETENTION_DAYS,
    usageRetentionMonths: e.USAGE_RETENTION_MONTHS,
    orderPush:
      e.ORDER_PUSH === 'http'
        ? {
            mode: 'http',
            url: e.ORDER_PUSH_URL ?? '',
            statusUrl: e.ORDER_STATUS_URL ?? '',
            keys: parseKeys(e.ORDER_KEYS ?? '', 'ORDER_KEYS'),
            ...(e.ORDER_ISSUE_PUSH_URL !== undefined &&
              e.ORDER_ISSUE_STATUS_URL !== undefined && {
                issueUrls: { push: e.ORDER_ISSUE_PUSH_URL, status: e.ORDER_ISSUE_STATUS_URL },
              }),
          }
        : { mode: e.ORDER_PUSH },
    accountDeletion:
      e.ACCOUNT_DELETION === 'http'
        ? {
            mode: 'http',
            pushUrl: e.ACCOUNT_DELETION_PUSH_URL ?? '',
            statusUrl: e.ACCOUNT_DELETION_STATUS_URL ?? '',
            keys: parseKeys(e.ACCOUNT_DELETION_KEYS ?? '', 'ACCOUNT_DELETION_KEYS'),
          }
        : { mode: e.ACCOUNT_DELETION },
    notify: {
      whatsapp:
        e.NOTIFY_WHATSAPP === 'meta'
          ? {
              mode: 'meta',
              phoneNumberId: e.NOTIFY_WA_PHONE_NUMBER_ID ?? '',
              accessToken: e.NOTIFY_WA_ACCESS_TOKEN ?? '',
              apiVersion: e.NOTIFY_WA_API_VERSION ?? '',
              language: e.NOTIFY_WA_LANGUAGE ?? '',
              templates: parseNotifyTemplates(e.NOTIFY_WA_TEMPLATES ?? ''),
            }
          : { mode: e.NOTIFY_WHATSAPP },
      email: e.NOTIFY_EMAIL === 'on',
    },
    push: pushConfigOf(e),
    deliveries:
      e.DELIVERY_SOURCE === 'http'
        ? {
            source: 'http',
            url: e.DELIVERY_FEED_URL ?? '',
            keys: parseKeys(e.DELIVERY_FEED_KEYS ?? '', 'DELIVERY_FEED_KEYS'),
          }
        : e.DELIVERY_SOURCE === 'fixture'
          ? { source: 'fixture', fixtureDir: e.DELIVERY_FIXTURE_DIR ?? '' }
          : { source: 'off' },
    catalogue: {
      source: e.CATALOGUE_SOURCE,
      hpHosts: (e.HP_CONTENT_HOSTS.length > 0
        ? e.HP_CONTENT_HOSTS
        : [...HP_CONTENT_HOSTS_DEFAULT]
      ).map((h) => h.toLowerCase()),
      ...(e.CATALOGUE_ALLOW_SHRINK === 'true' && { allowShrink: true as const }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' }),
      ...(e.CATALOGUE_SOURCE === 'http' && {
        http: {
          url: e.CATALOGUE_FEED_URL ?? '',
          keys: parseKeys(e.CATALOGUE_KEYS ?? '', 'CATALOGUE_KEYS'),
          photoHosts: e.CATALOGUE_PHOTO_HOSTS,
        },
      }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        offers: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.OFFERS_FEED_URL !== undefined && { offers: { url: e.OFFERS_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        pickup: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.PICKUP_FEED_URL !== undefined && { pickup: { url: e.PICKUP_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        team: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.TEAM_FEED_URL !== undefined && { team: { url: e.TEAM_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        affinity: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.AFFINITY_FEED_URL !== undefined && { affinity: { url: e.AFFINITY_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        letters: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.LETTERS_FEED_URL !== undefined && {
          letters: { url: e.LETTERS_FEED_URL, fileUrl: e.LETTER_FILE_URL ?? '' },
        }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        announcements: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.ANNOUNCEMENTS_FEED_URL !== undefined && {
          announcements: { url: e.ANNOUNCEMENTS_FEED_URL },
        }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        schemes: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.SCHEMES_FEED_URL !== undefined && { schemes: { url: e.SCHEMES_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        settings: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.SETTINGS_FEED_URL !== undefined && { settings: { url: e.SETTINGS_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        broadcasts: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.BROADCASTS_FEED_URL !== undefined && { broadcasts: { url: e.BROADCASTS_FEED_URL } }),
      ...(e.CATALOGUE_SOURCE === 'fixture' && {
        contact: { fixtureDir: e.CATALOGUE_FIXTURE_DIR ?? '' },
      }),
      ...(e.CATALOGUE_SOURCE === 'http' &&
        e.CONTACT_FEED_URL !== undefined && { contact: { url: e.CONTACT_FEED_URL } }),
    },
    letterReads:
      e.LETTER_READS === 'http'
        ? {
            mode: 'http',
            url: e.LETTER_READS_URL ?? '',
            keys: parseKeys(e.LETTER_READS_KEYS ?? '', 'LETTER_READS_KEYS'),
          }
        : { mode: e.LETTER_READS },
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
