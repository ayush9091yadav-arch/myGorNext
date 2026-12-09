import { z } from 'zod';
import { Money, isoDate } from './account.js';
import { withAsOf } from './asof.js';
import { priceInr } from './money.js';

/**
 * Brand offers and bundles (plan 7, decisions 116-126). Two halves: the SC-2 offers feed that
 * Sales Connect sends to the sync worker (strict everywhere: an unexpected key fails the whole
 * run) and the partner-facing API shapes. Only approved offers and active bundles that the
 * category head ticked "Show to partners" are sent (117). Offer lines are structured fields; the
 * brand's PDF, AI rule text, printed codes and flags never leave Sales Connect. Bundle add-ons
 * carry a name and a unit count, never a price (122). No shape has a stock-like key (decision
 * 104): an add-on's count is `units`.
 *
 * This file does not import catalogue.ts (catalogue.ts imports it).
 */

/** An offer belongs to one of the three sales categories (the Brand Offer's category). */
export const OfferCategory = z.enum(['IT', 'CE', 'SDA']);
export type OfferCategory = z.infer<typeof OfferCategory>;

export const OfferType = z.enum(['card_cashback', 'upi_cashback', 'emi', 'exchange', 'other']);
export type OfferType = z.infer<typeof OfferType>;

/** Who the brand's offer is for (B5): consumer offers by default, "for your customers". */
export const OfferAudience = z.enum(['customers', 'partners']);
export type OfferAudience = z.infer<typeof OfferAudience>;

export const EmiType = z.enum(['no_cost', 'low_cost']);
export type EmiType = z.infer<typeof EmiType>;

export const OFFER_TYPE_LABEL: Readonly<Record<OfferType, string>> = {
  card_cashback: 'Card cashback',
  upi_cashback: 'UPI cashback',
  emi: 'EMI',
  exchange: 'Exchange',
  other: 'Customer offer',
};

export const AUDIENCE_LABEL: Readonly<Record<OfferAudience, string>> = {
  customers: 'For your customers',
  partners: 'For stores', // M6 (UX review 09-12-2026): the store word
};

export const EMI_LABEL: Readonly<Record<EmiType, string>> = {
  no_cost: 'No-cost EMI',
  low_cost: 'Low-cost EMI',
};

/** The fixed line under every offer (decision 120): the brand's offer on the brand's terms. */
export const brandTerms = (brand: string): string =>
  `${brand}'s offer. ${brand}'s terms and dates apply.`;

/** Limits (decision 125). */
export const OFFER_LIMITS = {
  /** Offers in one list (the Offers page). */
  list: 200,
  /** Offers on the Home rail. */
  rail: 12,
  /** Offers on one product page. */
  product: 20,
  /** Lines of one offer (Ruling 337: every benefit line is shown; HP sends 42). */
  lines: 100,
  /** Item codes one line may name. */
  lineItems: 2000,
  /** Store card codes one line may be limited to (`onlyStores`). */
  lineStores: 5000,
  /** Add-ons of one bundle. */
  addOns: 5,
} as const;

// ---- plain-text checks (decision 118) ----

/**
 * Words a partner-facing offer or bundle text may not carry: stock, delivery and ordering
 * wording (decision 111).
 */
const BANNED_TEXT =
  /\bstocks?\b|\bin ?stock|instock|warehouse|quantit|\bqty\b|\bunits? (?:left|only|available)|supplies last|deliver\w*|\bshipp?(?:ing|ed|s)\b|dispatch|whats ?app|pre-?book|order now|buy now|add to cart/i;

/**
 * Promises GroNext does not make (decision 120). They hold for GroNext's own texts; a brand's
 * own offer text may carry the brand's promise ("Assured Buyback …"), shown as the brand wrote
 * it (Ruling 338).
 */
const PROMISE_TEXT = /guarantee|assured|coming soon|launching soon|stay tuned/i;

/**
 * Scheme wording (decision 111). The "no schemes" rule is about GroNext's OWN dealer schemes, so
 * it applies to GroNext's texts (a partner note, a bundle add-on, a team name) but NOT to a
 * brand's own offer text: a brand offer titled "Dealer Scheme - Midea …" is shown (Ruling 337).
 */
const SCHEME_TEXT = /scheme/i;

export interface PlainTextOptions {
  /**
   * The text is the brand's own offer text (an offer's title or a line's texts), where the
   * brand's "scheme" wording (Ruling 337) and the brand's own promise words (Ruling 338) are
   * allowed. Markup, links, e-mail, phone numbers and the stock, delivery and ordering words
   * are still refused.
   */
  brandOfferText?: boolean;
}

export type TextProblem = 'markup' | 'link' | 'email' | 'phone' | 'word';

/** A domain-like word: a letter label of 3+ characters (or a known short one) and a common TLD. */
const LINK =
  /https?:|www\.|wa\.me|\b[a-z][a-z0-9-]{2,}\.(?:com|in|net|org|co|io|app|ly|do|shop|store|online|me|info|biz)\b|\b[a-z0-9-]+\.[a-z]{2,}\//i;

/**
 * Why a free text may not be shown to partners, or null when it is plain text (decision 118):
 * markup, a link, an e-mail address, a phone-like number or a banned word. Phone numbers are
 * found with spaces, hyphens, dots and brackets removed (10+ digits), and toll-free 1800/1860.
 */
export function plainTextProblem(text: string, options: PlainTextOptions = {}): TextProblem | null {
  if (/[<>]/.test(text)) return 'markup';
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return 'email';
  if (LINK.test(text)) return 'link';
  const digits = text.replace(/(?<=\d)[\s().-]+(?=[\d(])/g, '');
  if (/\d{10,}|\+91\d{5,}|\b18[06]0\d{6,7}\b/.test(digits)) return 'phone';
  if (BANNED_TEXT.test(text)) return 'word';
  if (!options.brandOfferText && (SCHEME_TEXT.test(text) || PROMISE_TEXT.test(text))) return 'word';
  return null;
}

/** C0/C1 controls, zero-width and bidirectional marks, line/paragraph separators, BOM. */
const CONTROL_CHARS = new RegExp(
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  '[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]',
  'g',
);

/** Control characters out, runs of white space as one space, trimmed (decision 118). */
export const cleanText = (text: string): string =>
  text.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();

/**
 * Words the offers pages and blocks never show (decision 126): the catalogue's list plus
 * promise, claim and discount wording.
 */
export const BANNED_OFFER_WORDS =
  /add to cart|buy now|order now|in stock|out of stock|available|delivery|scheme|mrp|% off|bought by|coming soon|launching soon|available soon|stay tuned|guarantee|assured|instant|claim|activate|apply now|ends in|hurry/i;

// ---- SC-2 offers feed v1 (Sales Connect -> sync worker; docs/offers-contract.md) ----

const FeedCode = z.string().min(1).max(64);
const feedText = (max: number) => z.string().min(1).max(max);
/** A store's card code, as in core.firm.card_code (SAP business-partner code, e.g. C00138). */
export const FeedStoreCode = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
/** Whole rupees from the Brand Offer's currency fields; null when the field is empty. */
const FeedRupees = z.number().int().min(0).max(100_000_000).nullable();

export const FeedOfferLine = z
  .strictObject({
    appliesTo: z.enum(['items', 'group', 'brand']),
    /** Item codes Sales Connect resolved (model match, series); only for `items` lines. */
    items: z.array(FeedCode).max(OFFER_LIMITS.lineItems),
    /** The item group code; only for `group` lines. */
    group: FeedCode.nullable(),
    upiCashback: FeedRupees,
    upiNote: feedText(140).nullable(),
    cardCashback: FeedRupees,
    cardCashbackPct: z.number().min(0).max(100).nullable(),
    cardLabel: feedText(80).nullable(),
    /** Finance lines: the store's own cost, shown as "Your cost". Optional: sent only when Sales Connect's Send DBD switch is on. */
    dbdPct: z.number().min(0).max(100).nullable().optional(),
    emiType: EmiType.nullable(),
    emiTenures: feedText(60).nullable(),
    banks: feedText(300).nullable(),
    minBill: FeedRupees,
    slabCashback: FeedRupees,
    maxAmount: FeedRupees,
    benefitText: feedText(300).nullable(),
    lineFrom: isoDate.nullable(),
    lineTo: isoDate.nullable(),
    /** Owner 28-11: the line's two ticks in Sales Connect, both on by default (absent = on). */
    showToCustomers: z.boolean().optional(),
    showToPartners: z.boolean().optional(),
    /** Only these stores (card codes) see the line; null or absent = every store. Never sent on. */
    onlyStores: z.array(FeedStoreCode).min(1).max(OFFER_LIMITS.lineStores).nullable().optional(),
  })
  .superRefine((l, ctx) => {
    if ((l.appliesTo === 'items') !== l.items.length > 0)
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'items only for an items line' });
    if ((l.appliesTo === 'group') !== (l.group !== null))
      ctx.addIssue({ code: 'custom', path: ['group'], message: 'group only for a group line' });
    const benefit = [
      l.upiCashback,
      l.cardCashback,
      l.cardCashbackPct,
      l.emiType,
      l.slabCashback,
      l.benefitText,
    ].some((v) => v !== null && v !== 0);
    if (!benefit) ctx.addIssue({ code: 'custom', path: [], message: 'a line needs a benefit' });
    if ((l.lineFrom === null) !== (l.lineTo === null) || (l.lineFrom ?? '') > (l.lineTo ?? ''))
      ctx.addIssue({ code: 'custom', path: ['lineTo'], message: 'line dates' });
  });
export type FeedOfferLine = z.infer<typeof FeedOfferLine>;

export const FeedOffer = z
  .strictObject({
    code: FeedCode,
    /** The catalogue brand code (Brand in Sales Connect). */
    brand: FeedCode,
    category: OfferCategory,
    title: feedText(140),
    offerType: OfferType,
    audience: OfferAudience,
    /** Submitted offers only: Draft, Expired and Cancelled are never sent. */
    status: z.enum(['Live', 'Scheduled']),
    /**
     * Retired for offers (Ruling 337): an approved, in-date brand offer is always shown, so
     * Sales Connect no longer sends it. Accepted (and ignored) so an older v1 feed still passes.
     */
    showToPartners: z.boolean().optional(),
    validFrom: isoDate,
    validTo: isoDate,
    /** A plain note to partners, written by the category head. */
    partnerNote: feedText(300).nullable(),
    lines: z.array(FeedOfferLine).min(1).max(OFFER_LIMITS.lines),
  })
  .superRefine((o, ctx) => {
    if (o.validFrom > o.validTo)
      ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'offer dates' });
  });
export type FeedOffer = z.infer<typeof FeedOffer>;

/**
 * An add-on's sales category as Sales Connect works it out for an order line (the item group's
 * own category, else the brand's; `OTHER` when it has none). The same codes as the catalogue's
 * CategoryCode (not imported: catalogue.ts imports this file).
 */
export const FeedAddOnCategory = z.enum(['IT', 'CE', 'SDA', 'OTHER']);
export type FeedAddOnCategory = z.infer<typeof FeedAddOnCategory>;

export const FeedBundleAddOn = z.strictObject({
  item: FeedCode,
  /** The add-on item's name (it need not be a listed catalogue product). */
  name: feedText(200),
  /** How many come with the main item (never a stock figure). */
  units: z.number().int().min(1).max(20),
  /**
   * Ruling 279: optional in v1. When present it decides whether the add-on lets its bundle be
   * shown (Ruling 280); an older feed without it falls back to the add-on being a shown product.
   */
  category: FeedAddOnCategory.optional(),
});

export const FeedBundle = z
  .strictObject({
    code: FeedCode,
    mainItem: FeedCode,
    validFrom: isoDate,
    /** Null = open-ended. */
    validTo: isoDate.nullable(),
    showToPartners: z.boolean(),
    addOns: z.array(FeedBundleAddOn).min(1).max(OFFER_LIMITS.addOns),
  })
  .superRefine((b, ctx) => {
    if (b.validTo !== null && b.validFrom > b.validTo)
      ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'bundle dates' });
  });
export type FeedBundle = z.infer<typeof FeedBundle>;

export const OffersFeed = z.strictObject({
  v: z.literal(1),
  /** Binds the document to this endpoint: a catalogue document never passes as offers. */
  kind: z.literal('offers'),
  generatedAt: z.iso.datetime(),
  offers: z.array(FeedOffer).max(2000),
  bundles: z.array(FeedBundle).max(5000),
  /** Ruling 549: Sales Connect says an empty set is real, not a failed export. */
  emptyConfirmed: z.literal(true).optional(),
});
export type OffersFeed = z.infer<typeof OffersFeed>;

// ---- partner-facing API shapes ----

const Slug = z.string().regex(/^[a-z0-9-]{1,60}$/);

/** What a line covers (decision 121), as partners read it. */
export const OfferAppliesTo = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('items'), count: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('group'), group: z.object({ slug: Slug, name: z.string() }) }),
  z.object({ kind: z.literal('brand') }),
]);
export type OfferAppliesTo = z.infer<typeof OfferAppliesTo>;

/** One live line of an offer: the structured benefit fields only (decision 120). */
export const OfferBenefit = z.object({
  appliesTo: OfferAppliesTo,
  upiCashback: Money.nullable(),
  upiNote: z.string().nullable(),
  cardCashback: Money.nullable(),
  cardCashbackPct: z.number().min(0).max(100).nullable(),
  cardLabel: z.string().nullable(),
  /** The store's own cost of a finance line ("Your cost: x%"). Store-only: the customer explainer and share card never use it. */
  dbdPct: z.number().min(0).max(100).nullable().optional(),
  emiType: EmiType.nullable(),
  emiTenures: z.string().nullable(),
  banks: z.string().nullable(),
  minBill: Money.nullable(),
  slabCashback: Money.nullable(),
  maxAmount: Money.nullable(),
  benefitText: z.string().nullable(),
  /** The line's own end date when it ends before the offer. */
  validTo: isoDate.nullable(),
  /** Owner 28-11: "Show to customers" unticked in Sales Connect: the partner sees it, the
   *  customer explainer and share card never do. Absent = shown to customers. */
  partnerOnly: z.literal(true).optional(),
  /** The line is for selected stores only (this store is one of them). Never the list itself. */
  selectedOnly: z.literal(true).optional(),
});
export type OfferBenefit = z.infer<typeof OfferBenefit>;

export const OfferCard = z.object({
  id: z.uuid(),
  brand: z.object({ slug: Slug, name: z.string() }),
  category: OfferCategory,
  title: z.string(),
  type: OfferType,
  audience: OfferAudience,
  /** From the structured fields only (offerHeadline). */
  headline: z.string(),
  validFrom: isoDate,
  validTo: isoDate,
});
export type OfferCard = z.infer<typeof OfferCard>;

export const Offer = OfferCard.extend({
  note: z.string().nullable(),
  lines: z.array(OfferBenefit).min(1).max(OFFER_LIMITS.lines),
  /** Catalogue products the offer covers today. */
  productCount: z.number().int().nonnegative(),
});
export type Offer = z.infer<typeof Offer>;
export const OfferResponse = withAsOf(Offer);
export type OfferResponse = z.infer<typeof OfferResponse>;

export const OffersQuery = z.strictObject({
  category: OfferCategory.optional(),
  brand: Slug.optional(),
});
export type OffersQuery = z.infer<typeof OffersQuery>;

export const OffersResponse = withAsOf(
  z.object({
    offers: z.array(OfferCard).max(OFFER_LIMITS.list),
    /** Brands with live offers in the current category filter, with counts. */
    brands: z.array(
      z.object({ slug: Slug, name: z.string(), count: z.number().int().nonnegative() }),
    ),
    /** Categories with live offers, with counts (whatever the filter). */
    categories: z.array(z.object({ code: OfferCategory, count: z.number().int().nonnegative() })),
  }),
);
export type OffersResponse = z.infer<typeof OffersResponse>;

/** A live bundle on a product (decision 122): the add-ons by name, never a price. */
export const ProductBundle = z.object({
  addOns: z
    .array(z.object({ name: z.string(), units: z.number().int().min(1).max(20) }))
    .min(1)
    .max(OFFER_LIMITS.addOns),
});
export type ProductBundle = z.infer<typeof ProductBundle>;

/** "Laptop bag" or "2 × Laptop bag". */
export const addOnLabel = (a: { name: string; units: number }): string =>
  a.units > 1 ? `${a.units} × ${a.name}` : a.name;

// ---- headline (decision 120) ----

type HeadlineLine = Pick<
  OfferBenefit,
  'upiCashback' | 'cardCashback' | 'slabCashback' | 'cardCashbackPct' | 'emiType' | 'benefitText'
>;

const rupeesText = (m: string) => priceInr(m);

/**
 * The offer's one-line headline from its structured fields only (never invented): the largest
 * cashback in rupees, else the largest card cashback percentage, else the EMI kind, else an
 * exchange offer, else the first plain benefit text, else the offer type. "Up to" only when the
 * lines differ.
 */
/** Review P1 point 43: a plain-text headline's longest length (cards show up to three lines). */
export const HEADLINE_MAX = 140;

/** A long benefit text cut only at a word, with "…" (never "accidental d…"). */
export function headlineText(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.length <= HEADLINE_MAX) return t;
  const cut = t.slice(0, HEADLINE_MAX);
  const at = cut.lastIndexOf(' ');
  return `${(at > 0 ? cut.slice(0, at) : cut.slice(0, HEADLINE_MAX - 1)).replace(/[\s,;:.\-–]+$/, '')}…`;
}

export function offerHeadline(type: OfferType, lines: readonly HeadlineLine[]): string {
  const amounts = lines
    .flatMap((l) => [l.cardCashback, l.upiCashback, l.slabCashback])
    .filter((m): m is string => m !== null && Number(m) > 0);
  if (amounts.length > 0) {
    const max = amounts.reduce((a, b) => (Number(b) > Number(a) ? b : a));
    const upTo = amounts.some((m) => Number(m) !== Number(max));
    return `${upTo ? 'Up to ' : ''}${rupeesText(max)} cashback`;
  }
  const pcts = lines.map((l) => l.cardCashbackPct).filter((p): p is number => p !== null && p > 0);
  if (pcts.length > 0) {
    const max = Math.max(...pcts);
    const upTo = pcts.some((p) => p !== max);
    return `${upTo ? 'Up to ' : ''}${Number(max.toFixed(2))}% card cashback`;
  }
  const emi = lines.find((l) => l.emiType !== null)?.emiType;
  if (emi) return EMI_LABEL[emi];
  if (type === 'exchange') return 'Exchange offer';
  const text = lines.find((l) => l.benefitText !== null)?.benefitText;
  if (text) return headlineText(text);
  return OFFER_TYPE_LABEL[type];
}
