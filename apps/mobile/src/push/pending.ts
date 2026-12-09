import type { PushData } from '@mygronext/shared';

/**
 * A tapped notice waiting to be opened (plan 15, Ruling 326): memory only. It survives the
 * remount of a firm switch and a sign-in, never the app or a log out.
 */
let pending: PushData | null = null;
const listeners = new Set<() => void>();

/** The same tap arriving twice (the live event and the last-response read) within this window is one. */
const SAME_TAP_MS = 3000;
let lastSet: { key: string; at: number } | null = null;
let flight: string | null = null;

export function setPendingNotice(d: PushData, now: number = Date.now()): void {
  const key = `${d.firm}:${d.n}`;
  if (lastSet !== null && lastSet.key === key && now - lastSet.at < SAME_TAP_MS) return;
  lastSet = { key, at: now };
  pending = d;
  for (const l of listeners) l();
}
export function takePendingNotice(): PushData | null {
  const d = pending;
  pending = null;
  return d;
}
export function peekPendingNotice(): PushData | null {
  return pending;
}
export function clearPendingNotice(): void {
  pending = null;
  lastSet = null;
  flight = null;
}
/** Called when a notice is tapped while the app runs; returns the unsubscribe. */
export function onPendingNotice(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * What the signed-in app does with a tapped notice: open it (the open firm), switch to its firm
 * first (another firm of mine), or open the list (a firm that is not mine).
 */
export function noticeAction(
  d: PushData,
  me: { firm: { id: string }; firms: readonly { id: string }[] },
): 'open' | 'switch' | 'list' {
  if (d.firm === me.firm.id) return 'open';
  return me.firms.some((f) => f.id === d.firm) ? 'switch' : 'list';
}

/** What a signed-in Home gives `routeNotice` to act with. */
export interface NoticeDeps {
  /**
   * Switch to another firm of mine; false when it did not switch. 'busy': another switch of this
   * Home is already running (bug hunt 09-12-2026, M3): the notice stays pending and the Home that
   * comes after that switch runs it.
   */
  switchTo(firmId: string): Promise<boolean | 'busy'>;
  /** Open the notification list, on the notice `n` when given. */
  open(n: string | null): void;
}

/**
 * Run the tapped notice, if any (plan 15, Ruling 326; amended 08-12-2026). Called by every Home on
 * mount, whenever its `me` changes (the 5-minute re-check, a switch) and when a tap arrives, so it
 * must be safe to call again at any moment:
 * - a switch already running for that firm is never started twice, and a repeat call never
 *   clears the notice (before, the second call lost the "already switching" answer, took it as a
 *   failed switch and dropped the notice);
 * - the notice stays pending until it is opened, or its switch failed (then the list opens);
 * - the Home of the new firm finds it still pending and opens it, once;
 * - a tap that arrives while that Home is already switching (the person picked a store by hand
 *   a moment ago) is not lost: it stays pending for the Home that comes next.
 */
export function routeNotice(
  me: { firm: { id: string }; firms: readonly { id: string }[] },
  deps: NoticeDeps,
): void {
  const d = pending;
  if (d === null) return;
  const act = noticeAction(d, me);
  if (act === 'switch') {
    if (flight === d.firm) return;
    flight = d.firm;
    void deps.switchTo(d.firm).then(
      (ok) => {
        if (flight === d.firm) flight = null;
        if (ok === true || ok === 'busy' || pending !== d) return;
        pending = null;
        deps.open(null);
      },
      () => {
        if (flight === d.firm) flight = null;
        if (pending !== d) return;
        pending = null;
        deps.open(null);
      },
    );
    return;
  }
  pending = null;
  flight = null;
  deps.open(act === 'open' ? d.n : null);
}
