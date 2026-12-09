/**
 * Sign-in speed (09-12-2026): the first read of the signed-in app (`/me`), asked while the
 * "You are signed in" tick shows instead of after it. The tick used to hold the screen for
 * 1.5 s and only then ask `/me`, so every sign-in waited 1.5 s plus one round trip for nothing.
 *
 * `start()` asks now and keeps the promise; `take()` hands it out once, if it is younger than
 * `maxAgeMs`, else null (the caller asks again as before). `clear()` drops it (a sign-out: an
 * answer for one session is never used for another). The read itself is the same call with the
 * same credential, so nothing about access changes; only when it is asked.
 * Shared is built without DOM or node types; the clock is injected.
 */
export interface EarlyRead<T> {
  start(): void;
  take(): Promise<T> | null;
  clear(): void;
}

/** How long a read asked early may be used. A sign-in opens well within this. */
export const EARLY_READ_MAX_AGE_MS = 15_000;

/**
 * How long the "You are signed in" tick shows before the app opens (web and app). The tick's
 * drawing ends at 0.65 s; `/me` is asked at once, in parallel, so the wait is not added to it.
 */
export const SIGNED_IN_HOLD_MS = 700;

export function createEarlyRead<T>(
  read: () => Promise<T>,
  opts: { maxAgeMs?: number; now?: () => number } = {},
): EarlyRead<T> {
  const maxAge = opts.maxAgeMs ?? EARLY_READ_MAX_AGE_MS;
  const now = opts.now ?? (() => Date.now());
  let held: { at: number; p: Promise<T> } | null = null;
  return {
    start() {
      let p: Promise<T>;
      try {
        p = read();
      } catch (err) {
        p = Promise.reject(err);
      }
      // Nobody may take it (the screen closed): an unobserved failure is not news.
      p.catch(() => undefined);
      held = { at: now(), p };
    },
    take() {
      const h = held;
      held = null;
      return h !== null && now() - h.at <= maxAge ? h.p : null;
    },
    clear() {
      held = null;
    },
  };
}
