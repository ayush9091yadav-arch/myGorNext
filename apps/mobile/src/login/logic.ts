import {
  type FirmChoice,
  type LoginSlide,
  type LoginWait,
  SLIDE_AUTO_MS,
  slideAutoAdvance,
  loginHint,
  OTP_LENGTH,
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

/**
 * Ruling 434 (amends 392): the number step's layout on a phone, in points. The logo row, then the
 * still scene (full width, at most 164 pt: Fable's must-fix 1) and its one-line headline, then
 * the form. The band takes at most 40% of the screen, and only what the form leaves: title, lede,
 * label, field, message line and the 48 pt button always fit above the fold. With the keyboard
 * up the band goes, so "Get code" stays above the keys.
 */
export const LOGIN_LOGO_ROW = 56;
/** The headline under the scene: 14 pt above one line of 24, and 2 spare. */
export const LOGIN_HEAD = 40;
/** The scene's width over its height (1400 x 620). */
const SCENE_RATIO = 1400 / 620;
/** The scene is never taller than this on a phone. */
export const LOGIN_SCENE_MAX = 164;
/** The form down to the bottom of "Get code": 20 + 37 + 36 + 28 + 52 + 26 + 56, and 15 spare. */
export const LOGIN_FORM_MIN = 270;
/** A scene shorter than this is not worth showing (very short screens, large text). */
const MIN_FRAME = 110;

export interface LoginLayoutInput {
  width: number;
  height: number;
  /** Safe-area insets. */
  top: number;
  bottom: number;
  /** The keyboard's height, 0 when it is down. */
  keyboard: number;
  /** The side gutter (16 or 20). */
  gutter: number;
}
export interface LoginLayout {
  /** The scene's height (full width); 0 = no scene and no headline. */
  frame: number;
  /** The whole band: scene and headline. */
  band: number;
  /** Where the form starts, from the top of the screen. */
  formTop: number;
  /** Where "Get code" ends at the latest. */
  formBottom: number;
}

export function loginLayout(i: LoginLayoutInput): LoginLayout {
  const head = i.top + LOGIN_LOGO_ROW;
  const none = { frame: 0, band: 0, formTop: head, formBottom: head + LOGIN_FORM_MIN };
  if (i.keyboard > 0) return none;
  const room = Math.min(Math.floor(i.height * 0.4), i.height - i.bottom - head - LOGIN_FORM_MIN);
  const frame = Math.floor(Math.min(i.width / SCENE_RATIO, LOGIN_SCENE_MAX, room - LOGIN_HEAD));
  if (frame < MIN_FRAME) return none;
  const band = frame + LOGIN_HEAD;
  return { frame, band, formTop: head + band, formBottom: head + band + LOGIN_FORM_MIN };
}

/**
 * Ruling 392: the delay before the carousel moves on by itself, or null when it must not (Reduce
 * Motion, a finger on it, the app in the background, one slide).
 */
export function slideAutoDelay(s: {
  count: number;
  reduced: boolean;
  paused: boolean;
  hidden?: boolean;
}): number | null {
  return slideAutoAdvance(s) ? SLIDE_AUTO_MS : null;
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
  return url === 'about:blank' || url === 'about:srcdoc' || url.startsWith(CLOUDFLARE);
}

/**
 * react-native-webview's own `originWhitelist` runs BEFORE onShouldStartLoadWithRequest, for
 * every navigation (iOS includes subframes), and hands any URL that does not match to
 * Linking.openURL, i.e. Safari. The Cloudflare iframe is not on the portal origin, so a
 * portal-only whitelist threw the challenge out of the app (blank challenges.cloudflare.com
 * page). `*` switches that library step off, so nothing can ever be opened outside the app;
 * allowTurnstileLoad above is then the only gate and a refused load is simply cancelled.
 */
export const TURNSTILE_ORIGIN_WHITELIST = ['*'];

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
  if (mode === 'code')
    return { label: 'Sign in', disabled: digits < OTP_LENGTH || busy, action: 'verify' };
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
