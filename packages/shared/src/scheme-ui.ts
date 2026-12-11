import { formatDmy } from './money.js';
import { can, type Role } from './roles.js';
import type { NotificationLink } from './notifications.js';
import {
  REWARD_PENDING_TEXT,
  schemeRupees,
  type SchemeCard,
  type SchemeCartHint,
  type SchemeLedgerLine,
  type SchemeLineEffect,
} from './schemes.js';

/**
 * What the Schemes screens say, shared by the web and the app so a figure is worded once (owner
 * 04-12-2026). The server already made the sentences (`headline`, `gapText`, `rewardText`,
 * `chipText`, `text`); this file only adds the small words around them. Partner rules: never
 * NLC, stock, a credit limit, "firm" or "portal"; price support reads "Special support ₹1,000 /
 * unit"; the reward reads "to be confirmed by GroNext team" until GroNext chose it.
 */

/** Owner and Purchaser only: the figures are money (the API answers 403 to the others). */
export const maySeeSchemes = (role: Role): boolean => can(role, 'catalogue.price');

/** The Home card shows the closest three. */
export const SCHEME_HOME_MAX = 3;

export const SCHEME_WORDS = {
  homeTitle: 'Schemes for you',
  youTitle: 'Schemes',
  youSub: 'Your progress and rewards',
  active: 'Active',
  ended: 'Ended',
  seeAll: 'See all',
  emptyActive: 'No schemes for you right now. When GroNext starts one, it shows here.',
  emptyEnded: 'No ended schemes yet.',
  loadError: 'Schemes did not load.',
  stale: 'Scheme figures are being updated. Please check again shortly.',
  gone: 'This scheme is no longer available.',
  retry: 'Try again',
  back: 'Schemes',
  whatToBuy: 'What to buy',
  slabs: 'Rewards',
  terms: 'Terms',
  tracking: 'Scheme tracking',
  trackingEmpty: 'Nothing counted yet. Your invoices and returns in this scheme show here.',
  trackingNote:
    'Each invoice (IN) and goods return (GR) counted in this scheme. Returns in the period are taken off.',
  limit: 'Limit per store',
  readLetter: 'Read the letter',
  more: 'Show more',
  paused: 'Paused',
  endedChip: 'Ended',
  chipPrefix: 'Scheme',
  popupOpen: 'See scheme',
  popupClose: 'Not now',
  cartTitle: 'Scheme',
  seeProgress: 'See your progress',
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "15 days left", "Last day", "Ended"; null for a paused scheme (it has no clock). */
export function daysLeftText(daysLeft: number | null, status: SchemeCard['status']): string | null {
  if (status === 'paused') return null;
  if (status === 'ended' || daysLeft === null || daysLeft < 0) return 'Ended';
  if (daysLeft === 0) return 'Last day';
  return `${plural(daysLeft, 'day', 'days')} left`;
}

/** A scheme with 3 days or fewer left is shown as urgent. */
export const schemeUrgent = (c: Pick<SchemeCard, 'daysLeft' | 'status'>): boolean =>
  c.status === 'active' && c.daysLeft !== null && c.daysLeft <= 3;

/** H3 (UX review 09-12-2026): said after an amount GroNext has not confirmed yet. */
export const SCHEME_TO_CONFIRM = '(to be confirmed by GroNext team)';

/** True once GroNext has confirmed the reward (a reward choice is set on the progress). */
export const schemeRewardConfirmed = (p: { rewardChoice?: string | null }): boolean =>
  p.rewardChoice !== null && p.rewardChoice !== undefined;

/**
 * The net credit note: earned less what a later return took back; null when none. H3: until
 * GroNext confirms the reward it is "Estimated ₹… (to be confirmed by GroNext team)", never
 * "Earned" (a store reads "Earned" as money already due).
 */
export function schemeEarnedText(p: {
  earnedAmount: number;
  adjustedAmount: number;
  onHoldAmount: number;
  rewardChoice?: string | null;
}): string | null {
  const net = p.earnedAmount - p.adjustedAmount;
  if (net > 0)
    return schemeRewardConfirmed(p)
      ? `Earned ${schemeRupees(net)}`
      : `Estimated ${schemeRupees(net)} ${SCHEME_TO_CONFIRM}`;
  if (p.onHoldAmount > 0) return `${schemeRupees(p.onHoldAmount)} on hold`;
  return null;
}

export interface SchemeCardView {
  code: string;
  title: string;
  headline: string;
  /** "Valid till 19-12-2026". */
  validity: string;
  /** "15 days left" / "Last day" / "Ended"; null while paused. */
  daysLeft: string | null;
  urgent: boolean;
  status: SchemeCard['status'];
  /** The status pill: "Paused" / "Ended"; null while active. */
  pill: string | null;
  /** 0..1 for the bar; null when the scheme has no bar. */
  bar: number | null;
  /** "Add 4 more for 1 free" / "₹X more to the next slab"; null when nothing to chase. */
  gap: string | null;
  earned: string | null;
  /** "Reward: to be confirmed by GroNext team" once something is earned. */
  reward: string | null;
  /** One sentence for a screen reader. */
  label: string;
}

/** A card of the list or the Home, made of the words the server gave. */
export function schemeCardView(c: SchemeCard): SchemeCardView {
  const paused = c.status === 'paused';
  const ended = c.status === 'ended';
  const gap = paused || ended ? null : c.progress.gapText;
  const daysLeft = daysLeftText(c.daysLeft, c.status);
  const view: Omit<SchemeCardView, 'label'> = {
    code: c.code,
    title: c.title,
    headline: c.headline,
    validity: `${ended ? 'Ended' : 'Valid till'} ${formatDmy(c.validTo)}`,
    daysLeft,
    urgent: schemeUrgent(c),
    status: c.status,
    pill: paused ? SCHEME_WORDS.paused : ended ? SCHEME_WORDS.endedChip : null,
    bar: paused || ended ? null : c.progress.fraction,
    gap,
    earned: schemeEarnedText(c.progress),
    // H3: an estimate already says "to be confirmed"; the reward line would say it twice
    reward:
      c.progress.earnedAmount - c.progress.adjustedAmount > 0 &&
      !schemeRewardConfirmed(c.progress) &&
      c.progress.rewardText === REWARD_PENDING_TEXT
        ? null
        : c.progress.rewardText,
  };
  const label = [view.title, view.headline, view.pill, gap, view.earned, view.reward, daysLeft]
    .filter((x): x is string => x !== null && x !== '')
    .join('. ');
  return { ...view, label };
}

/** The product page shows this many scheme lines; the rest are "+N more schemes". */
export const PRODUCT_SCHEME_LINES = 2;

/**
 * The product page's scheme lines (ruling 07-12-2026): the first two (the server orders them by
 * reward value, biggest first) and "+N more schemes" for the rest, linking to the schemes list.
 */
export function productSchemeLines<T>(chips: readonly T[]): { shown: T[]; more: string | null } {
  const n = chips.length - PRODUCT_SCHEME_LINES;
  return {
    shown: chips.slice(0, PRODUCT_SCHEME_LINES),
    more: n > 0 ? `+${n} more ${n === 1 ? 'scheme' : 'schemes'}` : null,
  };
}

/** The first three schemes of the active tab, for Home (already ordered by the server). */
export const homeSchemes = (cards: readonly SchemeCard[]): SchemeCard[] =>
  cards.filter((c) => c.status !== 'ended').slice(0, SCHEME_HOME_MAX);

export interface LedgerLineView {
  /** "02-12-2026". */
  date: string;
  /** "IN 20088". */
  doc: string;
  label: string;
  /** "+3 units" / "-1 unit" / null. */
  units: string | null;
  /** "₹4,000" on a money line; null otherwise. */
  amount: string | null;
  tone: 'plus' | 'minus' | 'neutral';
}

const TONE: Readonly<Record<SchemeLineEffect, LedgerLineView['tone']>> = {
  counted: 'plus',
  returned: 'minus',
  free_piece: 'plus',
  earned: 'plus',
  adjusted: 'minus',
};

/** One line of the tracking table: every IN and GR, counted, returned, free piece, earned, adjusted. */
export function ledgerLineView(l: SchemeLedgerLine): LedgerLineView {
  const n = Math.abs(l.units);
  const sign = l.effect === 'returned' || l.units < 0 ? '-' : '+';
  return {
    date: formatDmy(l.date),
    doc: l.doc,
    label: l.effectLabel,
    units: n === 0 ? null : `${sign}${plural(n, 'unit', 'units')}`,
    amount: l.amount === null ? null : schemeRupees(Math.abs(l.amount)),
    tone: TONE[l.effect],
  };
}

/** The tracking line as one sentence for a screen reader. */
export function ledgerLineLabel(l: SchemeLedgerLine): string {
  const v = ledgerLineView(l);
  return [v.date, v.doc, v.label, v.units, v.amount].filter((x) => x !== null).join(', ');
}

/** The banner under the cart total / over Proceed: the best hint of the cart, or null. */
export function cartHintFor(hints: readonly SchemeCartHint[]): SchemeCartHint | null {
  const live = hints.filter((h) => h.cartUnits > 0 || h.earnsNow !== null);
  const pool = live.length > 0 ? live : [];
  if (pool.length === 0) return null;
  // One that this cart earns now first, then the one nearest to its next reward.
  return [...pool].sort(
    (a, b) =>
      Number(b.earnsNow !== null) - Number(a.earnsNow !== null) ||
      (b.fraction ?? -1) - (a.fraction ?? -1),
  )[0]!;
}

/** The cart banner's words: the short title, and the scheme title with the counting note. */
export function cartHintView(h: SchemeCartHint): { title: string; sub: string } {
  return {
    title: h.shortText ?? h.text,
    sub: [h.title, h.note].filter((x): x is string => !!x).join(' \u00b7 '),
  };
}

/** The scheme slot's progress (SchemeProgress component): title, bar, sub-line. */
export function schemeSlot(c: { title: string; fraction: number | null; text: string }): {
  title: string;
  progress: number;
  sub: string | null;
} {
  return { title: c.text, progress: c.fraction ?? 1, sub: c.title };
}

// ---------------------------------------------------------------- pop-ups (once per app open)

/**
 * At most one scheme pop-up per app open (owner 04-12-2026). The web and the app each hold one
 * gate in memory: the JavaScript runs once per open, so the flag is that. A pop-up is asked for
 * only when nothing else (the notification explainer, an update prompt) took this open's turn.
 */
export function createPopupGate(): {
  /** True the first time only; asking marks the open as used. */
  claim(): boolean;
  /** True once a pop-up (or the ask) was used this open. */
  used(): boolean;
  reset(): void;
} {
  let used = false;
  return {
    claim() {
      if (used) return false;
      used = true;
      return true;
    },
    used: () => used,
    reset() {
      used = false;
    },
  };
}

/** The path that marks a pop-up seen (its id is opaque: URL-encoded as given). */
export const popupSeenPath = (id: string): string =>
  `/schemes/popups/${encodeURIComponent(id)}/seen`;

// ---------------------------------------------------------------- notifications

export const PUSH_ASK_WORDS = {
  title: "Don't miss your orders and offers",
  /** Followed by the store's name. */
  subFor: 'Turn on notifications for',
  rowOrders: 'Order approved, invoiced and delivered',
  rowOffers: 'New offers and schemes the day they start',
  rowPayments: 'Payments received and documents ready',
  allow: 'Turn on notifications',
  settings: 'Open Settings',
  later: 'Not now',
} as const;

/** The one line left of the old Alerts settings, shown only while the phone's permission is off. */
export const NOTIFICATIONS_OFF_WORDS = {
  phone: 'Notifications are off on this phone',
  browser: 'Notifications are off in this browser',
  turnOn: 'Turn on',
  settings: 'Open settings',
  failed: 'That did not go through. Try again.',
} as const;

/** The gentle reminder to turn notifications on (owner 08-12-2026): Home card and bell banner. */
export const PUSH_REMINDER_WORDS = {
  title: 'Notifications are off',
  never: 'Turn them on to hear about new offers, orders and deliveries.',
  declined: 'Switch on "Allow Notifications" for myGroNext in your phone\'s Settings.',
  turnOn: 'Turn on',
  settings: 'Open Settings',
  notNow: 'Not now',
  failed: 'That did not go through. Try again.',
} as const;

/** Where a tapped notice goes inside the signed-in app. */
export type NoticeDestination =
  | { to: 'home' }
  | { to: 'documents'; number: string }
  | { to: 'outstanding' }
  | { to: 'offer'; id: string }
  | { to: 'product'; id: string }
  | { to: 'brand'; slug: string }
  | { to: 'scheme'; code: string }
  | { to: 'letter'; id: string }
  | { to: 'order'; id: string }
  | { to: 'deliveries' };

/**
 * The destination of a notice's link. A target this role may not open (a scheme for a role
 * without prices, a letter without letters, shop pages without the shop) is Home, as the API
 * itself does for a broadcast.
 */
export function noticeDestination(
  link: NotificationLink,
  may: { shop: boolean; schemes: boolean; letters: boolean },
): NoticeDestination {
  const home: NoticeDestination = { to: 'home' };
  switch (link.page) {
    case 'home':
      return home;
    case 'documents':
      return { to: 'documents', number: link.number };
    case 'outstanding':
      return { to: 'outstanding' };
    case 'offer':
      return may.shop ? { to: 'offer', id: link.id } : home;
    case 'product':
      return may.shop ? { to: 'product', id: link.id } : home;
    case 'brand':
      return may.shop ? { to: 'brand', slug: link.slug } : home;
    case 'scheme':
      return may.schemes ? { to: 'scheme', code: link.code } : home;
    case 'letter':
      return may.letters ? { to: 'letter', id: link.id } : home;
    case 'order':
      return { to: 'order', id: link.id };
    case 'deliveries':
      return { to: 'deliveries' };
  }
}

/** The scheme code is safe for a usage subject (letters, digits, dashes; at most 40). */
export const SCHEME_USAGE_CODE = /^[A-Za-z0-9-]{1,40}$/;

/**
 * What the first screen of an app open is (owner 04-12-2026, design review P1-7: one at a time):
 * the notification explainer when it is due, else a scheme pop-up, else nothing. A scheme pop-up
 * never follows the explainer in the same open (that open is the person's first).
 */
export function promptPlan(o: {
  pushAskDue: boolean;
  maySchemes: boolean;
}): 'push_ask' | 'scheme_popup' | 'none' {
  if (o.pushAskDue) return 'push_ask';
  return o.maySchemes ? 'scheme_popup' : 'none';
}

/** Home's compact scheme card (owner 11-12-2026: the long cards looked "big and bulky"). */
export interface SchemeCompactView {
  code: string;
  /** One line, the app ellipsises it. */
  title: string;
  /** 0..1, or null (no bar). */
  bar: number | null;
  /** "18 / 20" (units) or "₹1,12,000 / ₹5,00,000" (value); null without a next target. */
  count: string | null;
  /** "2 more → ₹30,000 CN"; null when nothing to chase. */
  next: string | null;
  /** "23 days left" / "Last day"; null while paused. */
  tag: string | null;
  /** Red only on the last day. */
  lastDay: boolean;
  /** One sentence for a screen reader. */
  label: string;
}

/** The server's reward words, short: "credit note" reads "CN" (GroNext's own term). */
const shortReward = (t: string): string =>
  t
    .replace(/\bcredit notes?\b/gi, 'CN')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Home's compact card from the server's words: the count from the units (or the value) and the
 * gap to the next reward, the next step as "N more → reward" (the part of `gapText` after its
 * colon), else `gapText` as it is. The estimate and "Reach the target" stay on the scheme's page
 * (GroNext confirms an estimate there); nothing here is a new figure.
 */
export function schemeCompactView(c: SchemeCard): SchemeCompactView {
  const v = schemeCardView(c);
  const p = c.progress;
  const live = c.status === 'active';
  const count = !live
    ? null
    : p.nextGapUnits !== null && p.nextGapUnits > 0
      ? `${p.units} / ${p.units + p.nextGapUnits}`
      : p.nextGapValue !== null && p.nextGapValue > 0
        ? `${schemeRupees(p.value)} / ${schemeRupees(p.value + p.nextGapValue)}`
        : null;
  let next: string | null = null;
  if (v.gap) {
    const colon = v.gap.indexOf(':');
    const reward = colon >= 0 ? shortReward(v.gap.slice(colon + 1)) : '';
    const more =
      p.nextGapUnits !== null && p.nextGapUnits > 0
        ? `${p.nextGapUnits} more`
        : p.nextGapValue !== null && p.nextGapValue > 0
          ? `${schemeRupees(p.nextGapValue)} more`
          : null;
    next = more !== null && reward !== '' ? `${more} → ${reward}` : shortReward(v.gap);
  }
  const lastDay = live && c.daysLeft === 0;
  const label = [v.title, count && `${count} so far`, v.gap, v.daysLeft]
    .filter((x): x is string => typeof x === 'string' && x !== '')
    .join('. ');
  return { code: c.code, title: v.title, bar: v.bar, count, next, tag: v.daysLeft, lastDay, label };
}
