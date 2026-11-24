import { BUSY_TEXT } from './busy.js';

/**
 * Review P1 (Ruling 432 Part C): the frame, the You page and the error block, the web and the
 * phone app alike.
 */

/**
 * Point 12: the pages that show the firm strip (the firm's name, Switch firm for 2+ firms). They
 * are the pages where the firm decides what is shown or sent: Home, the cart, checkout, the
 * orders (list, one order, the order sent), Outstanding and Documents. Every other page shows
 * the firm's name only as a small line (the web: 12 px under the logo, hidden on scroll).
 */
export const FIRM_STRIP_PAGES = [
  'home',
  'cart',
  'checkout',
  'orders',
  'order',
  'ordered',
  'outstanding',
  'documents',
] as const;

/** Point 12: does this page show the firm strip? */
export const showsFirmStrip = (page: string): boolean =>
  (FIRM_STRIP_PAGES as readonly string[]).includes(page);

/** Point 58: the page and its tab are "You" on the web and on the phone (was "Account"). */
export const YOU_LABEL = 'You';

/** Point 64: the error block, in the empty state's shape. */
export const ERROR_STATE = {
  icon: 'alert',
  title: 'We could not load this',
  action: 'Try again',
} as const;

/** Point 64: the web's offline bar, as the phone app has one. */
export const OFFLINE_TEXT = 'You are offline. Pages load again once you are back online.';

/**
 * Point 64: the error block's one reason line. Busy (429) says busy (never "check your
 * connection": the connection is fine, Ruling 431(m)); no connection says offline; anything
 * else names what did not load.
 */
export function errorReason(code: string | undefined, what: string): string {
  if (code === 'rate_limited') return BUSY_TEXT;
  if (code === 'network') return 'You are offline. Connect to the internet and try again.';
  return `${what} could not be loaded.`;
}
