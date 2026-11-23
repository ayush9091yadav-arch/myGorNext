import type { PushData } from '@mygronext/shared';

/** A tapped notice waiting to be opened (memory only; survives a firm switch, not the app). */
let pending: PushData | null = null;

export function setPendingNotice(d: PushData): void {
  pending = d;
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
