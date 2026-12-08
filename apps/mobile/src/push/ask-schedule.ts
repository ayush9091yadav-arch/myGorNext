import { tokenStore } from '../auth/token-store';

/**
 * When the full-screen "Turn on notifications" ask comes back (owner 08-12-2026): at most once a
 * day on a phone, until push is on; after 5 taps of "Not now" only every 7 days. Pure rules plus
 * a small JSON on the phone (no partner data).
 */
export const ASK_EVERY_DAYS = 1;
export const ASK_SLOW_AFTER = 5;
export const ASK_SLOW_DAYS = 7;
const DAY_MS = 86_400_000;

export interface AskState {
  /** When it was last shown (ms since 1970; 0: never). */
  last: number;
  /** How often "Not now" (or the cross) was tapped. */
  count: number;
}

export const EMPTY_ASK: AskState = { last: 0, count: 0 };

/** Whether the ask may show now. Pure. */
export function askScheduleDue(state: AskState, now: number): boolean {
  const days = state.count >= ASK_SLOW_AFTER ? ASK_SLOW_DAYS : ASK_EVERY_DAYS;
  return now - state.last >= days * DAY_MS;
}

const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

/** Reads the stored JSON; anything unreadable is the empty state (the ask is due). Pure. */
export function parseAskState(raw: string | null): AskState {
  if (raw === null) return EMPTY_ASK;
  try {
    const j = JSON.parse(raw) as Record<string, unknown> | null;
    return { last: num(j?.['last']), count: num(j?.['count']) };
  } catch {
    return EMPTY_ASK;
  }
}

export async function loadAskState(): Promise<AskState> {
  try {
    return parseAskState(await tokenStore.getPushAskState());
  } catch {
    return EMPTY_ASK;
  }
}

async function save(next: AskState): Promise<void> {
  try {
    await tokenStore.setPushAskState(JSON.stringify(next));
  } catch {
    // best effort: worst case it shows again
  }
}

/** The ask is on screen now: it will not show again for a day (even if the app is closed). */
export async function recordAskShown(now: number = Date.now()): Promise<void> {
  await save({ ...(await loadAskState()), last: now });
}

/** "Not now" or the cross. */
export async function recordAskDismissed(now: number = Date.now()): Promise<void> {
  const s = await loadAskState();
  await save({ last: now, count: s.count + 1 });
}
