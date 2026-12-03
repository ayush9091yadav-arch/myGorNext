import { NUMBER_LOCKED_COPY, NUMBER_LOCKED_TITLE, OTP_RESEND_SECONDS } from './auth.js';

/**
 * Ruling 391: the "please wait" screens of sign-in, web and app alike. A locked number
 * (`login_locked`), a number over its code limits (`rate_limited` longer than the one-minute
 * resend gap, which stays a hint) and a paused sign-in (`login_paused`) each get a screen with
 * the exact retry time as a live countdown, a "Call GroNext" button and "Use another number".
 */
export type LoginWaitKind = 'locked' | 'limited' | 'paused';

export interface LoginWait {
  kind: LoginWaitKind;
  /** Seconds until a new try may work (the API's retryAfterSeconds); null when not given. */
  seconds: number | null;
}

/** The wait screen for an API error code, or null when the answer is a hint instead. */
export function loginWaitFor(code: string, retryAfterSeconds?: number): LoginWait | null {
  const seconds =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds)
      ? Math.max(0, Math.round(retryAfterSeconds))
      : null;
  switch (code) {
    case 'login_locked':
      return { kind: 'locked', seconds };
    case 'login_paused':
      return { kind: 'paused', seconds };
    case 'rate_limited':
      return seconds !== null && seconds > OTP_RESEND_SECONDS ? { kind: 'limited', seconds } : null;
    default:
      return null;
  }
}

export const LOGIN_WAIT_TITLE: Readonly<Record<LoginWaitKind, string>> = {
  locked: NUMBER_LOCKED_TITLE,
  limited: 'Too many codes',
  paused: 'Sign-in paused',
};

export const LOGIN_WAIT_COPY: Readonly<Record<LoginWaitKind, string>> = {
  locked: NUMBER_LOCKED_COPY,
  limited: 'This number has asked for too many codes for now. Wait, or call GroNext for help.',
  paused:
    'Sign-in on new phones and computers is paused for a short while to keep accounts safe. Wait, or call GroNext for help.',
};

/** The help button on every wait screen (a call, never WhatsApp; the number is the contact feed's). */
export const CALL_GRONEXT_LABEL = 'Call GroNext';

/**
 * The live countdown line: `Try again in 45 sec`, `Try again in 12 min`, `Try again in 3 h 20 min`;
 * minutes round up, so it never promises a time too early. `You can try again now.` at zero.
 */
export function retryCountdown(secondsLeft: number | null): string {
  if (secondsLeft === null || !Number.isFinite(secondsLeft)) return 'Try again later.';
  const s = Math.ceil(secondsLeft);
  if (s <= 0) return 'You can try again now.';
  if (s < 60) return `Try again in ${s} sec`;
  const minutes = Math.ceil(s / 60);
  if (minutes < 60) return `Try again in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `Try again in ${h} h` : `Try again in ${h} h ${m} min`;
}

/** The moment (ms) the wait ends, fixed when the answer arrives; null without a retry time. */
export const waitUntil = (wait: LoginWait, now: number): number | null =>
  wait.seconds === null ? null : now + wait.seconds * 1000;

/** Seconds left at `now` for a wait ending at `until` (never below 0); null stays null. */
export const secondsLeft = (until: number | null, now: number): number | null =>
  until === null ? null : Math.max(0, Math.ceil((until - now) / 1000));
