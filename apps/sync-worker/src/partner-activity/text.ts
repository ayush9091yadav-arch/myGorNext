/** Plain-English wording of what myGroNext recorded. Staff-facing; "store", never "firm". */

export const KIND_LABEL: Readonly<Record<string, string>> = {
  login: 'Sign-ins',
  session_resume: 'App or web opens (session resumed)',
  search: 'Searches',
  product_view: 'Product views',
  category_view: 'Category views',
  group_view: 'Product group views',
  brand_view: 'Brand views',
  offer_view: 'Offers viewed',
  offer_list_view: 'Offer list opened',
  offer_explain_view: 'Offer explained to customer (opened)',
  offer_explain_share: 'Offer explained to customer (shared)',
  cart_add: 'Added to cart',
  cart_remove: 'Removed from cart',
  cart_qty: 'Cart quantity changed',
  wishlist_add: 'Added to wish list',
  wishlist_remove: 'Removed from wish list',
  save_for_later: 'Saved for later',
  move_to_cart: 'Moved to cart',
  order_view: 'Orders opened',
  document_view: 'Documents opened',
  document_download: 'Document PDFs downloaded',
  ledger_view: 'Ledger views (retired)',
  ledger_download: 'Ledger downloads (retired)',
  outstanding_view: 'Outstanding opened',
  notification_open: 'Notifications read',
  letter_view: 'Letters opened',
  letter_download: 'Letters downloaded',
  announcement_dismiss: 'Announcements dismissed',
  scheme_view: 'Schemes viewed',
  scheme_join: 'Schemes joined',
  scheme_progress_view: 'Scheme progress viewed',
  search_history_clear: 'Search history cleared',
};

/** Rows always listed in the summary, even with a zero. */
export const CORE_KINDS = [
  'login',
  'session_resume',
  'product_view',
  'search',
  'cart_add',
  'document_download',
  'document_view',
  'offer_view',
  'notification_open',
] as const;

export const labelOf = (kind: string): string =>
  KIND_LABEL[kind] ?? kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const ISSUE_TYPE: Readonly<Record<string, string>> = {
  missing_item: 'a missing item',
  damaged_item: 'a damaged item',
  wrong_item: 'a wrong item',
  delivery_delay: 'a delivery delay',
  invoice_price: 'an invoice price',
  other: 'something else',
  ledger_mismatch: 'a ledger mismatch',
  document_missing: 'a missing document',
  delivery: 'a delivery',
  login: 'a login',
  privacy: 'privacy',
};

const AUDIT_TEXT: Readonly<Record<string, string>> = {
  'login.ok': 'Signed in on a known device',
  'login.new_device': 'Signed in on a new device (with a code)',
  'login.review': 'Store review sign-in',
  'device.removed': 'Removed a device',
  'device.evicted': 'A device was signed out (device limit reached)',
  'firm.switch': 'Switched to another store',
  'push.on': 'Turned phone notifications on',
  'push.off': 'Turned phone notifications off',
  'sessions.logout_all': 'Signed out of every device',
  'session.abroad': 'Session used from outside India',
  'document.pdf': 'Opened a document PDF',
};

/** Audit actions the timeline leaves out: page loads, and what analytics or the order tables already show. */
export const AUDIT_SKIP_SQL =
  "(e.action ~ '\\.(view|list)$' OR e.action ~ '^(cart|wishlist|order|orders|issues)\\.' OR e.action LIKE 'admin.%')";

const clip = (s: string | null, n: number): string => (s ?? '').slice(0, n);
const q = (s: string | null): string => `“${clip(s, 120)}”`;
const plural = (n: number | null, one: string, many: string): string =>
  n === null ? '' : ` (${n} ${n === 1 ? one : many})`;

export interface RawRow {
  src: string;
  k: string;
  s1: string | null;
  s2: string | null;
  s3: string | null;
  n: number | null;
}

export function describe(r: RawRow): string {
  const item = (): string =>
    r.s1 !== null ? `${clip(r.s1, 64)}${r.s2 !== null ? ` ${clip(r.s2, 80)}` : ''}` : 'an item';
  if (r.src === 'u') return AUDIT_TEXT[r.k] ?? `Account action: ${clip(r.k, 60)}`;
  if (r.src === 'o')
    return `Placed order ${clip(r.s1, 30)} (${r.n ?? 0} ${r.n === 1 ? 'line' : 'lines'}), now ${clip(r.s2, 20).replace(/_/g, ' ')}`;
  if (r.src === 'c')
    return `Asked to ${r.k === 'cancel' ? 'cancel' : 'change'} order ${clip(r.s1, 30)}`;
  if (r.src === 'i')
    return `Raised a problem with order ${clip(r.s1, 30)}: ${ISSUE_TYPE[r.k] ?? 'something else'}`;
  if (r.src === 'p') return `Reported a problem: ${ISSUE_TYPE[r.k] ?? 'something else'}`;
  switch (r.k) {
    case 'login':
      return 'Signed in';
    case 'session_resume':
      return `Opened myGroNext (${r.s3 === 'app' ? 'app' : 'web'})`;
    case 'search':
      return `Searched for ${q(r.s1)}${plural(r.n, 'result', 'results')}`;
    case 'product_view':
      return `Viewed product ${item()}`;
    case 'category_view':
      return 'Viewed a category';
    case 'group_view':
      return 'Viewed a product group';
    case 'brand_view':
      return 'Viewed a brand';
    case 'offer_view':
      return 'Viewed an offer';
    case 'offer_list_view':
      return 'Opened the offers list';
    case 'offer_explain_view':
      return 'Opened "Explain to customer" on an offer';
    case 'offer_explain_share':
      return 'Shared an offer explanation';
    case 'cart_add':
      return r.s1 === null && r.n !== null
        ? `Bought again: added ${r.n} lines to the cart`
        : `Added ${item()} to the cart${plural(r.n, 'unit', 'units')}`;
    case 'cart_remove':
      return `Removed ${item()} from the cart`;
    case 'cart_qty':
      return `Changed the quantity of ${item()}${plural(r.n, 'unit', 'units')}`;
    case 'wishlist_add':
      return `Added ${item()} to the wish list`;
    case 'wishlist_remove':
      return `Removed ${item()} from the wish list`;
    case 'save_for_later':
      return `Saved ${item()} for later`;
    case 'move_to_cart':
      return `Moved ${item()} to the cart`;
    case 'order_view':
      return 'Opened an order';
    case 'document_view':
      return `Opened document ${clip(r.s1, 40)}`;
    case 'document_download':
      return `Downloaded document ${clip(r.s1, 40)}`;
    case 'outstanding_view':
      return 'Opened Outstanding';
    case 'notification_open':
      return 'Read a notification';
    case 'letter_view':
      return 'Opened a letter';
    case 'letter_download':
      return 'Downloaded a letter';
    case 'announcement_dismiss':
      return 'Dismissed an announcement';
    case 'search_history_clear':
      return 'Cleared the search history';
    default:
      return labelOf(r.k);
  }
}

export const LOGIN_RESULT_TEXT: Readonly<Record<string, string>> = {
  success: 'Signed in',
  success_new_device: 'Signed in (new device)',
  review: 'Store review sign-in',
  code_sent: 'Login code sent',
  wrong_code: 'Wrong code',
  locked: 'Locked after too many tries',
};
