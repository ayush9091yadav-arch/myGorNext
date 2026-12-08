import type { Me } from '@mygronext/shared';
import { tokenStore } from '../auth/token-store';
import type { PushSwitchState } from './push';

/**
 * The gentle "Turn on notifications" reminder (owner 08-12-2026, docs/push-contract.md "Reminder").
 * Pure rules here; the card is `PushReminder`. Where it shows:
 * - `notifications`: a banner on the bell list.
 * - `home`: a small card under the first rail.
 * "Not now" hides a surface for 14 days (kept on this phone). After 3 dismissals the Home card
 * never comes back; the Notifications banner still can (it only waits out each 14 days).
 */
export type ReminderSurface = 'home' | 'notifications';

export const REMINDER_SNOOZE_DAYS = 14;
export const REMINDER_HOME_MAX_DISMISSALS = 3;
const DAY_MS = 86_400_000;

/** Per surface: snoozed until (ms since 1970, 0: not snoozed) and how often it was dismissed. */
export interface ReminderState {
  home: { until: number; count: number };
  notifications: { until: number; count: number };
}

export const EMPTY_REMINDER: ReminderState = {
  home: { until: 0, count: 0 },
  notifications: { until: 0, count: 0 },
};

/**
 * The one place that says whether this session may be reminded at all. A store session always
 * may. A brand-view session (kind 'brand', on the brand-login branch) must return false here
 * when that branch merges: a brand viewer has no store phone to register.
 */
export function reminderSessionOk(me: Pick<Me, 'role'>): boolean {
  void me; // a store session always may (a brand-view kind will say no here)
  return true;
}

export interface ReminderInput {
  surface: ReminderSurface;
  /** What `loadPush` says: 'off' or 'blocked' means push is on at the server, this build can do it and this phone is not registered. */
  push: PushSwitchState | 'loading';
  sessionOk: boolean;
  state: ReminderState;
  now: number;
}

/** Whether the reminder shows. Pure. */
export function reminderVisible(i: ReminderInput): boolean {
  if (!i.sessionOk) return false;
  if (i.push !== 'off' && i.push !== 'blocked') return false;
  const s = i.state[i.surface];
  if (i.now < s.until) return false;
  if (i.surface === 'home' && s.count >= REMINDER_HOME_MAX_DISMISSALS) return false;
  return true;
}

/** "Not now" on a surface: snoozed for 14 days and counted. Pure. */
export function reminderDismissed(
  state: ReminderState,
  surface: ReminderSurface,
  now: number,
): ReminderState {
  const s = state[surface];
  return {
    ...state,
    [surface]: { until: now + REMINDER_SNOOZE_DAYS * DAY_MS, count: s.count + 1 },
  };
}

const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

/** Reads the stored JSON; anything unreadable is the empty state (the reminder shows). Pure. */
export function parseReminderState(raw: string | null): ReminderState {
  if (raw === null) return EMPTY_REMINDER;
  try {
    const j = JSON.parse(raw) as Record<string, Record<string, unknown> | undefined> | null;
    const one = (k: ReminderSurface) => ({
      until: num(j?.[k]?.['until']),
      count: num(j?.[k]?.['count']),
    });
    return { home: one('home'), notifications: one('notifications') };
  } catch {
    return EMPTY_REMINDER;
  }
}

export async function loadReminderState(): Promise<ReminderState> {
  try {
    return parseReminderState(await tokenStore.getPushReminder());
  } catch {
    return EMPTY_REMINDER;
  }
}

/** Records a dismissal on this phone and returns the new state. Never throws. */
export async function dismissReminder(
  surface: ReminderSurface,
  now: number = Date.now(),
): Promise<ReminderState> {
  const next = reminderDismissed(await loadReminderState(), surface, now);
  try {
    await tokenStore.setPushReminder(JSON.stringify(next));
  } catch {
    // best effort: worst case it shows again
  }
  return next;
}
