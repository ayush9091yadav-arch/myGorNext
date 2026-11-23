import {
  type FirmChoice,
  type LoginSlide,
  type LoginWait,
  loginHint,
  loginWaitFor,
  waitUntil,
  type PrivacyNotice,
  wrongCodeMessage,
} from '@mygronext/shared';
import type { ScreenStep } from '../auth/login-api';

/** Pure pieces of the sign-in screens, kept apart from React Native so they can be tested. */

export interface SlideSource {
  uri: string;
  alt: string;
}

/**
 * The portal's slide list (Ruling 46) as image sources: sorted by `order`, a relative path is
 * on the portal, and only https pictures are used (never http, `//host` or other schemes).
 */
export function serverSlides(slides: readonly LoginSlide[], origin: string): SlideSource[] {
  return [...slides]
    .sort((a, b) => a.order - b.order)
    .flatMap((s) => {
      if (/^\/(?!\/)/.test(s.image)) return [{ uri: `${origin}${s.image}`, alt: s.alt }];
      if (/^https:\/\/[^/]/.test(s.image)) return [{ uri: s.image, alt: s.alt }];
      return [];
    });
}

/**
 * 12c review M2: the slide shown at position `i`. A server picture that failed to load (its key
 * is in `failed`) gives way to the bundled slide at that position, picture and alt together. A
 * bundled slide has no key (`key` returns null) and is never replaced, so there is no loop.
 */
export function shownSlide<T>(
  slide: T,
  i: number,
  failed: ReadonlySet<string>,
  bundled: readonly T[],
  key: (s: T) => string | null,
): T {
  const k = key(slide);
  if (k === null || !failed.has(k) || bundled.length === 0) return slide;
  return bundled[i % bundled.length] as T;
}

/** The slide follows the finger at 0.6x, and 0.25x when dragged past either end. */
export function dragFactor(dx: number, index: number, count: number): number {
  const pastStart = index === 0 && dx > 0;
  const pastEnd = index === count - 1 && dx < 0;
  return pastStart || pastEnd ? 0.25 : 0.6;
}

/** The slide to show after a swipe of `dx`: next/previous past min(60, 15% width), else stay. */
export function swipeResult(dx: number, width: number, index: number, count: number): number {
  const threshold = width > 0 ? Math.min(60, width * 0.15) : 60;
  if (dx <= -threshold) return Math.min(count - 1, index + 1);
  if (dx >= threshold) return Math.max(0, index - 1);
  return index;
}

export type BridgeMessage =
  | { kind: 'token'; token: string }
  | { kind: 'error' }
  | { kind: 'interactive' }
  | { kind: 'interactive-done' };

/** A message from turnstile.html (apps/web/src/turnstile-page.ts); anything else is ignored. */
export function parseBridgeMessage(data: string): BridgeMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  const { type, token } = m as { type?: unknown; token?: unknown };
  switch (type) {
    case 'turnstile':
      return typeof token === 'string' && token.length > 0 ? { kind: 'token', token } : null;
    case 'turnstile-error':
      return { kind: 'error' };
    case 'turnstile-interactive':
      return { kind: 'interactive' };
    case 'turnstile-interactive-done':
      return { kind: 'interactive-done' };
    default:
      return null;
  }
}

/** Task 14 Minor 2: the partner closed the security check sheet (not a failed check). */
const CANCELLED = 'turnstile cancelled';
export const turnstileCancelled = (): Error => new Error(CANCELLED);
export const isTurnstileCancel = (err: unknown): boolean =>
  err instanceof Error && err.message === CANCELLED;

export const turnstilePageUrl = (origin: string): string => `${origin}/turnstile.html`;

const CLOUDFLARE = 'https://challenges.cloudflare.com/';

/**
 * What the Turnstile WebView may load: the top frame only the portal's own pages, and inside
 * it only Cloudflare's challenge frames (and about:blank). Nothing else, so the WebView can
 * never be steered to another site.
 */
export function allowTurnstileLoad(url: string, isTopFrame: boolean, origin: string): boolean {
  if (isTopFrame) {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  }
  return url === 'about:blank' || url.startsWith(CLOUDFLARE);
}

/**
 * `login_locked` from the API (Ruling 57): the number is locked, so the locked screen shows.
 * Duck-typed on api/client's ApiError (name and code) to keep this file free of Expo.
 */
export function isNumberLocked(err: unknown): boolean {
  return (
    err instanceof Error &&
    err.name === 'ApiError' &&
    (err as Error & { code?: unknown }).code === 'login_locked'
  );
}

/**
 * Ruling 391: the wait screen (locked, limited or paused, with the retry time) an API error
 * opens, or null when it is a hint. Duck-typed on api/client's ApiError, as isNumberLocked.
 */
export function waitOf(err: unknown): LoginWait | null {
  const e = apiErrorOf(err);
  return e === null ? null : loginWaitFor(e.code, e.details?.retryAfterSeconds);
}

/* ------------------------------------------------------------------ step transitions (code I2) */

/** The sign-in screen's state. `mobile` is the number typed, kept across Back. */
export type LoginState =
  | { step: 'phone'; mobile: string; hint?: string }
  | { step: 'code'; mobile: string }
  /** Ruling 391: `until` is when the wait ends (ms), fixed when the answer arrived. */
  | { step: 'locked'; mobile: string; wait: LoginWait; until: number | null }
  | { step: 'privacy'; mobile: string; privacy: PrivacyNotice }
  | { step: 'pick_firm'; mobile: string; firms: FirmChoice[] }
  | { step: 'done'; mobile: string; firm: FirmChoice };

export type LoginEvent =
  | { type: 'sent'; mobile: string }
  | { type: 'step'; step: ScreenStep }
  /** `at`: when the answer arrived (ms); `mobile`: the number typed, when it was not sent. */
  | { type: 'locked'; wait: LoginWait; at: number; mobile?: string }
  | { type: 'back'; hint?: string }
  /** "Use another number" on the locked screen. */
  | { type: 'other' };

export const INITIAL_LOGIN: LoginState = { step: 'phone', mobile: '' };

export function loginReducer(s: LoginState, e: LoginEvent): LoginState {
  switch (e.type) {
    case 'sent':
      return { step: 'code', mobile: e.mobile };
    case 'step':
      if (e.step.next === 'privacy')
        return { step: 'privacy', mobile: s.mobile, privacy: e.step.privacy };
      if (e.step.next === 'pick_firm')
        return { step: 'pick_firm', mobile: s.mobile, firms: e.step.firms };
      return { step: 'done', mobile: s.mobile, firm: e.step.firm };
    case 'locked':
      return {
        step: 'locked',
        mobile: e.mobile ?? s.mobile,
        wait: e.wait,
        until: waitUntil(e.wait, e.at),
      };
    case 'back':
      return e.hint === undefined
        ? { step: 'phone', mobile: s.mobile }
        : { step: 'phone', mobile: s.mobile, hint: e.hint };
    case 'other':
      return { step: 'phone', mobile: '' };
  }
}

/** The API error code and details, duck-typed on api/client's ApiError (no Expo here). */
function apiErrorOf(
  err: unknown,
): { code: string; details?: { triesLeft?: number; retryAfterSeconds?: number } } | null {
  if (!(err instanceof Error) || err.name !== 'ApiError') return null;
  const e = err as Error & { code?: unknown; details?: unknown };
  if (typeof e.code !== 'string') return null;
  return { code: e.code, details: (e.details ?? undefined) as never };
}

/** One plain sentence for any failure (a non-API error is a security check that did not finish). */
export function hintFor(err: unknown): string {
  const e = apiErrorOf(err);
  return e === null ? loginHint('turnstile') : loginHint(e.code, e.details?.retryAfterSeconds);
}

export const EXPIRED_COPY = 'This code has expired. Send a new code to continue.';

export type CodeOutcome =
  /** A wait screen: locked, or paused (Ruling 391). */
  | { kind: 'locked'; wait: LoginWait }
  /** Shake, say the tries left, clear and refocus. */
  | { kind: 'wrong'; text: string }
  /** The boxes close; a new code is offered. */
  | { kind: 'new'; text: string }
  /** A message; the boxes clear. */
  | { kind: 'note'; text: string }
  /** Nothing changes (the partner closed the security check). */
  | { kind: 'quiet' };

/** What a failed Sign in does. */
export function verifyFailure(err: unknown): CodeOutcome {
  // A limit on Sign in leaves the code as it is (code I2): only a lock or a pause leaves the step.
  const wait = waitOf(err);
  if (wait !== null && wait.kind !== 'limited') return { kind: 'locked', wait };
  const e = apiErrorOf(err);
  if (e?.code === 'otp_wrong') {
    const tries = e.details?.triesLeft ?? 0;
    return tries <= 0
      ? { kind: 'new', text: wrongCodeMessage(0) }
      : { kind: 'wrong', text: wrongCodeMessage(tries) };
  }
  if (e?.code === 'otp_expired') return { kind: 'new', text: EXPIRED_COPY };
  return { kind: 'note', text: hintFor(err) };
}

/** What a failed resend does. */
export function resendFailure(err: unknown): CodeOutcome {
  if (isTurnstileCancel(err)) return { kind: 'quiet' };
  // Code I2: over a code limit, the code already sent still works, so the step stays.
  const wait = waitOf(err);
  if (wait !== null && wait.kind !== 'limited') return { kind: 'locked', wait };
  return { kind: 'note', text: hintFor(err) };
}

/** What a failed privacy or firm step does. */
export function completeFailure(
  err: unknown,
): { kind: 'phone'; hint: string } | { kind: 'error'; text: string } {
  return apiErrorOf(err)?.code === 'login_ticket_missing'
    ? { kind: 'phone', hint: hintFor(err) }
    : { kind: 'error', text: hintFor(err) };
}

/**
 * The code step's main button. Code I1: with every code used up, the server still allows one
 * code a minute per number, so "Send a new code" waits, showing the countdown.
 */
export function codeAction(
  mode: 'code' | 'new',
  resendLeft: number,
  digits: number,
  busy: boolean,
): { label: string; disabled: boolean; action: 'verify' | 'resend' | 'none' } {
  if (mode === 'code') return { label: 'Sign in', disabled: digits < 8 || busy, action: 'verify' };
  if (resendLeft > 0) {
    const s = Math.max(0, Math.floor(resendLeft));
    return {
      label: `Send a new code in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
      disabled: true,
      action: 'none',
    };
  }
  return { label: 'Send a new code', disabled: busy, action: 'resend' };
}
