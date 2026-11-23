import type { PushData } from '@mygronext/shared';

/**
 * A tapped notice waiting to be opened (plan 15, Ruling 326): memory only. It survives the
 * remount of a firm switch and a sign-in, never the app or a log out.
 */
let pending: PushData | null = null;
const listeners = new Set<() => void>();

export function setPendingNotice(d: PushData): void {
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
