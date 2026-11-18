import type { LoginSlide } from '@mygronext/shared';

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
