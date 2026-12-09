import { CANT_REACH_TEXT, OFFLINE_MAX_AGE_MS } from '@mygronext/shared';

/**
 * Block-gaps ruling (08-12-2026). Two rules on the phone's last successful signed-in contact with
 * the server (`queryCache.lastContactAt()`):
 *  1. Back in the foreground after more than 5 minutes: ask `/me` again, so a blocked person is
 *     signed out (401) within minutes even on a screen that never reloads by itself.
 *  2. Offline copies open only while the last contact is under 48 hours old; after that the app
 *     shows "Connect to the internet to continue" and no data.
 */
export const FOREGROUND_RECHECK_MS = 5 * 60_000;
export const OFFLINE_LIMIT_MS = OFFLINE_MAX_AGE_MS;

/** True when the app should ask the server again now (no known contact counts as old). */
export function recheckDue(lastContactAt: number | null, now: number): boolean {
  return lastContactAt === null || now - lastContactAt >= FOREGROUND_RECHECK_MS;
}

/** True when saved copies may no longer be shown without a connection. */
export function offlineExpired(lastContactAt: number | null, now: number): boolean {
  return lastContactAt === null || now - lastContactAt > OFFLINE_LIMIT_MS;
}

// H2 (UX review 09-12-2026): the same neutral words as every other "no answer".
export const CONNECT_TO_CONTINUE = CANT_REACH_TEXT;
