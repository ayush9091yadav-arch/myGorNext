import { z } from 'zod';
import { USAGE_PRIVACY_LINE } from './usage.js';
import { Role } from './roles.js';
import { AttestProof } from './attest.js';

/** OTP parameters (security design §3). The code goes out on WhatsApp only. */
export const OTP_LENGTH = 6;
export const OTP_TTL_SECONDS = 300;
export const OTP_RESEND_SECONDS = 60;
export const OTP_TRIES_PER_CODE = 3;
/**
 * Ruling 57: a number whose codes are used up by wrong tries OTP_BURNT_CODES_LOCK times is
 * locked (`login_locked`); Sales Connect ("Unlock myGroNext login") or the admin CLI
 * (number:unlock) can lift it at once. Kept in step with migrations 011 and 041.
 */
export const OTP_BURNT_CODES_LOCK = 3;
/**
 * Ruling 62: the new-device lane also locks at OTP_WRONG_GUESSES_LOCK wrong guesses
 * (otp.fail_log), so guessing and letting codes expire cannot dodge the burnt-code count.
 * Kept in step with migrations 013 and 041.
 */
export const OTP_WRONG_GUESSES_LOCK = 9;
/**
 * Ruling 391 (supersedes the 24-hour lock of Rulings 57 and 62): the triggers above count what
 * happened within OTP_LOCK_WINDOW_SECONDS and after the lane's previous lock, and the lock
 * escalates with the locks of that window: 15 min, then 1 h, then 4 h for a third or later,
 * never longer. Kept in step with migration 041 (auth.verify_otp).
 */
export const OTP_LOCK_STEPS_SECONDS = [900, 3_600, 14_400] as const;
export const OTP_LOCK_WINDOW_SECONDS = 86_400;
/** The lock a lane gets when it already had `earlierLocks` locks in the window (Ruling 391). */
export function otpLockSeconds(earlierLocks: number): number {
  const i = Math.min(Math.max(0, Math.floor(earlierLocks)), OTP_LOCK_STEPS_SECONDS.length - 1);
  return OTP_LOCK_STEPS_SECONDS[i] as number;
}
/** Ruling 391: codes a number may get in 24 h, trusted and new devices alike (was 5). */
export const OTP_DAILY_CODES = 10;
/**
 * Owner 12-12-2026 ("Login limits" in docs/decisions.md): new-device codes one IP (IPv6 /64) may
 * ask for per hour and per 24 h (was 10 and 30), and one network (IPv4 /24, IPv6 /48) (was 30
 * and 100). Carriers (CGNAT) and office Wi-Fi put many stores behind one IP, so these are loose;
 * the "10 different numbers a day per IP" rule is gone. Kept in step with migration 104.
 */
export const OTP_IP_CODES_PER_HOUR = 60;
export const OTP_IP_CODES_PER_DAY = 300;
export const OTP_NET_CODES_PER_HOUR = 200;
export const OTP_NET_CODES_PER_DAY = 1_000;
/**
 * Owner 12-12-2026: more than this many new-device wrong guesses (otp.fail_log) from one IP in
 * an hour, across any numbers, refuse that IP's new-device code requests and verifies
 * (`rate_limited`) until it is back to this many. Kept in step with migration 104.
 */
export const OTP_IP_WRONG_GUESSES_PER_HOUR = 20;
/**
 * Ruling 391: real codes sent in 24 h before new-device sign-in pauses for everyone (was 200).
 * The default of auth.login_control.otp_daily_cap; the sync worker's OTP_GLOBAL_DAILY_CAP sets it.
 */
export const OTP_GLOBAL_DAILY_CAP = 2_000;
/** Ruling 391: an alert (otp_global_cap_70 / _90) at these shares of the cap, once a day each. */
export const OTP_GLOBAL_WARN_PERCENTS = [70, 90] as const;

/** A 10-digit Indian mobile, without +91. */
export const IndianMobile = z.string().regex(/^[6-9]\d{9}$/);
export type IndianMobile = z.infer<typeof IndianMobile>;

export function toE164(m: string): string {
  return '+91' + m;
}

export const OtpCode = z.string().regex(new RegExp(`^\\d{${OTP_LENGTH}}$`));
export const LoginClient = z.enum(['web', 'app']);
export type LoginClient = z.infer<typeof LoginClient>;

/**
 * The web always sends a Turnstile token. The app (Ruling 533) sends a Turnstile token, an
 * attestation proof, or both (observe mode); builds before 1.1.0 send the token only.
 */
export const OtpRequestBody = z
  .strictObject({
    mobile: IndianMobile,
    turnstileToken: z.string().min(1).max(2048).optional(),
    attest: AttestProof.optional(),
    client: LoginClient,
  })
  .refine((b) => (b.client === 'web' ? b.attest === undefined : true), {
    path: ['attest'],
    message: 'attest is for the app only',
  })
  .refine((b) => b.turnstileToken !== undefined || (b.client === 'app' && b.attest !== undefined), {
    path: ['turnstileToken'],
    message: 'turnstileToken is required',
  });
export type OtpRequestBody = z.infer<typeof OtpRequestBody>;

/*
 * Code I4 (final review): request bodies stay strict (the API refuses anything extra), but
 * response schemas are plain objects that drop unknown keys, and carry numbers, not literals,
 * so a server that adds a field or changes a value never breaks an app already installed.
 */

/** The same body for every number, registered or not. `flowToken` is for the app only. */
export const OtpRequestResponse = z.object({
  resendAfterSeconds: z.number().int().positive(),
  codeLength: z.number().int().positive(),
  flowToken: z.string().max(256).optional(),
  /**
   * Ruling 533, observe mode only, for the app: what the check of the proof it sent said
   * (`pass`, `fail`, `unavailable`, `challenge_invalid`). It does not depend on the number.
   */
  attest: z.string().max(32).optional(),
});
export type OtpRequestResponse = z.infer<typeof OtpRequestResponse>;

export const OtpVerifyBody = z.strictObject({
  mobile: IndianMobile,
  code: OtpCode,
  client: LoginClient,
});
export type OtpVerifyBody = z.infer<typeof OtpVerifyBody>;

export const FirmChoice = z.object({ id: z.uuid(), name: z.string() });
export type FirmChoice = z.infer<typeof FirmChoice>;

export const PrivacyNotice = z.object({
  version: z.string(),
  en: z.string(),
  dataContact: z.string(),
});
export type PrivacyNotice = z.infer<typeof PrivacyNotice>;

export const LoginStep = z.discriminatedUnion('next', [
  z.object({ next: z.literal('privacy'), privacy: PrivacyNotice }),
  z.object({ next: z.literal('pick_firm'), firms: z.array(FirmChoice).min(2) }),
  z.object({
    next: z.literal('done'),
    firm: FirmChoice,
    token: z.string().max(256).optional(),
    deviceToken: z.string().max(256).optional(),
  }),
]);
export type LoginStep = z.infer<typeof LoginStep>;

export const LoginCompleteBody = z.strictObject({
  acceptPrivacyVersion: z.string().max(256).optional(),
  firmId: z.uuid().optional(),
});
export type LoginCompleteBody = z.infer<typeof LoginCompleteBody>;

export const Me = z.object({
  displayName: z.string(),
  mobileLast4: z.string().length(4),
  /** Owner 28-11: the person's own mobile, the default phone on the customer card (editable there). */
  mobile: z.string().max(20).optional(),
  /** The open firm; `code` is its SAP card code, for the app's watermark (Ruling 222). */
  firm: FirmChoice.extend({ code: z.string().min(1).max(32) }),
  role: Role,
  /**
   * Ruling 433 (Switch firm): each firm may carry its SAP card code and its city, for the "Choose
   * firm" rows. Optional: today the API sends the code only (no source holds a firm's city); an
   * older API sends neither.
   */
  firms: z.array(
    FirmChoice.extend({
      role: Role,
      code: z.string().min(1).max(32).optional(),
      city: z.string().min(1).max(40).optional(),
    }),
  ),
  newDevice: z.object({ id: z.uuid(), label: z.string(), at: z.iso.datetime() }).nullable(),
  /** Features the server has switched on; the client shows an entry point only when true (Ruling 92). */
  features: z.object({
    deliveries: z.boolean(),
    /** Ruling 190: message alert settings are shown only when true (never in the read-only pilot). */
    messages: z.boolean().default(false),
    /** Plan 13 (Ruling 260): the cart and orders are shown only when true (and for order roles). */
    ordering: z.boolean().default(false),
    /**
     * Ruling 445: bundles are shown (BUNDLES_ENABLED). Absent = off (the default, and production
     * per the owner, 26-11-2026): the Bundles shortcut and filter are not shown; everything else
     * bundle-related simply has no data. Optional, not defaulted, so an answer while off names
     * no bundle at all; read it as `=== true`.
     */
    bundles: z.boolean().optional(),
    /** Ruling 314: the push switch is shown only when true. */
    push: z.boolean().default(false),
  }),
  /**
   * Ruling 455: the admin asked every partner's cache to be cleared and this session has not
   * done it yet: drop every held copy now (the web's browser cache goes with the same answer's
   * Clear-Site-Data header). Sent once a session per admin request; absent otherwise.
   */
  clearCache: z.literal(true).optional(),
  /**
   * Owner 08-12-2026: present only for a brand login (a brand's person, no store). `firm` is then
   * a placeholder (BRAND_VIEW_FIRM_ID, the allowed brands' names), `firms` is empty, `role` is
   * `viewer` and every feature is off: the app shows the brand view (Brands, products, search,
   * Profile) and nothing of a store. `prices`: the product pages carry the price a store sees.
   */
  brandView: z
    .object({
      brands: z.array(z.object({ code: z.string(), name: z.string(), slug: z.string() })),
      prices: z.boolean(),
    })
    .optional(),
});
export type Me = z.infer<typeof Me>;

/**
 * Owner 08-12-2026: the store id a brand login's session and `/me` carry. No store has it (ids
 * are random v4 UUIDs), so a query keyed by it finds nothing; the API refuses every store route
 * for a brand session before any query anyway.
 */
export const BRAND_VIEW_FIRM_ID = '00000000-0000-0000-0000-000000000000';

export const Device = z.object({
  id: z.uuid(),
  label: z.string(),
  city: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  current: z.boolean(),
  /**
   * Ruling 433 (review point 61): signed in through the phone app or a browser (the device's
   * stored client kind). An older API sends none.
   */
  kind: z.enum(['app', 'browser']).optional(),
});
export type Device = z.infer<typeof Device>;

export const DeviceList = z.object({ devices: z.array(Device) });
export type DeviceList = z.infer<typeof DeviceList>;

export const SwitchFirmBody = z.strictObject({ firmId: z.uuid() });
export type SwitchFirmBody = z.infer<typeof SwitchFirmBody>;

/**
 * Ruling 543: the code of a 401 for a session id that a firm switch replaced in the last two
 * minutes. It does NOT mean signed out: the session lives on under its new id. A client never
 * signs out on it and never clears its cookie; a client that holds no newer id asks the switch
 * again (POST /v1/me/firm with the same firm answers it once more).
 */
export const SESSION_ROTATED = 'session_rotated';

/**
 * Review 09-12 L2: 401 codes that ARE a sign-out (like `unauthenticated`) but say why: the
 * person's role in the store changed (sign in again to get the new one), or their access to the
 * store was stopped (store or person blocked, removed from the store). The web and the app sign
 * out on them exactly as on `unauthenticated` and show `signedOutText` on the sign-in screen.
 */
export const ROLE_CHANGED = 'role_changed';
export const STORE_BLOCKED = 'store_blocked';

/** The words for the sign-in screen after the server ended the session, or null for none. */
export function signedOutText(code: string | undefined): string | null {
  switch (code) {
    case ROLE_CHANGED:
      return 'Your role in this store was changed. Please sign in again.';
    case STORE_BLOCKED:
      return 'Your access to this store was stopped. Please contact GroNext team.';
    default:
      return null;
  }
}

/** POST /v1/me/firm: the new firm and role; bearer clients also get the rotated `token`. */
export const SwitchFirmResponse = z.object({
  firm: FirmChoice,
  role: Role,
  token: z.string().max(256).optional(),
});
export type SwitchFirmResponse = z.infer<typeof SwitchFirmResponse>;

export const AuthErrorCode = z.enum([
  'turnstile_failed',
  'attest_failed',
  'attest_unavailable',
  'attest_challenge_invalid',
  'rate_limited',
  'login_locked',
  'login_paused',
  'region_blocked',
  'otp_wrong',
  'otp_expired',
  'login_ticket_missing',
  'privacy_required',
  'firm_required',
  'ambiguous_credentials',
  // Owner 08-12-2026: a brand login signs in through the myGroNext app only.
  'brand_app_only',
]);
export type AuthErrorCode = z.infer<typeof AuthErrorCode>;

/** The trust line under the code boxes (Ruling 55). */
export const NEVER_ASK_COPY = 'GroNext will never ask for this code on a call.';

/** The design's locked screen (F, state=locked), web and app: `login_locked` (Rulings 57, 391). */
export const NUMBER_LOCKED_TITLE = 'Number locked';
export const NUMBER_LOCKED_COPY =
  'Too many wrong tries, so this number is locked for a short while. Wait, or call GroNext to unlock it now.';

/**
 * Privacy notice shown at each user's first login (security design §10).
 * OWNER: the final texts come from the owner (open question 3) and a lawyer confirms them.
 * `en` is a draft built from the §10 facts; myGroNext is English only (owner, 03-12-2026).
 * OWNER: `dataContact` (the named data contact) is empty until the owner names one; the
 * pilot-readiness test checks it too, and the web's `build:release` refuses an empty
 * `dataContact` (apps/web/release-checks.ts). This is the one place to set them.
 */
export const PRIVACY_NOTICE: PrivacyNotice = {
  // pilot-2 (Ruling 398): the usage-events line was added, so everyone agrees again once.
  version: 'pilot-2',
  en: [
    'We hold your name, mobile number, email, role, and device and login records, and your store’s account data. We do not hold Aadhaar, PAN copies or consumer data.',
    'We use them to let you sign in to myGroNext and to show your store’s account. Login codes and alerts are part of the service; we send promotional messages only if you opt in, and you can reply STOP at any time.',
    'We keep login codes for 24 hours, device records for 90 days after last use, your details for 180 days after your access ends, and your store\u2019s data for 30 days after the store is deactivated. Security logs are kept for 1 year, usage records for 24 months and the audit log for 3 years.',
    USAGE_PRIVACY_LINE,
    'Our service providers are the WhatsApp provider, the email provider and Cloudflare.',
    'To correct or erase your data, or to raise a grievance, write to the data contact below. We answer within 15 days.',
  ].join('\n\n'),
  dataContact: 'kashinath.t@gronext.in',
};

/**
 * Login banner slides (Ruling 46): a public, pre-login list the app and web show on phones,
 * with a bundled default set when the fetch fails. Public, so a slide never carries dealer
 * prices or cashback amounts. Images are 1200x675 (16:9), WebP, under 150 KB.
 */
export const LOGIN_SLIDES_PATH = '/public/login-slides';
/**
 * The headlines (and alt texts) of the five bundled slides, in order (Ruling 58; new set by
 * Ruling 392). The pictures carry no words: the web and the app show each headline as real text
 * under its picture. They promise only what the pilot has (no ordering words).
 */
export const BUNDLED_SLIDE_ALTS = [
  'All your brands in one place',
  'Customer offers, clear and simple',
  'Find any product in a few taps',
  'Your invoices and outstanding, anytime',
  'Your GroNext team, one call away',
] as const;
export const LoginSlide = z.object({
  image: z.string().min(1).max(2048),
  alt: z.string().min(1).max(200),
  /** 1 to 5, as content.login_slide and slideProblem() (code M7). */
  order: z.number().int().min(1).max(5),
});
export type LoginSlide = z.infer<typeof LoginSlide>;
export const LoginSlides = z.object({ slides: z.array(LoginSlide).max(5) });
export type LoginSlides = z.infer<typeof LoginSlides>;
