/** Input helpers for the partner portal login screens (web and app). Display and parsing only. */
import { OTP_LENGTH, OTP_TRIES_PER_CODE } from './auth.js';

/** Strip non-digits; drop a leading 91 from 12 digits or a leading 0 from 11; keep the first 10. */
export function normaliseMobile(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

/** `98250 00000`: a space after the fifth digit. */
export function formatMobileDisplay(digits: string): string {
  return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}

/** `+91 98250 ••••0`: shows the first five and the last digit. */
export function maskMobileForCode(digits: string): string {
  return `+91 ${digits.slice(0, 5)} ••••${digits.slice(-1)}`;
}

/** Every digit in pasted text, at most OTP_LENGTH. */
export function codeDigitsFromPaste(text: string): string[] {
  return [...text.replace(/\D/g, '')].slice(0, OTP_LENGTH);
}

/** The design's wording (direction F); the main button then reads "Send a new code". */
export function wrongCodeMessage(triesLeft: number): string {
  if (triesLeft <= 0)
    return `${OTP_TRIES_PER_CODE} wrong tries, so this code no longer works. Send a new code to continue.`;
  return `That code is not right. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`;
}

/** `Resend code in 1:00`, `Resend code in 0:09` (Ruling 56). */
export function formatResendTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `Resend code in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The number check on tap (the "Get code" button is always enabled); '' when the number is fine. */
export function phoneProblem(d: string): string {
  if (d.length === 0) return 'Enter your 10-digit mobile number.';
  if (!/^[6-9]/.test(d)) return 'Indian mobile numbers start with 6, 7, 8 or 9.';
  if (d.length < 10) return 'Enter all 10 digits of your mobile number.';
  return '';
}

/** `45 seconds`, `1 minute`, `2 minutes` up to 60 minutes, then whole hours (`24 hours`). */
export function duration(seconds: number | undefined): string {
  const s = Math.max(1, Math.round(seconds ?? 0));
  if (s < 60) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  const m = Math.ceil(s / 60);
  if (m <= 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = Math.ceil(s / 3600);
  return `${h} ${h === 1 ? 'hour' : 'hours'}`;
}

const later = (s: number | undefined) =>
  s === undefined ? 'Try again later.' : `Try again in ${duration(s)}.`;

/**
 * One plain sentence for a sign-in error code, in the design's voice. `turnstile` stands for a
 * security check that did not finish (not an API code).
 */
export function loginHint(code: string, retryAfterSeconds?: number): string {
  switch (code) {
    case 'turnstile':
      return 'The security check did not finish. Try again.';
    case 'rate_limited':
      // The per-number and per-connection limits answer alike (code I1).
      return `Too many code requests for now. ${later(retryAfterSeconds)}`;
    case 'login_locked':
      return `Too many tries, so sign-in is paused for this number. ${later(retryAfterSeconds)}`;
    case 'login_paused':
      return `Sign-in is paused for now. ${later(retryAfterSeconds)}`;
    case 'region_blocked':
      return 'Sign-in to myGroNext works only from India.';
    // Ruling 533: the app falls back to the security check on these; shown only if that fails too.
    case 'attest_failed':
    case 'attest_unavailable':
    case 'attest_challenge_invalid':
    case 'turnstile_failed':
      return 'The security check did not pass. Try again.';
    case 'login_ticket_missing':
      return 'This sign-in has timed out. Enter your number again.';
    // Owner 08-12-2026: a brand login signs in through the myGroNext app only.
    case 'brand_app_only':
      return 'This number signs in through the myGroNext app. Open the app to continue.';
    case 'network':
      // H2 (UX review 09-12-2026): neither the phone's internet nor myGroNext is blamed.
      return 'myGroNext can’t be reached right now. Nothing was sent. Check your internet, or try again in a minute.';
    default:
      return 'Something went wrong on our side. Try again.';
  }
}

/**
 * Ruling 514: a trusted device used outside India may not answer "It was me" to the new-login
 * banner (the API says region_blocked); it may still log the new device out.
 */
/** Owner 11-12-2026: the notice is shown once for this long (ms), then marked seen on the server. */
export const NEW_LOGIN_TOAST_MS = 8000;

/** Backstop (Ruling 555): the API never reports an unanswered new device older than this. */
export const NEW_LOGIN_ALERT_HOURS = 24;

/** True while a new device's banner may still show (the API applies the same rule; this stops a stale screen). */
export function newLoginAlertOpen(at: string, now: number = Date.now()): boolean {
  const t = Date.parse(at);
  return Number.isFinite(t) && now - t < NEW_LOGIN_ALERT_HOURS * 3_600_000;
}

export const NEW_LOGIN_ABROAD = 'You can confirm this from India. Not you? Log it out now.';
