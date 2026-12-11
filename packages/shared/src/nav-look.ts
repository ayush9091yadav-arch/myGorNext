import type { Role } from './roles.js';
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

/**
 * UX review 09-12-2026, H2: no answer from myGroNext. The app cannot tell the phone's own
 * internet from a myGroNext outage, so the words blame neither: they say what happened and the
 * two things to do.
 */
export const CANT_REACH_TEXT =
  'myGroNext can’t be reached right now. Check your internet, or try again in a minute.';

/** Point 64: the web's offline bar, as the phone app has one. */
export const OFFLINE_TEXT = 'You are offline. Pages load again once online.';

/**
 * Point 64: the error block's one reason line. Busy (429) says busy (never "check your
 * connection": the connection is fine, Ruling 431(m)); no answer says myGroNext cannot be
 * reached (H2: it may be the store's internet or myGroNext); anything else names what did not
 * load.
 */
export function errorReason(code: string | undefined, what: string): string {
  if (code === 'rate_limited') return BUSY_TEXT;
  if (code === 'network') return CANT_REACH_TEXT;
  return `${what} could not be loaded.`;
}

// ---------------------------------------------------------------- Ruling 433: Switch firm

/**
 * The firm line's label: "Ordering for:" on every page (owner 27-11, "text is different": one
 * label across Home, the shop, Orders, Outstanding and Documents). With ordering off (the
 * read-only pilot, or a role that may not order) nothing is ordered, so it reads "Showing:".
 */
export function firmLineLabel(_page: string, ordering = true): 'Ordering for:' | 'Showing:' {
  return ordering ? 'Ordering for:' : 'Showing:';
}

/** "Choose firm" shows a search box from this many firms. */
export const FIRM_SEARCH_MIN = 6;

export interface FirmRowView {
  id: string;
  name: string;
  /** "Bardoli · C000123": only the parts the API sent; '' when none. */
  sub: string;
  /** Ruling 446: the person's role there as a badge ("Owner"); '' when /me sent none. */
  role: string;
  current: boolean;
}

/** Ruling 446: the role badge's words (the same as the web's ROLE_NAME). */
export const ROLE_LABEL: Readonly<Record<Role, string>> = {
  owner: 'Owner',
  accounts: 'Accounts',
  purchaser: 'Purchaser',
  viewer: 'Viewer',
};

/**
 * Ruling 446 (owner 26-11-2026: "Switch firm in You is not looking proper"): the switcher speaks
 * of a "Business Partner", never a "firm" (owner 26-11-2026). Code names and API fields keep
 * `firm`. Owner 11-12-2026 (Home preview): the sheet is titled "Switch store".
 */
export const SWITCH_TITLE = 'Switch store';
export const SWITCH_SEARCH = 'Search your Business Partners';
export const SWITCH_NONE = 'No Business Partner matches.';
/** The tapped row's words while the switch runs. */
export const SWITCHING = 'Switching…';
/** The sheet's one line under the title. */
export const partnerCountText = (n: number): string => `You can work for ${n} Business Partners.`;

/**
 * The "Choose firm" rows: the current firm first, the others A to Z by name. The sub line has
 * only what the API sent (city, code); nothing is made up.
 */
export function firmRows(
  firms: readonly { id: string; name: string; code?: string; city?: string; role?: Role }[],
  currentId: string,
): FirmRowView[] {
  const row = (f: (typeof firms)[number]): FirmRowView => ({
    id: f.id,
    name: f.name,
    sub: [f.city, f.code].filter((x): x is string => !!x).join(' · '),
    role: f.role ? ROLE_LABEL[f.role] : '',
    current: f.id === currentId,
  });
  const cur = firms.filter((f) => f.id === currentId).map(row);
  const rest = firms
    .filter((f) => f.id !== currentId)
    .map(row)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return [...cur, ...rest];
}

/** The search box filters by name, city or code (case and spaces ignored). */
export function firmMatches(r: FirmRowView, term: string): boolean {
  const t = term.trim().toLowerCase().replace(/\s+/g, ' ');
  return t === '' || `${r.name} ${r.sub}`.toLowerCase().includes(t);
}

/**
 * The question before switching while the current firm's cart has units in it. A cart belongs
 * to one person in one firm (dealer.cart, unique per firm and person), so it stays saved for
 * that firm. `units` is the cart badge's own number.
 */
export function switchConfirmText(units: number, current: string, other: string): string {
  const one = units === 1;
  return `Your cart has ${units} ${one ? 'item' : 'items'} for ${current}. ${one ? 'It stays' : 'They stay'} saved for that Business Partner. Switch to ${other}?`;
}

/** The toast after a switch ("Now showing <firm>" while ordering is off). */
export const switchedText = (firm: string, ordering = true): string =>
  ordering ? `Now ordering for ${firm}` : `Now showing ${firm}`;

/** The toast's time on screen. */
export const SWITCH_TOAST_MS = 4000;

/** What the sheet says when the switch fails. */
export const SWITCH_FAILED = 'Could not switch the Business Partner. Try again.';
