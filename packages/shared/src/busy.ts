/**
 * Review P0 points 62 and 63: when the API is busy (429 rate_limited).
 *
 * - A product page fetched ahead (a card coming into view or hovered) says so with the
 *   `x-prefetch: 1` header; the API counts it in its own small bucket (product pages only), so
 *   look-ahead never spends the budget of the pages the dealer opens.
 * - A page the dealer opened that is refused waits the seconds the API states (at most
 *   BUSY_WAIT_MAX_S) and asks once more before it shows anything.
 * - What it says is that myGroNext is busy, never "check your connection": the connection is
 *   fine.
 */
export const PREFETCH_HEADER = 'x-prefetch';

/** The longest a page waits for its one quiet retry, in seconds. */
export const BUSY_WAIT_MAX_S = 30;

/** Seconds to wait before the one retry: the API's Retry-After, from 1 to BUSY_WAIT_MAX_S. */
export function busyWait(retryAfterSeconds: number | undefined): number {
  const s = Number.isFinite(retryAfterSeconds) ? Math.ceil(retryAfterSeconds as number) : 5;
  return Math.min(Math.max(s, 1), BUSY_WAIT_MAX_S);
}

/** A page's line when it is still refused after the retry. */
export const BUSY_TEXT = 'myGroNext is busy. Try again in a moment.';

/** The whole app's line while /me is refused, with the countdown to the next try. */
export function busyCountdown(seconds: number): string {
  return seconds > 0
    ? `myGroNext is busy. Trying again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`
    : 'myGroNext is busy. Trying again now.';
}
