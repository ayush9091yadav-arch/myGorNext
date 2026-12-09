import { z } from 'zod';
import { withAsOf } from './asof.js';
import { PhotoRef } from './catalogue.js';
import { formatDmy, wholeInr } from './money.js';
import { cleanText, plainTextProblem } from './offers.js';

/**
 * GroNext Schemes (docs/schemes-contract.md): Sales Connect's Scheme Master is the master and
 * myGroNext only reads it. This file holds the feed contract (`SchemesFeed`, snake_case, as Sales
 * Connect sends it), the partner API shapes (camelCase, like every other myGroNext answer) and the
 * words the web and the app share, so a figure is never worded two ways. Partner rules, from the
 * owner: nothing that is not in the feed; never NLC, cost, brand funding, deviations, an internal
 * title or an approver; price support reads "Special support ₹1,000 / unit"; the reward reads
 * "to be confirmed by GroNext team" until GroNext chose it.
 */

export const SCHEME_KINDS = ['price_support', 'buy_x_get_y', 'target_slab'] as const;
export const SchemeKind = z.enum(SCHEME_KINDS);
export type SchemeKind = z.infer<typeof SchemeKind>;

export const SchemeRewardChoice = z.enum(['cn', 'free', 'trip']);
export type SchemeRewardChoice = z.infer<typeof SchemeRewardChoice>;

export const SCHEME_LINE_EFFECTS = [
  'counted',
  'returned',
  'free_piece',
  'earned',
  'adjusted',
] as const;
export const SchemeLineEffect = z.enum(SCHEME_LINE_EFFECTS);
export type SchemeLineEffect = z.infer<typeof SchemeLineEffect>;

/** Over this many hours since the last good run, no scheme is shown (as the offers). */
export const SCHEMES_STALE_HOURS = 24;
/** An ended scheme stays listed (the "Ended" tab) this many days after its last day. */
export const SCHEMES_ENDED_KEEP_DAYS = 90;
/** "Ending soon" means this many days left or fewer. */
export const SCHEME_ENDING_DAYS = 3;
export const SCHEME_ITEMS_MAX = 2000;
export const SCHEMES_MAX = 200;
export const SCHEME_PROGRESS_MAX = 100_000;
/** Scheme notice titles are kept this long (a push body is at most 120). */
export const SCHEME_NOTICE_NAME_MAX = 110;

// ---------------------------------------------------------------- feed v1 (Sales Connect -> worker)

/** At most 40: the notice key `scheme:<code>:reward:<n>` must fit the notification's 64. */
const Code = z.string().regex(/^[A-Za-z0-9._-]{1,40}$/);
const IsoDate = z.iso.date();
const IsoTime = z.iso.datetime({ offset: true });
const Num = z.number().finite();
const Amount = Num.min(0);
const Count = z.number().int().min(0).max(10_000_000);
const nul = <T extends z.ZodType>(t: T) => t.nullable().default(null);

/** Hosts a scheme's letter link may point at (review 09-12): gronext.in and its sub-domains. */
export const LETTER_URL_HOSTS: readonly string[] = ['gronext.in'];

/** A site path without `//` or `\\`, or an https URL to one of LETTER_URL_HOSTS (no login part). */
export function letterUrlOk(v: string): boolean {
  if (v.startsWith('/')) return !/^\/[/\\]/.test(v) && !v.includes('\\');
  // the host is letters, digits, dots and dashes only: no login part (@), no port (:)
  const m = /^https:\/\/([A-Za-z0-9.-]+)(?:[/?#][^\s\\]*)?$/.exec(v);
  if (m === null) return false;
  const h = (m[1] ?? '').toLowerCase();
  return LETTER_URL_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

export const FeedSchemeSlab = z.strictObject({
  from_qty: nul(Count),
  to_qty: nul(Count),
  from_value: nul(Amount),
  support_per_unit: nul(Amount),
  block_size: nul(z.number().int().min(1).max(100_000)),
  free_qty: nul(z.number().int().min(1).max(100_000)),
  free_item_code: nul(z.string().min(1).max(64)),
  free_item_name: nul(z.string().min(1).max(200)),
  reward_options: z.array(SchemeRewardChoice).max(3).default([]),
  cn_amount: nul(Amount),
  reward_text: nul(z.string().min(1).max(300)),
});
export type FeedSchemeSlab = z.infer<typeof FeedSchemeSlab>;

export const FeedSchemeLimit = z.strictObject({
  scope: z.enum(['none', 'per_partner', 'per_partner_product']),
  qty: nul(z.number().int().min(1).max(1_000_000)),
  /** What `qty` counts (04-12): units, or orders. Old feeds omit it: units. */
  counts: z.enum(['units', 'orders']).default('units'),
});

/** Photos staff attach to a scheme (change 14, 06-12): at most this many per scheme. */
export const SCHEME_PHOTOS_MAX = 6;
/** The feed's photo address, a path on the Sales Connect server (the worker adds its own host). */
export const SCHEME_PHOTO_PATH =
  /^\/api\/method\/sales_connect\.portal\.scheme_photo\?v=1&scheme=[A-Za-z0-9._-]{1,64}&photo=[0-9a-f]{64}$/;

export const FeedSchemePhoto = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  caption: nul(z.string().min(1).max(140)),
  order: z.number().int().min(1).max(SCHEME_PHOTOS_MAX),
  url: z.string().regex(SCHEME_PHOTO_PATH),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().min(1).max(100_000),
  height: z.number().int().min(1).max(100_000),
});
export type FeedSchemePhoto = z.infer<typeof FeedSchemePhoto>;

export const FeedScheme = z
  .strictObject({
    code: Code,
    title: z.string().min(1).max(200),
    kind: SchemeKind,
    status: z.enum(['active', 'paused']),
    brand: nul(z.string().min(1).max(100)),
    category: nul(z.enum(['IT', 'CE', 'SDA'])),
    valid_from: IsoDate,
    valid_to: IsoDate,
    terms: z.array(z.string().min(1).max(300)).max(30).default([]),
    letter_url: nul(
      z
        .string()
        .min(1)
        .max(500)
        // Review 09-12 (web L3): a path on this site (never `//host`, protocol-relative: another
        // site), or an https link to GroNext's own hosts (LETTER_URL_HOSTS).
        .refine(letterUrlOk),
    ),
    items: z.array(z.string().min(1).max(64)).max(SCHEME_ITEMS_MAX),
    slabs: z.array(FeedSchemeSlab).max(50),
    limit: FeedSchemeLimit.default({ scope: 'none', qty: null, counts: 'units' }),
    /** Posters / creatives (06-12). An older Sales Connect omits it: no photos. */
    photos: z.array(FeedSchemePhoto).max(SCHEME_PHOTOS_MAX).default([]),
  })
  .superRefine((s, ctx) => {
    if (new Set(s.photos.map((p) => p.sha256)).size !== s.photos.length)
      ctx.addIssue({ code: 'custom', message: 'duplicate photo', path: ['photos'] });
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['slabs'] });
    if (s.valid_to < s.valid_from)
      ctx.addIssue({ code: 'custom', message: 'valid_to before valid_from', path: ['valid_to'] });
    // 04-12: a Buy X get Y may pay CN only (no free piece): block_size and a free_qty or cn_amount.
    if (
      s.kind === 'buy_x_get_y' &&
      !s.slabs.some((x) => x.block_size !== null && (x.free_qty !== null || x.cn_amount !== null))
    )
      bad('buy_x_get_y needs a slab with block_size and a free_qty or cn_amount');
    if (s.kind === 'price_support' && !s.slabs.some((x) => (x.support_per_unit ?? 0) > 0))
      bad('price_support needs a slab with support_per_unit');
    if (
      s.kind === 'target_slab' &&
      !s.slabs.some((x) => x.from_qty !== null || x.from_value !== null)
    )
      bad('target_slab needs a slab with from_qty or from_value');
  });
export type FeedScheme = z.infer<typeof FeedScheme>;

export const FeedSchemeLine = z.strictObject({
  date: IsoDate,
  doc: z.string().min(1).max(64),
  units: z.number().int().min(-10_000_000).max(10_000_000),
  effect: SchemeLineEffect,
  amount: nul(Num),
});

export const FeedSchemeProgress = z.strictObject({
  card_code: z.string().min(1).max(64),
  scheme_code: Code,
  units: Count,
  value: Amount,
  current_slab: nul(Count),
  next_gap_units: nul(Count),
  next_gap_value: nul(Amount),
  blocks_done: Count,
  blocks_waiting_choice: Count,
  earned_amount: Num,
  on_hold_amount: Num,
  adjusted_amount: Num,
  reward_choice: nul(SchemeRewardChoice),
  settled: z.boolean(),
  updated_at: IsoTime,
  lines: z.array(FeedSchemeLine).max(500),
});
export type FeedSchemeProgress = z.infer<typeof FeedSchemeProgress>;

export const SchemesFeed = z.strictObject({
  v: z.literal(1),
  generated_at: IsoTime,
  schemes: z.array(FeedScheme).max(SCHEMES_MAX),
  progress: z.array(FeedSchemeProgress).max(SCHEME_PROGRESS_MAX),
  /** Ruling 549: confirms an empty schemes list AND an empty progress list are real. */
  emptyConfirmed: z.literal(true).optional(),
});
export type SchemesFeed = z.infer<typeof SchemesFeed>;

/**
 * Raw feed keys that must never arrive: NLC, cost, funding, deviations, an internal title,
 * approvers, credit limit, stock. (The catalogue's STOCK_KEY is not used here: `from_qty`,
 * `free_qty` and `limit.qty` are quantities of the scheme, not stock.) Run before the schema so
 * the alert can say so. Values are never inspected.
 */
export const SCHEME_FORBIDDEN_KEY =
  /nlc|cost|fund|deviation|approver|approved_by|internal|credit_?limit|margin|stock|warehouse|on_?hand|open_?box|available/i;

/** Paths of every object key in raw JSON that matches SCHEME_FORBIDDEN_KEY. */
export function schemeForbiddenKeysIn(value: unknown, path = ''): string[] {
  if (Array.isArray(value))
    return value.flatMap((v, i) => schemeForbiddenKeysIn(v, `${path}${i}.`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(SCHEME_FORBIDDEN_KEY.test(k) ? [`${path}${k}`] : []),
    ...schemeForbiddenKeysIn(v, `${path}${k}.`),
  ]);
}

/** A written date: 01-12-2026, 1/12/26, 01.12.2026 (day, month, year). */
const SCHEME_DATE = /\b\d{1,2}[-./]\d{1,2}[-./](?:\d{4}|\d{2})\b/g;

/**
 * Why a scheme text (title, term, reward text, free item name) may not be shown, or null: markup,
 * e-mail, link, phone number (the offers' rule; the word "scheme" is fine) and the word NLC.
 * Every text is cleaned first.
 */
export function schemeTextProblem(raw: string): string | null {
  const t = cleanText(raw);
  if (t === '') return 'empty';
  if (/\bnlc\b/i.test(t)) return 'nlc';
  // A date range ("01-12-2026 - 31-12-2026") joins into 16 digits once the separators go, which the
  // phone check reads as a number: the dates are set aside for the check only (test 07-12-2026).
  const p = plainTextProblem(t.replace(SCHEME_DATE, ' date '), { brandOfferText: true });
  return p !== null && p !== 'word' ? p : null;
}

/** Every text of a feed scheme, for the check above. */
export function schemeTexts(s: FeedScheme): string[] {
  return [
    s.title,
    ...s.terms,
    ...s.slabs.flatMap((x) => [x.free_item_name, x.reward_text]).filter((t) => t !== null),
  ];
}

// ---------------------------------------------------------------- words

/** "₹1,000" (whole rupees, Indian grouping); paise are kept only when there are some. */
export function schemeRupees(n: number): string {
  const a = BigInt(Math.round(Math.abs(n) * 100));
  const whole = wholeInr(`${a / 100n}.00`);
  const paise = a % 100n;
  return paise === 0n ? whole : `${whole}.${paise.toString().padStart(2, '0')}`;
}

/** "Special support ₹1,000 / unit" (owner: an amount off, never "NLC-1000"). */
export const supportText = (perUnit: number): string =>
  `Special support ${schemeRupees(perUnit)} / unit`;

export const REWARD_PENDING_TEXT = 'Reward: to be confirmed by GroNext team';
export const REWARD_CHOICE_LABEL: Readonly<Record<SchemeRewardChoice, string>> = {
  cn: 'Credit note',
  free: 'Free piece',
  trip: 'Trip',
};
export const SCHEME_EFFECT_LABEL: Readonly<Record<SchemeLineEffect, string>> = {
  counted: 'Counted',
  returned: 'Returned',
  free_piece: 'Free piece',
  earned: 'Earned',
  adjusted: 'Adjusted for return',
};

/** The words for the reward of one scheme progress, or null while nothing is earned. */
export function rewardStatusText(p: {
  rewardChoice: SchemeRewardChoice | null;
  blocksDone: number;
  blocksWaitingChoice: number;
  earnedAmount: number;
}): string | null {
  if (p.rewardChoice !== null) return `Reward: ${REWARD_CHOICE_LABEL[p.rewardChoice]}`;
  if (p.blocksWaitingChoice > 0 || p.blocksDone > 0 || p.earnedAmount > 0)
    return REWARD_PENDING_TEXT;
  return null;
}

/** Whole days from IST `today` to `validTo` (negative: ended). */
export function schemeDaysLeft(validTo: string, today: string): number {
  return Math.round(
    (Date.parse(`${validTo}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

export interface SchemeSlabFacts {
  fromQty: number | null;
  toQty: number | null;
  fromValue: number | null;
  supportPerUnit: number | null;
  blockSize: number | null;
  freeQty: number | null;
  freeItemName: string | null;
  rewardText: string | null;
  cnAmount: number | null;
}

export interface SchemeFacts {
  kind: SchemeKind;
  slabs: readonly SchemeSlabFacts[];
  limit: {
    scope: 'none' | 'per_partner' | 'per_partner_product';
    qty: number | null;
    counts?: 'units' | 'orders';
  };
}

export interface SchemeProgressFacts {
  units: number;
  value: number;
  blocksDone: number;
  currentSlab: number | null;
  nextGapUnits: number | null;
  nextGapValue: number | null;
  /** Sales Connect settled the rewards (period closed); absent: not settled. */
  settled?: boolean;
}

/**
 * The biggest rupee figure a scheme names (support per unit, or a credit note per block or slab);
 * 0 when it names none (a free piece alone). Orders the product page's scheme lines, biggest
 * first (ruling 07-12-2026).
 */
export function schemeRewardValue(sc: SchemeFacts): number {
  return Math.max(
    0,
    ...sc.slabs.flatMap((s) => [s.supportPerUnit ?? 0, s.cnAmount ?? 0].filter((n) => n > 0)),
  );
}

const thresholdOf = (s: SchemeSlabFacts, byValue: boolean): number | null =>
  byValue ? s.fromValue : s.fromQty;

/** What one slab gives, in words (the feed's own reward text when it has one). */
export function slabReward(kind: SchemeKind, s: SchemeSlabFacts): string {
  if (s.rewardText !== null) return s.rewardText;
  if (s.supportPerUnit !== null && s.supportPerUnit > 0) return supportText(s.supportPerUnit);
  if (kind === 'buy_x_get_y' && s.freeQty !== null)
    return `${s.freeQty} free${s.freeItemName !== null ? ` ${s.freeItemName}` : ''}`;
  // A zero amount is no amount: never "₹0 credit note" (test 07-12-2026).
  if (s.cnAmount !== null && s.cnAmount > 0) return `${schemeRupees(s.cnAmount)} credit note`;
  return 'a reward';
}

/** The line of one slab for the slabs table: "Buy 6, get 1 free", "10+ units: ...". */
export function slabLabel(kind: SchemeKind, s: SchemeSlabFacts): string {
  if (kind === 'buy_x_get_y' && s.blockSize !== null && s.freeQty !== null)
    return `Buy ${s.blockSize}, get ${s.freeQty} free`;
  if (kind === 'buy_x_get_y' && s.blockSize !== null && s.cnAmount !== null && s.cnAmount > 0)
    return `Buy ${s.blockSize}, earn ${schemeRupees(s.cnAmount)} CN`;
  if (kind === 'buy_x_get_y' && s.blockSize !== null) return `Buy ${s.blockSize}, earn a reward`;
  const from =
    s.fromQty !== null
      ? `${s.fromQty}${s.toQty !== null ? `-${s.toQty}` : '+'} units`
      : s.fromValue !== null
        ? `${schemeRupees(s.fromValue)} and above`
        : null;
  const what = slabReward(kind, s);
  return from === null ? what : `${from}: ${what}`;
}

/** The one-line summary of a scheme for a card. */
export function schemeHeadline(sc: SchemeFacts): string {
  const slabs = sc.slabs;
  if (sc.kind === 'price_support') {
    const best = Math.max(0, ...slabs.map((s) => s.supportPerUnit ?? 0));
    return slabs.length > 1
      ? `Special support up to ${schemeRupees(best)} / unit`
      : supportText(best);
  }
  if (sc.kind === 'buy_x_get_y') {
    const s = slabs.find(
      (x) => x.blockSize !== null && (x.freeQty !== null || x.cnAmount !== null),
    );
    return s === undefined ? 'Buy and get a reward' : slabLabel(sc.kind, s);
  }
  const top = slabs[slabs.length - 1];
  return top === undefined ? 'Target scheme' : `Reach the target: ${slabReward(sc.kind, top)}`;
}

export interface SchemeGoal {
  /** Units still to add for the next reward (null: not counted in units, or nothing next). */
  gapUnits: number | null;
  /** Rupees still to add for the next slab (value targets only). */
  gapValue: number | null;
  /** 0..1 toward the next reward; null when the scheme has no bar (flat price support). */
  fraction: number | null;
  /** "Add 2 more for 1 free" / "₹50,000 more to the next slab"; null when nothing to say. */
  text: string | null;
  /** What this cart earns now ("Your cart earns 1 free"); null when nothing. */
  earnsNow: string | null;
  /**
   * The short banner/chip line, the one wording for the cart banner and the product chip:
   * "1 free LED TV earned · add 4 more for the next" / "Add 4 more for 1 free".
   */
  title: string | null;
  /** The counting note under it: "8 counted (2 from earlier bills)"; null when there is none. */
  note: string | null;
  /** Free pieces/blocks (buy_x_get_y) the cart completes. */
  blocksFromCart: number;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/**
 * Where a partner stands: counted progress from the feed plus what is in the cart. Used for the
 * card ("Add 4 more for 1 free", no cart) and the cart hint (cart given). Never made up: a scheme
 * without the needed slab figures gives text null.
 */
export function schemeGoal(
  sc: SchemeFacts,
  p: SchemeProgressFacts,
  cart: { units: number; value: number } = { units: 0, value: 0 },
): SchemeGoal {
  const g = goalOf(sc, p, cart);
  return { ...g, title: g.title ?? g.text };
}

/** "LED TV 43\" Full HD Smart" -> "LED TV": the leading words up to the first size or model. */
export function shortItemName(name: string): string {
  const words: string[] = [];
  for (const w of name.trim().split(/\s+/)) {
    if (/[0-9"\u201d]/.test(w)) break;
    words.push(w);
  }
  return words.slice(0, 3).join(' ');
}

function goalOf(
  sc: SchemeFacts,
  p: SchemeProgressFacts,
  cart: { units: number; value: number },
): SchemeGoal {
  const none: SchemeGoal = {
    title: null,
    note: null,
    gapUnits: null,
    gapValue: null,
    fraction: null,
    text: null,
    earnsNow: null,
    blocksFromCart: 0,
  };
  if (sc.kind === 'buy_x_get_y') {
    const s = sc.slabs.find(
      (x) => x.blockSize !== null && (x.freeQty !== null || x.cnAmount !== null),
    );
    if (s === undefined || s.blockSize === null) return none;
    const B = s.blockSize;
    const freeWord = s.freeQty !== null ? `${s.freeQty} free` : null;
    // The achieved cycle (ruling 07-12-2026): a block was just completed and nothing of the next
    // is counted yet. It reads as earned (or settled), never "Add 10 more for 1 free" again; the
    // next block is offered only when Sales Connect sent it (the scheme repeats) and not settled.
    const emptyBlock =
      p.nextGapUnits !== null && p.nextGapUnits > 0 ? p.nextGapUnits >= B : p.units % B === 0;
    if (cart.units === 0 && p.blocksDone > 0 && (emptyBlock || p.settled === true)) {
      const earned = `${p.blocksDone} ${p.blocksDone === 1 ? 'reward' : 'rewards'} earned`;
      const repeats = p.settled !== true && p.nextGapUnits !== null && p.nextGapUnits > 0;
      const head = p.settled === true ? 'Reward settled' : earned;
      const what = freeWord ?? `${schemeRupees(s.cnAmount ?? 0)} CN`;
      const gap = repeats ? (p.nextGapUnits as number) : null;
      return {
        ...none,
        gapUnits: gap,
        fraction: 1,
        text: gap === null ? head : `${head}. Add ${gap} more for the next ${what}`,
        title: gap === null ? head : `${head} \u00b7 add ${gap} more for the next`,
      };
    }
    // What a block gives: free pieces, or (a CN-only scheme) a credit note. The scheme's limit is
    // never applied here: Sales Connect's limit counts orders or units (changes note 9), so only
    // the scheme's own terms say it.
    const cn = (n: number) =>
      (s.cnAmount ?? 0) > 0 ? `${schemeRupees(n * (s.cnAmount ?? 0))} CN` : 'a reward';
    const give = (n: number) =>
      s.freeQty !== null
        ? `${n * s.freeQty} free${s.freeItemName !== null ? ` ${s.freeItemName}` : ''}`
        : cn(n);
    const gap = p.nextGapUnits !== null && p.nextGapUnits > 0 ? p.nextGapUnits : B - (p.units % B);
    let blocks = 0;
    let after = gap;
    if (cart.units >= gap) {
      blocks = 1 + Math.floor((cart.units - gap) / B);
      after = B - ((cart.units - gap) % B);
    } else after = gap - cart.units;
    // Units already counted toward this block (billed earlier): they are why a cart of 6 can earn
    // 1 free yet need only 4 more for the next. Said in words so the two numbers never look wrong.
    const carried = gap < B ? B - gap : 0;
    const counted =
      carried > 0 && blocks > 0 ? ` (${cart.units} in cart + ${carried} already counted)` : '';
    const earns = blocks > 0 ? `Your cart earns ${give(blocks)}` : null;
    const short = (n: number) => {
      const item = s.freeItemName !== null ? shortItemName(s.freeItemName) : '';
      return s.freeQty !== null ? `${n * s.freeQty} free${item === '' ? '' : ` ${item}`}` : cn(n);
    };
    const reward = s.freeQty !== null ? `${s.freeQty} free` : cn(1);
    const next = `Add ${after} more for ${blocks > 0 ? `the next ${reward}` : reward}`;
    return {
      gapUnits: after,
      gapValue: null,
      fraction: clamp01((B - after) / B),
      text: earns === null ? next : `${earns}${counted}. ${next}`,
      title: blocks > 0 ? `${short(blocks)} earned \u00b7 add ${after} more for the next` : next,
      note:
        blocks > 0 && carried > 0
          ? `${cart.units + carried} counted (${carried} from earlier bills)`
          : null,
      earnsNow: earns,
      blocksFromCart: blocks,
    };
  }

  // thresholds: price support with volume slabs, and target slabs
  const byValue =
    !sc.slabs.some((s) => s.fromQty !== null && s.fromQty > 0) &&
    sc.slabs.some((s) => s.fromValue !== null && s.fromValue > 0);
  const slabs = sc.slabs
    .map((s) => ({ s, t: thresholdOf(s, byValue) }))
    .filter((x): x is { s: SchemeSlabFacts; t: number } => x.t !== null && x.t > 0)
    .sort((a, b) => a.t - b.t);
  if (sc.kind === 'price_support' && slabs.length === 0) {
    const sup = Math.max(0, ...sc.slabs.map((s) => s.supportPerUnit ?? 0));
    return {
      ...none,
      earnsNow:
        cart.units > 0 && sup > 0 ? `${supportText(sup)} on ${cart.units} in your cart` : null,
    };
  }
  if (slabs.length === 0) return none;
  const have = byValue ? p.value : p.units;
  const total = have + (byValue ? cart.value : cart.units);
  const reached = (v: number) => slabs.filter((x) => x.t <= v).length;
  const next = slabs.find((x) => x.t > total);
  const reachedNow = reached(total);
  const earns =
    reachedNow > reached(have)
      ? `Your cart reaches ${slabs[reachedNow - 1] === undefined ? 'a slab' : `the ${slabReward(sc.kind, slabs[reachedNow - 1]!.s)} slab`}`
      : null;
  if (next === undefined)
    return { ...none, fraction: 1, text: earns ?? 'Top slab reached', earnsNow: earns };
  // The feed's own gap when the cart adds nothing; else worked out from the slab figures.
  const feedGap = byValue ? p.nextGapValue : p.nextGapUnits;
  const gap =
    cart.units === 0 && cart.value === 0 && feedGap !== null && feedGap > 0
      ? feedGap
      : next.t - total;
  const give = slabReward(sc.kind, next.s);
  const more = byValue
    ? `${schemeRupees(gap)} more to the next slab`
    : `Add ${gap} more for the next slab`;
  return {
    gapUnits: byValue ? null : gap,
    gapValue: byValue ? gap : null,
    fraction: clamp01(total / next.t),
    text: `${earns !== null ? `${earns}. ` : ''}${more}: ${give}`,
    title: null,
    note: null,
    earnsNow: earns,
    blocksFromCart: 0,
  };
}

// ---------------------------------------------------------------- partner API shapes

const Money = z.number();

export const SchemeSlabView = z.object({
  label: z.string(),
  reward: z.string(),
  fromUnits: z.number().int().nullable(),
  toUnits: z.number().int().nullable(),
  fromValue: Money.nullable(),
  supportPerUnit: Money.nullable(),
  blockSize: z.number().int().nullable(),
  freeUnits: z.number().int().nullable(),
  freeItemName: z.string().nullable(),
  /** The feed's own text, e.g. `1 free 32" TV or ₹12,000 CN`. */
  rewardText: z.string().nullable(),
  /** True for the slab the partner has reached (target and support slabs); buy X get Y: false. */
  reached: z.boolean(),
});
export type SchemeSlabView = z.infer<typeof SchemeSlabView>;

export const SchemeProgressView = z.object({
  units: z.number().int(),
  value: Money,
  blocksDone: z.number().int(),
  blocksWaitingChoice: z.number().int(),
  /** 1-based slab reached; 0 none. */
  currentSlab: z.number().int(),
  /** 0..1 toward the next reward; null when the scheme has no bar. */
  fraction: z.number().min(0).max(1).nullable(),
  nextGapUnits: z.number().int().nullable(),
  nextGapValue: Money.nullable(),
  /** "Add 4 more for 1 free" / "₹X more to the next slab"; null when nothing to say. */
  gapText: z.string().nullable(),
  earnedAmount: Money,
  onHoldAmount: Money,
  adjustedAmount: Money,
  rewardChoice: SchemeRewardChoice.nullable(),
  /** "Reward: to be confirmed by GroNext team" / "Reward: Credit note"; null while nothing earned. */
  rewardText: z.string().nullable(),
  settled: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type SchemeProgressView = z.infer<typeof SchemeProgressView>;

/** A photo of a scheme: fetch it at `/v1/schemes/photos/:id?size=thumb|full` (signed-in, scoped). */
export const SchemePhoto = z.object({
  id: z.uuid(),
  caption: z.string().nullable(),
  w: z.number().int(),
  h: z.number().int(),
});
export type SchemePhoto = z.infer<typeof SchemePhoto>;

export const SchemeCard = z.object({
  code: z.string(),
  title: z.string(),
  kind: SchemeKind,
  /** `ended` once the last day has passed (the Ended tab). */
  status: z.enum(['active', 'paused', 'ended']),
  brand: z.string().nullable(),
  category: z.enum(['IT', 'CE', 'SDA']).nullable(),
  validFrom: z.iso.date(),
  validTo: z.iso.date(),
  /** Days left today (IST), 0 = the last day; null when ended. */
  daysLeft: z.number().int().nullable(),
  headline: z.string(),
  progress: SchemeProgressView,
  /** Posters in display order; absent (older API) or empty: none. */
  photos: z.array(SchemePhoto).optional(),
});
export type SchemeCard = z.infer<typeof SchemeCard>;

export const SchemeLedgerLine = z.object({
  date: z.iso.date(),
  doc: z.string(),
  units: z.number().int(),
  effect: SchemeLineEffect,
  /** "Counted", "Returned", "Free piece", "Earned", "Adjusted for return". */
  effectLabel: z.string(),
  amount: Money.nullable(),
});
export type SchemeLedgerLine = z.infer<typeof SchemeLedgerLine>;

export const SchemeItemView = z.object({
  /** The catalogue product id: open `/v1/catalogue/products/:id`. */
  productId: z.uuid(),
  code: z.string(),
  name: z.string(),
  brand: z.string(),
  model: z.string().nullable(),
  /** The product's own first photo, as the catalogue gives it (weak marked); null: none. */
  photo: PhotoRef.nullable().optional(),
});
export type SchemeItemView = z.infer<typeof SchemeItemView>;

export const SchemeDetail = SchemeCard.extend({
  terms: z.array(z.string()),
  letterUrl: z.string().nullable(),
  limit: z.object({
    scope: z.enum(['none', 'per_partner', 'per_partner_product']),
    /** The most one partner can earn (see `counts`); null: no number. */
    units: z.number().int().nullable(),
    /** What that number counts: units or orders. Shown as information; Sales Connect applies it. */
    counts: z.enum(['units', 'orders']),
  }),
  slabs: z.array(SchemeSlabView),
  lines: z.array(SchemeLedgerLine),
  items: z.object({
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    items: z.array(SchemeItemView),
  }),
});
export type SchemeDetail = z.infer<typeof SchemeDetail>;

export const SchemesQuery = z.object({
  tab: z.enum(['active', 'ended']).default('active'),
});
export const SchemeItemsQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

export const SchemesResponse = withAsOf(z.object({ schemes: z.array(SchemeCard) }));
export type SchemesResponse = z.infer<typeof SchemesResponse>;
export const SchemeResponse = withAsOf(SchemeDetail);
export type SchemeResponse = z.infer<typeof SchemeResponse>;

/** The product page chip. */
export const SchemeChip = z.object({
  code: z.string(),
  title: z.string(),
  kind: SchemeKind,
  headline: z.string(),
  /** "Add 4 more for 1 free" / "Special support ₹1,000 / unit"; the chip's line. */
  chipText: z.string(),
  fraction: z.number().min(0).max(1).nullable(),
  daysLeft: z.number().int(),
});
export type SchemeChip = z.infer<typeof SchemeChip>;
export const SchemesForItemResponse = withAsOf(z.object({ schemes: z.array(SchemeChip) }));
export type SchemesForItemResponse = z.infer<typeof SchemesForItemResponse>;

export const SCHEME_POPUP_KINDS = ['milestone', 'ending_soon', 'intro'] as const;
export const SchemePopup = z.object({
  /** Opaque: send it back to `POST /v1/schemes/popups/:id/seen`. */
  id: z.string().regex(/^[A-Za-z0-9._-]{1,64}~(intro|m[0-9]{1,4}|e[0-9]{8})$/),
  kind: z.enum(SCHEME_POPUP_KINDS),
  schemeCode: z.string(),
  schemeTitle: z.string(),
  title: z.string(),
  body: z.string(),
  /** The page the button opens: the scheme's detail. */
  link: z.object({ page: z.literal('scheme'), code: z.string() }),
  /** The scheme's first photo, when it has one. */
  photo: SchemePhoto.nullable().optional(),
});
export type SchemePopup = z.infer<typeof SchemePopup>;
export const SchemePopupsResponse = withAsOf(z.object({ popup: SchemePopup.nullable() }));
export type SchemePopupsResponse = z.infer<typeof SchemePopupsResponse>;

export const SchemeCartHintRequest = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        itemCode: z.string().min(1).max(64),
        units: z.number().int().min(1).max(1000),
      }),
    )
    .max(100)
    .optional(),
});
export type SchemeCartHintRequest = z.infer<typeof SchemeCartHintRequest>;

export const SchemeCartHint = z.object({
  schemeCode: z.string(),
  title: z.string(),
  kind: SchemeKind,
  /** The banner words, cart included. */
  text: z.string(),
  /** The short title of the banner (the one wording with the product chip); old apps use `text`. */
  shortText: z.string().optional(),
  /** "8 counted (2 from earlier bills)"; absent when there is none. */
  note: z.string().nullable().optional(),
  /** "Your cart earns 1 free"; null when it earns nothing new. */
  earnsNow: z.string().nullable(),
  /** 0..1 with this cart included; null for flat price support. */
  fraction: z.number().min(0).max(1).nullable(),
  gapUnits: z.number().int().nullable(),
  gapValue: Money.nullable(),
  /** Units of the cart that count for this scheme. */
  cartUnits: z.number().int(),
});
export type SchemeCartHint = z.infer<typeof SchemeCartHint>;
export const SchemeCartHintResponse = withAsOf(z.object({ hints: z.array(SchemeCartHint) }));
export type SchemeCartHintResponse = z.infer<typeof SchemeCartHintResponse>;

// ---------------------------------------------------------------- pop-ups

/** The pop-up id: `<scheme code>~<kind>`; kind `intro`, `m<n>` or `e<YYYYMMDD>`. */
export const schemePopupId = (code: string, seenKind: string): string => `${code}~${seenKind}`;
export function parseSchemePopupId(id: string): { code: string; seenKind: string } | null {
  const m = /^([A-Za-z0-9._-]{1,64})~(intro|m[0-9]{1,4}|e[0-9]{8})$/.exec(id);
  return m === null ? null : { code: m[1] as string, seenKind: m[2] as string };
}

/** The milestone number reached: blocks done (buy X get Y), else the slab reached. */
export const schemeMilestone = (
  kind: SchemeKind,
  p: { blocksDone: number; currentSlab: number | null },
): number => (kind === 'buy_x_get_y' ? p.blocksDone : (p.currentSlab ?? 0));

export function popupWords(
  kind: (typeof SCHEME_POPUP_KINDS)[number],
  o: {
    title: string;
    validTo: string;
    daysLeft: number;
    gapText: string | null;
    milestone: number;
    schemeKind: SchemeKind;
    reward: string | null;
  },
): { title: string; body: string } {
  switch (kind) {
    case 'intro':
      return {
        title: 'New scheme for you',
        body: `${o.title}. Valid till ${formatDmy(o.validTo)}.`,
      };
    case 'milestone':
      return {
        title: o.schemeKind === 'buy_x_get_y' ? 'Reward reached' : 'Slab reached',
        body: [o.title, o.reward].filter((x) => x !== null && x !== '').join('. ') + '.',
      };
    case 'ending_soon':
      return {
        title:
          o.daysLeft <= 0
            ? 'Scheme ends today'
            : `Scheme ends in ${o.daysLeft} day${o.daysLeft === 1 ? '' : 's'}`,
        body: [o.title, o.gapText].filter((x) => x !== null && x !== '').join('. ') + '.',
      };
  }
}

// ---------------------------------------------------------------- notices (push and in-app)

export const SCHEME_NOTICE_EVENTS = ['new', 'reward', 'confirmed', 'ending'] as const;
export type SchemeNoticeEvent = (typeof SCHEME_NOTICE_EVENTS)[number];

/** One title per event; the body is the scheme's partner title. No amount, ever. */
export const SCHEME_NOTICE_TITLE: Readonly<Record<SchemeNoticeEvent, string>> = {
  new: 'New scheme for you',
  reward: 'Reward reached',
  confirmed: 'Reward confirmed by GroNext',
  ending: 'Scheme ending soon',
};

// ---------------------------------------------------------------- photos (06-12)

/** The address of a scheme photo (relative to the API base): the wide copy or the thumbnail. */
export const schemePhotoPath = (id: string, size: 'thumb' | 'full'): string =>
  `/schemes/photos/${encodeURIComponent(id)}?size=${size}`;

/**
 * The shape a photo box takes from its picture: width over height kept between 4:5 and 2:1, so a
 * tall poster does not push the page down and a wide banner is not a thin strip. The picture is
 * always shown whole (contained), never cropped.
 */
export function schemePhotoRatio(p: { w: number; h: number } | undefined): number {
  if (p === undefined || p.w < 1 || p.h < 1) return 16 / 10;
  return Math.min(2, Math.max(0.8, p.w / p.h));
}

/** The photos of a card, always an array (an older API sends none). */
export const schemePhotosOf = (c: { photos?: SchemePhoto[] | undefined }): SchemePhoto[] =>
  c.photos ?? [];

/** "Photo 2 of 3" for the dots and the viewer. */
export const schemePhotoLabel = (i: number, n: number): string => `Photo ${i + 1} of ${n}`;
