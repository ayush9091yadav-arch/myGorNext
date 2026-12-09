import { CATEGORY_NAMES } from './catalogue.js';
import { formatDmy } from './money.js';
import {
  SCHEME_TO_CONFIRM,
  SCHEME_WORDS,
  daysLeftText,
  ledgerLineView,
  schemeRewardConfirmed,
  schemeUrgent,
  type LedgerLineView,
} from './scheme-ui.js';
import {
  REWARD_CHOICE_LABEL,
  schemeRupees,
  type SchemeDetail,
  type SchemeKind,
  type SchemeLedgerLine,
  type SchemeSlabView,
} from './schemes.js';

/**
 * The scheme page (owner 04-12-2026, v2: "opening a scheme page should be very nice"): small
 * pure views worked out on the phone or in the browser from the answer of `GET /v1/schemes/:code`.
 * Nothing here is new information: every figure is the API's own, regrouped or multiplied (the
 * support on the bills is units x support per unit). Shared by the web and the app.
 */

export const SCHEME_PAGE_WORDS = {
  shopCta: 'Shop scheme products',
  seeAll: (n: number) => `See all ${n} products`,
  yourReward: 'Your reward',
  pending: 'To be confirmed by GroNext team',
  confirmed: 'Confirmed by GroNext team',
  settled: 'Settled',
  waiting: (n: number) => `${n} ${n === 1 ? 'reward' : 'rewards'} waiting for GroNext team`,
  onBill: 'Already on your bill',
  pausedNote: 'This scheme is paused.',
  endedNote: 'This scheme has ended.',
  topReached: 'Top slab reached',
  termsCount: (n: number) => `${n} ${n === 1 ? 'term' : 'terms'}`,
} as const;

/** One look per kind: a word for the tag, a tone of the Home banners (0 amber, 1 blue, 2 green), an icon. */
export type SchemeIcon = 'gift' | 'trophy' | 'rupee';
export const SCHEME_KIND_LOOK: Readonly<
  Record<SchemeKind, { label: string; tone: 0 | 1 | 2; icon: SchemeIcon }>
> = {
  buy_x_get_y: { label: 'Buy more, get free', tone: 0, icon: 'gift' },
  target_slab: { label: 'Target scheme', tone: 1, icon: 'trophy' },
  price_support: { label: 'Special support', tone: 2, icon: 'rupee' },
};

type Detail = Pick<
  SchemeDetail,
  | 'kind'
  | 'status'
  | 'brand'
  | 'category'
  | 'daysLeft'
  | 'slabs'
  | 'progress'
  | 'items'
  | 'headline'
>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const units = (n: number) => plural(n, 'unit', 'units');

/** The block slab of a buy X get Y (the first with a block size). */
const blockSlab = (d: Pick<Detail, 'slabs'>): SchemeSlabView | undefined =>
  d.slabs.find((s) => s.blockSize !== null && s.blockSize > 0);

/** The icon of what this scheme gives: a CN-only buy X get Y gives money, not a gift. */
export function schemeIcon(d: Pick<Detail, 'kind' | 'slabs'>): SchemeIcon {
  if (d.kind === 'buy_x_get_y') return blockSlab(d)?.freeUnits ? 'gift' : 'rupee';
  return SCHEME_KIND_LOOK[d.kind].icon;
}

/** The tags under the title: the kind, the brand and the category, each when known. */
export function schemeTags(d: Pick<Detail, 'kind' | 'brand' | 'category'>): string[] {
  return [
    SCHEME_KIND_LOOK[d.kind].label,
    d.brand,
    d.category === null ? null : CATEGORY_NAMES[d.category],
  ].filter((x): x is string => x !== null && x !== '');
}

/** The countdown chip: "15 days left" (urgent at 3 or fewer), "Paused", "Ended". */
export function schemeCountdown(d: Pick<Detail, 'status' | 'daysLeft'>): {
  text: string;
  tone: 'normal' | 'urgent' | 'paused' | 'ended';
} {
  if (d.status === 'paused') return { text: SCHEME_WORDS.paused, tone: 'paused' };
  const text = daysLeftText(d.daysLeft, d.status) ?? SCHEME_WORDS.endedChip;
  if (text === 'Ended') return { text, tone: 'ended' };
  return { text, tone: schemeUrgent(d) ? 'urgent' : 'normal' };
}

// ---------------------------------------------------------------- buy X get Y: the block meter

export interface BlockMeter {
  /** Units in one block (buy 6: 6). */
  size: number;
  /** Units counted in the block now being filled (0..size-1). */
  filled: number;
  /** Units still to add for the next reward. */
  gap: number;
  /** Blocks completed (rewards earned). */
  done: number;
  /** One cell per unit when the block is small enough to draw so (12 or fewer); else null (a bar). */
  cells: number | null;
  /** 0..1 of the block filled. */
  fraction: number;
  /** "2 rewards earned"; null when none yet. */
  doneText: string | null;
  /** For a screen reader: "2 of 6 units in this block. 2 rewards earned." */
  label: string;
}

/** The most cells drawn one per unit. */
export const BLOCK_CELLS_MAX = 12;
/** The most reward badges drawn; more show as "+N". */
export const BLOCK_BADGES_MAX = 5;

/**
 * Where the store stands in its current block: the feed's own gap when it sent one, else the
 * units counted modulo the block. Null for any other kind or a scheme without a block size.
 */
export function blockMeter(d: Pick<Detail, 'kind' | 'slabs' | 'progress'>): BlockMeter | null {
  if (d.kind !== 'buy_x_get_y') return null;
  const s = blockSlab(d);
  if (s === undefined || s.blockSize === null) return null;
  const size = s.blockSize;
  const p = d.progress;
  const gap =
    p.nextGapUnits !== null && p.nextGapUnits > 0 && p.nextGapUnits <= size
      ? p.nextGapUnits
      : size - (((p.units % size) + size) % size);
  const done = Math.max(0, p.blocksDone);
  // The achieved cycle (ruling 07-12-2026): a block just completed shows full, not 0 of N.
  const filled = done > 0 && gap >= size ? size : Math.min(size - 1, Math.max(0, size - gap));
  const doneText = done > 0 ? `${plural(done, 'reward', 'rewards')} earned` : null;
  return {
    size,
    filled,
    gap,
    done,
    cells: size <= BLOCK_CELLS_MAX ? size : null,
    fraction: filled / size,
    doneText,
    label: [`${filled} of ${units(size)} in this block`, doneText].filter(Boolean).join('. '),
  };
}

/** The reward badges to draw (at most BLOCK_BADGES_MAX) and how many more are not drawn. */
export function rewardBadges(done: number): { shown: number; more: number } {
  const n = Math.max(0, Math.floor(done));
  const shown = Math.min(n, BLOCK_BADGES_MAX);
  return { shown, more: n - shown };
}

// ---------------------------------------------------------------- target slabs: the track

export interface SlabStop {
  /** The threshold (rupees or units). */
  at: number;
  /** "₹5 L" / "10 units": the mark under the track. */
  short: string;
  /** "₹5,00,000 and above" / "10-19 units" / "20+ units": the ladder's line. */
  from: string;
  /** "₹10,000 credit note". */
  reward: string;
  /** The slab's own line ("₹5,00,000 and above: ₹10,000 credit note"). */
  label: string;
  reached: boolean;
  /** The first slab not reached yet. */
  next: boolean;
  /** 0..1 along the track. */
  pos: number;
  /**
   * Drawn on the track (its dot and its mark). A ladder of more than SLAB_TRACK_MARKS_MAX stops
   * marks only the next, the top and the first, each far enough from the others to read; the
   * ladder below the track still lists every slab (test 07-12-2026: 50 slabs were a smear).
   */
  mark: boolean;
}

/** Up to this many stops, every one is drawn on the track. */
export const SLAB_TRACK_MARKS_MAX = 6;
/** Marks closer than this (share of the track) are not both drawn on a long ladder. */
const SLAB_MARK_GAP = 0.12;

export interface SlabTrack {
  byValue: boolean;
  /** Where the store is: rupees or units counted. */
  have: number;
  /** "₹6,12,000" / "18 units". */
  haveText: string;
  /** 0..1 along the track. */
  pos: number;
  stops: SlabStop[];
  /** Still to add for the next slab; null at the top. */
  gap: number | null;
  /** The big words: "₹3,88,000 more" / "2 more units" / "Top slab reached". */
  gapText: string;
  /** What the next slab gives; null at the top. */
  nextReward: string | null;
  /** For a screen reader. */
  label: string;
}

/**
 * Indian short money for a mark on the track: ₹5 L, ₹12.5 L, ₹1 Cr; below a lakh, in full.
 */
export function shortRupees(n: number): string {
  const a = Math.abs(n);
  const trim = (x: number) => String(Math.round(x * 10) / 10);
  if (a >= 1e7) return `₹${trim(a / 1e7)} Cr`;
  if (a >= 1e5) return `₹${trim(a / 1e5)} L`;
  return schemeRupees(a);
}

/**
 * The slab track of a target scheme (or a price support with volume slabs): the stops in order,
 * where the store is and what is left to the next. Null when the scheme has no thresholds.
 */
export function slabTrack(d: Pick<Detail, 'kind' | 'slabs' | 'progress'>): SlabTrack | null {
  if (d.kind === 'buy_x_get_y') return null;
  const byValue =
    !d.slabs.some((s) => s.fromUnits !== null && s.fromUnits > 0) &&
    d.slabs.some((s) => s.fromValue !== null && s.fromValue > 0);
  const raw = d.slabs
    .map((s) => ({ s, at: byValue ? s.fromValue : s.fromUnits }))
    .filter((x): x is { s: SchemeSlabView; at: number } => x.at !== null && x.at > 0)
    .sort((a, b) => a.at - b.at);
  if (raw.length === 0) return null;
  const p = d.progress;
  const have = Math.max(0, byValue ? p.value : p.units);
  const top = raw[raw.length - 1]!.at;
  const nextAt = raw.find((x) => !(x.s.reached || have >= x.at))?.at ?? null;
  const stops: SlabStop[] = raw.map(({ s, at }) => ({
    at,
    short: byValue ? shortRupees(at) : units(at),
    from: byValue
      ? `${schemeRupees(at)} and above`
      : s.toUnits !== null && s.toUnits > at
        ? `${at}-${s.toUnits} units`
        : `${at}+ units`,
    reward: s.reward,
    label: s.label,
    reached: s.reached || have >= at,
    next: at === nextAt,
    pos: at / top,
    mark: true,
  }));
  if (stops.length > SLAB_TRACK_MARKS_MAX) {
    const kept: SlabStop[] = [];
    const want = [stops.find((x) => x.next), stops[stops.length - 1], stops[0]];
    for (const x of want)
      if (x !== undefined && kept.every((k) => Math.abs(k.pos - x.pos) >= SLAB_MARK_GAP))
        kept.push(x);
    for (const x of stops) x.mark = kept.includes(x);
  }
  const next = stops.find((x) => x.next) ?? null;
  const feedGap = byValue ? p.nextGapValue : p.nextGapUnits;
  const gap =
    next === null ? null : feedGap !== null && feedGap > 0 ? feedGap : Math.max(0, next.at - have);
  const haveText = byValue ? schemeRupees(have) : units(have);
  const gapText =
    gap === null
      ? SCHEME_PAGE_WORDS.topReached
      : byValue
        ? `${schemeRupees(gap)} more`
        : `${gap} more ${gap === 1 ? 'unit' : 'units'}`;
  return {
    byValue,
    have,
    haveText,
    pos: Math.min(1, have / top),
    stops,
    gap,
    gapText,
    nextReward: next?.reward ?? null,
    label: [
      `${haveText} counted`,
      next === null ? SCHEME_PAGE_WORDS.topReached : `${gapText} for ${next.reward}`,
    ].join('. '),
  };
}

// ---------------------------------------------------------------- price support

export interface SupportView {
  /** Support per unit now (the reached slab's, or the only one); null while below every slab. */
  perUnit: number | null;
  /** The best support any slab gives. */
  best: number;
  /** Units counted x support per unit; null when no per-unit figure applies yet. */
  total: number | null;
  units: number;
}

/** What a price support gives the store: per unit, and on the units counted so far. */
export function supportView(d: Pick<Detail, 'kind' | 'slabs' | 'progress'>): SupportView | null {
  if (d.kind !== 'price_support') return null;
  const withSupport = d.slabs.filter((s) => (s.supportPerUnit ?? 0) > 0);
  if (withSupport.length === 0) return null;
  const best = Math.max(...withSupport.map((s) => s.supportPerUnit ?? 0));
  const flat = withSupport.every((s) => s.fromUnits === null && s.fromValue === null);
  const reached = withSupport.filter((s) => s.reached);
  const perUnit = flat
    ? withSupport[0]!.supportPerUnit
    : reached.length > 0
      ? Math.max(...reached.map((s) => s.supportPerUnit ?? 0))
      : null;
  const n = Math.max(0, d.progress.units);
  return { perUnit, best, total: perUnit === null ? null : n * perUnit, units: n };
}

// ---------------------------------------------------------------- stat tiles

export interface SchemeStat {
  key: 'counted' | 'value' | 'rewards' | 'support' | 'earned' | 'held' | 'adjusted';
  label: string;
  value: string;
  sub: string | null;
  tone: 'plain' | 'plus' | 'minus';
}

/** The compact figures under the progress: counted, rewards, credit note earned, on hold, adjusted. */
export function schemeStats(d: Pick<Detail, 'kind' | 'slabs' | 'progress'>): SchemeStat[] {
  const p = d.progress;
  const out: SchemeStat[] = [];
  const track = slabTrack(d);
  const sup = supportView(d);
  if (track?.byValue) {
    out.push({
      key: 'value',
      label: 'Counted',
      value: schemeRupees(p.value),
      sub: units(p.units),
      tone: 'plain',
    });
  } else {
    out.push({
      key: 'counted',
      label: d.kind === 'price_support' ? 'Units bought' : 'Counted',
      value: units(p.units),
      sub: null,
      tone: 'plain',
    });
  }
  // H3 (UX review 09-12-2026): nothing reads "earned" until GroNext confirms the reward.
  const confirmed = schemeRewardConfirmed(p);
  if (d.kind === 'buy_x_get_y')
    out.push({
      key: 'rewards',
      label: confirmed ? 'Rewards earned' : 'Rewards reached',
      value: String(Math.max(0, p.blocksDone)),
      sub: null,
      tone: 'plain',
    });
  if (sup && sup.total !== null && sup.total > 0)
    out.push({
      key: 'support',
      label: 'Support on your bills',
      value: schemeRupees(sup.total),
      sub: null,
      tone: 'plus',
    });
  const adjusted = Math.abs(p.adjustedAmount);
  if (p.earnedAmount > 0)
    out.push({
      key: 'earned',
      label: confirmed ? 'Credit note earned' : 'Estimated credit note',
      value: schemeRupees(p.earnedAmount),
      sub:
        [
          adjusted > 0 ? `Net ${schemeRupees(Math.max(0, p.earnedAmount - adjusted))}` : null,
          confirmed ? null : SCHEME_TO_CONFIRM,
        ]
          .filter((x): x is string => x !== null)
          .join(' ') || null,
      tone: 'plus',
    });
  if (p.onHoldAmount > 0)
    out.push({
      key: 'held',
      label: 'On hold',
      value: schemeRupees(p.onHoldAmount),
      sub: null,
      tone: 'plain',
    });
  if (adjusted > 0)
    out.push({
      key: 'adjusted',
      label: 'Adjusted for returns',
      value: `−${schemeRupees(adjusted)}`,
      sub: null,
      tone: 'minus',
    });
  return out;
}

// ---------------------------------------------------------------- the reward card

export interface RewardCardView {
  status: 'pending' | 'confirmed' | 'settled';
  pill: string;
  /** "Each reward: 1 free LED TV or ₹12,000 credit note" / "Slab reached: ₹10,000 credit note". */
  what: string | null;
  /** "Reward: Credit note" once GroNext chose; null before. */
  choice: string | null;
  /** "1 reward waiting for GroNext team"; null when none waits. */
  waiting: string | null;
}

/**
 * The reward card, once something is earned (or settled). The partner never chooses: the
 * reward reads "to be confirmed by GroNext team" until GroNext chose it.
 */
export function rewardCardView(
  d: Pick<Detail, 'kind' | 'slabs' | 'progress'>,
): RewardCardView | null {
  const p = d.progress;
  const earned = p.blocksDone > 0 || p.blocksWaitingChoice > 0 || p.earnedAmount > 0;
  if (!earned && !p.settled && p.rewardChoice === null) return null;
  const status = p.settled ? 'settled' : p.rewardChoice !== null ? 'confirmed' : 'pending';
  let what: string | null = null;
  if (d.kind === 'buy_x_get_y') {
    const s = blockSlab(d);
    if (s) what = `Each reward: ${s.reward}`;
  } else {
    const track = slabTrack(d);
    const top = track?.stops.filter((x) => x.reached).at(-1);
    if (top) what = `Slab reached: ${top.reward}`;
  }
  return {
    status,
    pill:
      status === 'settled'
        ? SCHEME_PAGE_WORDS.settled
        : status === 'confirmed'
          ? SCHEME_PAGE_WORDS.confirmed
          : SCHEME_PAGE_WORDS.pending,
    what,
    choice: p.rewardChoice === null ? null : `Reward: ${REWARD_CHOICE_LABEL[p.rewardChoice]}`,
    waiting:
      !p.settled && p.blocksWaitingChoice > 0
        ? SCHEME_PAGE_WORDS.waiting(p.blocksWaitingChoice)
        : null,
  };
}

// ---------------------------------------------------------------- tracking: by date

export interface LedgerDay {
  /** ISO date. */
  date: string;
  /** "03-12-2026". */
  label: string;
  lines: { line: SchemeLedgerLine; view: LedgerLineView }[];
}

/** The tracking lines grouped by date, newest day first; a day keeps its lines' own order. */
export function ledgerDays(lines: readonly SchemeLedgerLine[]): LedgerDay[] {
  const order = lines
    .map((line, i) => ({ line, i }))
    .sort((a, b) => (a.line.date < b.line.date ? 1 : a.line.date > b.line.date ? -1 : a.i - b.i));
  const days: LedgerDay[] = [];
  for (const { line } of order) {
    const last = days.at(-1);
    const row = { line, view: ledgerLineView(line) };
    if (last && last.date === line.date) last.lines.push(row);
    else days.push({ date: line.date, label: formatDmy(line.date), lines: [row] });
  }
  return days;
}

// ---------------------------------------------------------------- what to buy

/** The cards shown before "See all N products". */
export const SCHEME_ITEMS_FIRST = 6;

/**
 * The free item's product id, for its photo: the one scheme product whose name is the slab's free
 * item name. Two or more of that name (other brands) or none: null, never a guess.
 */
export function freeItemProductId(d: Pick<Detail, 'kind' | 'slabs' | 'items'>): string | null {
  if (d.kind !== 'buy_x_get_y') return null;
  const name = blockSlab(d)?.freeItemName?.trim().toLowerCase();
  if (!name) return null;
  const hits = d.items.items.filter((i) => i.name.trim().toLowerCase() === name);
  return hits.length === 1 ? hits[0]!.productId : null;
}

/**
 * The reward teaser under the hero band: what the scheme gives, in the feed's own words
 * ("Every 6 units: 1 free 32\" TV or ₹12,000 credit note", "Up to ₹60,000 credit note").
 */
export function schemeTeaser(d: Pick<Detail, 'kind' | 'slabs' | 'headline' | 'items'>): string {
  if (d.kind === 'buy_x_get_y') {
    const s = blockSlab(d);
    return s && s.blockSize !== null ? `Every ${units(s.blockSize)}: ${s.reward}` : d.headline;
  }
  if (d.kind === 'target_slab') {
    const top = slabTrack({ ...d, progress: NO_PROGRESS })?.stops.at(-1);
    return top ? `Top slab: ${top.reward}` : d.headline;
  }
  const n = d.items.total;
  return n > 0 ? `On every unit of ${n === 1 ? '1 product' : `${n} products`}` : d.headline;
}
const NO_PROGRESS: SchemeDetail['progress'] = {
  units: 0,
  value: 0,
  blocksDone: 0,
  blocksWaitingChoice: 0,
  currentSlab: 0,
  fraction: null,
  nextGapUnits: null,
  nextGapValue: null,
  gapText: null,
  earnedAmount: 0,
  onHoldAmount: 0,
  adjustedAmount: 0,
  rewardChoice: null,
  rewardText: null,
  settled: false,
  updatedAt: '1970-01-01T00:00:00.000Z',
};

/** Whether the page offers "Shop scheme products": a live scheme with products to buy. */
export const schemeShoppable = (d: Pick<Detail, 'status' | 'items'>): boolean =>
  d.status === 'active' && d.items.total > 0;
