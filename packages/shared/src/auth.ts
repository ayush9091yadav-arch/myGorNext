import { z } from 'zod';
import { Role } from './roles.js';

/** OTP parameters (security design §3). The code goes out on WhatsApp only. */
export const OTP_LENGTH = 8;
export const OTP_TTL_SECONDS = 300;
export const OTP_RESEND_SECONDS = 60;
export const OTP_TRIES_PER_CODE = 3;
/**
 * Ruling 57: a number whose codes are used up by wrong tries OTP_BURNT_CODES_LOCK times within
 * 24 h is locked for OTP_LOCK_SECONDS (`login_locked`); an admin can unlock it (number:unlock).
 * Kept in step with migration 011 (auth.verify_otp).
 */
export const OTP_BURNT_CODES_LOCK = 3;
/**
 * Ruling 62: the new-device lane also locks at OTP_WRONG_GUESSES_LOCK wrong guesses within 24 h
 * (otp.fail_log), so guessing and letting codes expire cannot dodge the burnt-code count.
 * Kept in step with migration 013.
 */
export const OTP_WRONG_GUESSES_LOCK = 9;
export const OTP_LOCK_SECONDS = 86_400;

/** A 10-digit Indian mobile, without +91. */
export const IndianMobile = z.string().regex(/^[6-9]\d{9}$/);
export type IndianMobile = z.infer<typeof IndianMobile>;

export function toE164(m: string): string {
  return '+91' + m;
}

export const OtpCode = z.string().regex(/^\d{8}$/);
export const LoginClient = z.enum(['web', 'app']);
export type LoginClient = z.infer<typeof LoginClient>;

export const OtpRequestBody = z.strictObject({
  mobile: IndianMobile,
  turnstileToken: z.string().min(1).max(2048),
  client: LoginClient,
});
export type OtpRequestBody = z.infer<typeof OtpRequestBody>;

/** The same body for every number, registered or not. `flowToken` is for the app only. */
export const OtpRequestResponse = z.strictObject({
  resendAfterSeconds: z.literal(60),
  codeLength: z.literal(8),
  flowToken: z.string().optional(),
});
export type OtpRequestResponse = z.infer<typeof OtpRequestResponse>;

export const OtpVerifyBody = z.strictObject({
  mobile: IndianMobile,
  code: OtpCode,
  client: LoginClient,
});
export type OtpVerifyBody = z.infer<typeof OtpVerifyBody>;

export const FirmChoice = z.strictObject({ id: z.uuid(), name: z.string() });
export type FirmChoice = z.infer<typeof FirmChoice>;

export const PrivacyNotice = z.strictObject({
  version: z.string(),
  en: z.string(),
  gu: z.string(),
  hi: z.string(),
  dataContact: z.string(),
});
export type PrivacyNotice = z.infer<typeof PrivacyNotice>;

export const LoginStep = z.discriminatedUnion('next', [
  z.strictObject({ next: z.literal('privacy'), privacy: PrivacyNotice }),
  z.strictObject({ next: z.literal('pick_firm'), firms: z.array(FirmChoice).min(2) }),
  z.strictObject({
    next: z.literal('done'),
    firm: FirmChoice,
    token: z.string().optional(),
    deviceToken: z.string().optional(),
  }),
]);
export type LoginStep = z.infer<typeof LoginStep>;

export const LoginCompleteBody = z.strictObject({
  acceptPrivacyVersion: z.string().optional(),
  firmId: z.uuid().optional(),
});
export type LoginCompleteBody = z.infer<typeof LoginCompleteBody>;

export const Me = z.strictObject({
  displayName: z.string(),
  mobileLast4: z.string().length(4),
  firm: FirmChoice,
  role: Role,
  firms: z.array(FirmChoice.extend({ role: Role })),
  newDevice: z.strictObject({ id: z.uuid(), label: z.string(), at: z.iso.datetime() }).nullable(),
});
export type Me = z.infer<typeof Me>;

export const Device = z.strictObject({
  id: z.uuid(),
  label: z.string(),
  city: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  current: z.boolean(),
});
export type Device = z.infer<typeof Device>;

export const DeviceList = z.strictObject({ devices: z.array(Device) });
export type DeviceList = z.infer<typeof DeviceList>;

export const SwitchFirmBody = z.strictObject({ firmId: z.uuid() });
export type SwitchFirmBody = z.infer<typeof SwitchFirmBody>;

/** POST /v1/me/firm: the new firm and role; bearer clients also get the rotated `token`. */
export const SwitchFirmResponse = z.strictObject({
  firm: FirmChoice,
  role: Role,
  token: z.string().optional(),
});
export type SwitchFirmResponse = z.infer<typeof SwitchFirmResponse>;

export const AuthErrorCode = z.enum([
  'turnstile_failed',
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
]);
export type AuthErrorCode = z.infer<typeof AuthErrorCode>;

/**
 * The original anti-enumeration line. The web no longer shows it: after the owner's change of
 * 18-11-2026 the code step says "Sent on WhatsApp to +91 98250 ••••0." (masked), and the
 * not-registered help appears for everyone once the resend timer ends, so nothing reveals
 * whether a number is registered. Kept for the app (Task 14); retire it if the app follows the web.
 */
export const ANTI_ENUM_COPY = 'If this number is registered, a code has been sent on WhatsApp';
/** The trust line under the code boxes (Ruling 55). */
export const NEVER_ASK_COPY = 'GroNext will never ask for this code on a call.';

/** The design's locked screen (F, state=locked), web and app: `login_locked` (Ruling 57). */
export const NUMBER_LOCKED_TITLE = 'Number locked';
export const NUMBER_LOCKED_COPY =
  'Too many wrong tries. This number is locked for 24\u00a0hours. Call the sales team to unlock.';

/**
 * Privacy notice shown at each user's first login (security design §10).
 * OWNER: the final texts come from the owner (open question 3) and a lawyer confirms them.
 * `en` is a draft built from the §10 facts; `gu` and `hi` are empty until supplied, and
 * `test/pilot-ready.test.ts` fails until then, so the pilot cannot ship without them.
 * OWNER: `dataContact` (the named data contact) is empty until the owner names one; the
 * pilot-readiness test checks it too, and the web's `build:release` refuses an empty
 * `dataContact`, `gu` or `hi` (apps/web/release-checks.ts). This is the one place to set them.
 */
export const PRIVACY_NOTICE: PrivacyNotice = {
  version: 'pilot-1',
  en: [
    'We hold your name, mobile number, email, role, and device and login records, and your firm’s account data. We do not hold Aadhaar, PAN copies or consumer data.',
    'We use them to let you sign in to the partner portal and to show your firm’s account. Login codes and alerts are part of the service; we send promotional messages only if you opt in, and you can reply STOP at any time.',
    'We keep login codes for 24 hours, device records for 90 days after last use, your details for 180 days after your access ends, and your firm\u2019s data for 30 days after the firm is deactivated. Security logs are kept for 1 year and the audit log for 3 years.',
    'Our service providers are the WhatsApp provider, the email provider and Cloudflare.',
    'To correct or erase your data, or to raise a grievance, write to the data contact below. We answer within 15 days.',
  ].join('\n\n'),
  gu: '',
  hi: '',
  dataContact: '',
};

/**
 * Login banner slides (Ruling 46): a public, pre-login list the app and web show on phones,
 * with a bundled default set when the fetch fails. Public, so a slide never carries dealer
 * prices or cashback amounts. Images are 1200x675 (16:9), WebP, under 150 KB.
 */
export const LOGIN_SLIDES_PATH = '/public/login-slides';
/**
 * The alt texts (and headlines) of the five bundled slides, in order (Ruling 58). The web and
 * the app ship the same five pictures with these words; they promise only what the pilot has.
 */
export const BUNDLED_SLIDE_ALTS = [
  'All our brands, one partner',
  'Live offers and cashback',
  'New launches as they land',
  'Your ledger and invoices, anytime',
  'Your GroNext team, one call away',
] as const;
export const LoginSlide = z.strictObject({
  image: z.string().min(1).max(2048),
  alt: z.string().min(1).max(200),
  order: z.number().int().min(0),
});
export type LoginSlide = z.infer<typeof LoginSlide>;
export const LoginSlides = z.strictObject({ slides: z.array(LoginSlide).max(5) });
export type LoginSlides = z.infer<typeof LoginSlides>;
