import { priceInr } from './money.js';
import type { OfferBenefit } from './offers.js';
import { emiMonths } from './product-offers.js';

/*
 * Ruling 416 (owner 23-11-2026, "Add 6"): "Explain to customer". A dealer at the counter shows
 * (or shares on WhatsApp) a brand's consumer offer to their customer in plain words: the product,
 * the brand, each benefit as a sentence ("Pay with HDFC Bank or ICICI Bank cards: get ₹2,500
 * cashback on bills from ₹59,999 (₹4,000 from ₹89,999)"), the last day and the brand's terms.
 *
 * The rules (Ruling 347 and the owner's "brand offers never show a Buy for price"):
 * - Only what the brand stated. No net, effective or "Buy for" price is ever worked out.
 * - The dealer may type their own selling price. It only picks the cashback slab that bill
 *   reaches ("For this bill: ₹2,500 cashback"); it is never sent to the server, and it is shown
 *   to the customer only when the dealer turns on "Show my price" (off by default).
 * - Nothing of GroNext's: no GroNext price (NLC), no internal note, for any role. The input takes
 *   only the product's name and photo id, so nothing else can reach the view.
 *
 * Every word is in EXPLAIN_STRINGS (one table per language, English now) so Gujarati and Hindi
 * can be added without touching the logic.
 */

export const EXPLAIN_LANGS = ['en'] as const;
export type ExplainLang = (typeof EXPLAIN_LANGS)[number];

export interface ExplainStrings {
  /** The button on the product page's offers and on the offer page. */
  button: string;
  dialogTitle: string;
  /** Above the dealer's own controls (never shared). */
  dealerOnly: string;
  priceLabel: string;
  priceHint: string;
  showPrice: string;
  showProduct: string;
  showFirm: string;
  customerView: string;
  copyText: string;
  copied: string;
  share: string;
  /** No share sheet for files or text here: the text was copied instead. */
  sharedByCopy: string;
  payWithLead: string;
  billFrom: string;
  cashbackHead: string;
  appliesAtPrice: string;
  ourPriceLabel: string;
  upiName: string;
  downloadImage: string;
  shareImage: string;
  shareText: string;
  close: string;
  imageFailed: string;
  offersFrom: (brands: string) => string;
  /** "A, B or C". */
  orList: (items: readonly string[]) => string;
  /** "A and B". */
  andList: (items: readonly string[]) => string;
  /** The bank list as cards: "HDFC Bank cards", "SBI Card" (already says card). */
  cards: (banks: string) => string;
  payWith: (cards: string) => string;
  payByCard: string;
  payByUpi: string;
  /** Owner 27-11: what a "full swipe" cashback means, under its block. */
  fullSwipeHint: string;
  cashback: (what: string) => string;
  getCashback: (what: string) => string;
  onBillsFrom: (bill: string) => string;
  slabMore: (what: string, bill: string) => string;
  months: (list: string) => string;
  emi: (label: string, months: string | null, on: string) => string;
  emiLabel: { no_cost: string; low_cost: string; plain: string };
  onCards: (cards: string) => string;
  onSameCards: string;
  onListedCards: string;
  till: (day: string) => string;
  validTill: (date: string) => string;
  terms: (brands: string) => string;
  askAt: (firm: string) => string;
  ourPrice: (price: string) => string;
  forThisBill: (what: string) => string;
  atYourPrice: (what: string, how: string) => string;
  withCards: (cards: string) => string;
  onUpi: string;
  belowSlab: (bill: string, what: string) => string;
  cardCashbackName: string;
  upiCashbackName: string;
  monthNames: readonly string[];
}

const commaList = (xs: readonly string[], last: string): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}`;

const en: ExplainStrings = {
  button: 'Explain to customer',
  dialogTitle: 'Explain to customer',
  dealerOnly: 'Only you see this part',
  priceLabel: 'Your selling price ₹',
  priceHint: 'Optional. Shows which cashback applies. Not saved.',
  showPrice: 'Show my price',
  showProduct: 'Show the product',
  showFirm: 'Add my shop name',
  customerView: 'What your customer sees',
  copyText: 'Copy text',
  copied: 'Copied',
  share: 'Share',
  sharedByCopy: 'Copied. Paste it into WhatsApp or a message.',
  payWithLead: 'Pay with',
  billFrom: 'Bill from',
  cashbackHead: 'Cashback',
  appliesAtPrice: 'Applies at your price',
  ourPriceLabel: 'Our price',
  upiName: 'UPI',
  downloadImage: 'Download image',
  shareImage: 'Share image',
  shareText: 'Share text',
  close: 'Close',
  imageFailed: 'The image could not be made. Share the text instead.',
  offersFrom: (b) => `Offers from ${b}`,
  orList: (xs) => commaList(xs, 'or'),
  andList: (xs) => commaList(xs, 'and'),
  cards: (b) => (/card/i.test(b.split(/\s+or\s+|,/).at(-1) ?? b) ? b : `${b} cards`),
  payWith: (c) => `Pay with ${c}`,
  payByCard: 'Pay by card',
  payByUpi: 'Pay by UPI',
  fullSwipeHint: 'Pay the whole bill in one go on the card, without EMI',
  cashback: (w) => `${w} cashback`,
  getCashback: (w) => `get ${w} cashback`,
  onBillsFrom: (b) => `on bills from ${b}`,
  slabMore: (w, b) => `${w} from ${b}`,
  months: (l) => `${l} months`,
  emi: (label, m, on) => `${label}${m ? ` for ${m}` : ''} ${on}`,
  emiLabel: { no_cost: 'No-cost EMI', low_cost: 'Low-cost EMI', plain: 'EMI' },
  onCards: (c) => `on ${c}`,
  onSameCards: 'on the same bank cards',
  onListedCards: 'on listed bank cards',
  till: (d) => `till ${d}`,
  validTill: (d) => `Valid till ${d}`,
  terms: (b) => `Offer by ${b}. Terms by the brand and bank apply.`,
  askAt: (f) => `Ask at ${f}`,
  ourPrice: (p) => `Our price: ${p}`,
  forThisBill: (w) => `For this bill: ${w} cashback`,
  atYourPrice: (w, how) => `At your price, the customer gets ${w} cashback${how}.`,
  withCards: (c) => ` with ${c}`,
  onUpi: ' on UPI',
  belowSlab: (b, w) => `At your price, the bill is under ${b}, so the ${w} does not apply.`,
  cardCashbackName: 'card cashback',
  upiCashbackName: 'UPI cashback',
  monthNames: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

/** All the explainer's words, per language. */
export const EXPLAIN_STRINGS: Readonly<Record<ExplainLang, ExplainStrings>> = { en };

/** What the explainer needs of an offer (a product page offer or the offer page's offer). */
export interface ExplainOffer {
  id: string;
  brand: { name: string; slug?: string };
  title: string;
  validTo: string;
  /** A partner-only offer (a dealer incentive) is never explained to a customer. */
  audience?: 'customers' | 'partners';
  lines: readonly OfferBenefit[];
}

/** The offers a customer may be told about (never a partner-only one). */
export const customerOffers = <T extends ExplainOffer>(offers: readonly T[]): T[] =>
  offers.filter((o) => o.audience !== 'partners');

export interface ExplainInput {
  offers: readonly ExplainOffer[];
  /** Only the name and photo are read: nothing else of a product (its price) can reach the view. */
  product?: { name: string; photo: { id: string } | null } | null;
  /** What the dealer typed (kept on the device only, never sent). */
  sellingPrice?: string | null;
  /** Show the typed price to the customer (default off). */
  showPrice?: boolean;
  firmName?: string | null;
  /** "Ask at <firm>" at the bottom (default on). */
  showFirm?: boolean;
  lang?: ExplainLang;
}

export type ExplainBenefitKind = 'card' | 'upi' | 'emi' | 'other';

export interface ExplainBenefit {
  key: string;
  kind: ExplainBenefitKind;
  offerId: string;
  /** The benefit as one plain sentence. */
  text: string;
  /** With a typed price: the slab that bill reaches ("For this bill: ₹2,500 cashback"). */
  applies: string | null;
  /** The card's parts (the sentence in `text` says the same): who to pay with, the slabs, the end. */
  parts: ExplainParts | null;
}

export interface ExplainSlab {
  /** "₹39,999", or null when any bill gets it. */
  bill: string | null;
  /** "₹1,500" or "12%". */
  cashback: string;
  /** The dealer's typed price reaches this slab. */
  applies: boolean;
}

export interface ExplainParts {
  /** "Pay with", "Pay by card", "Pay by UPI", "Low-cost EMI". */
  lead: string;
  /** The banks as the offer names them (card cashback and EMI); empty for UPI. */
  banks: string[];
  /** EMI only: every financier or bank the EMI names (the card's logo chips); [] otherwise. */
  emiBanks: string[];
  upi: boolean;
  /** Cashback slabs; empty for an EMI. */
  slabs: ExplainSlab[];
  /** "(12% cashback up to ₹5,000)": the brand's UPI note. */
  note: string | null;
  /** "till 30 Nov" when this ends before the others. */
  till: string | null;
  /** EMI only: "3, 6 or 9 months" and "on the same bank cards". */
  months: string | null;
  on: string | null;
}

export interface ExplainView {
  lang: ExplainLang;
  brand: string;
  /** The catalogue slug of the brand when one brand is explained (for its logo). */
  brandSlug: string | null;
  product: { name: string; photoId: string | null } | null;
  /** "Offers from HP" with a product; the offer's title without one. */
  heading: string;
  benefits: ExplainBenefit[];
  valid: string | null;
  terms: string;
  /** The dealer's price, only when "Show my price" is on. */
  price: string | null;
  /** The same price alone ("₹65,000") with its label, for the price block. */
  priceBlock: { label: string; amount: string } | null;
  askAt: string | null;
  /** For the dealer only (never in the customer view, the text or the image). */
  dealerNote: string[];
  /** The offers explained (for the usage events). */
  offerIds: string[];
}

const paiseOf = (m: string | null): number => {
  if (m === null) return 0;
  const n = Math.round(Number(m) * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** "₹4,895" for whole rupees, "₹2,447.50" otherwise. */
const money = (paise: number): string => priceInr((paise / 100).toFixed(2));

/** The most a dealer may type (₹10 crore), in paise. */
const PRICE_MAX = 1_000_000_000;

/** The dealer's typed price in paise ("₹ 65,000.50" -> 6500050); null when not a price. */
export function parseSellingPrice(text: string | null | undefined): number | null {
  const t = (text ?? '').replace(/[₹,\s]/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const p = Math.round(Number(t) * 100);
  return p > 0 && p <= PRICE_MAX ? p : null;
}

/** "30 Nov 2026" (with the year) or "30 Nov". */
const day = (s: ExplainStrings, iso: string, year: boolean): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = `${Number(m[3])} ${s.monthNames[Number(m[2]) - 1] ?? m[2]}`;
  return year ? `${d} ${m[1]}` : d;
};

/** Each bank once, in the brand's order ("Axis Bank, HDFC Bank / SBI Card" -> 3 banks). */
const banksOf = (texts: readonly (string | null)[]): string[] => {
  const seen = new Map<string, string>();
  for (const t of texts)
    for (const b of (t ?? '').split(/,|\/|&|\band\b/i)) {
      const n = b.trim();
      if (n !== '' && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    }
  return [...seen.values()];
};
const bankKey = (bs: readonly string[]) =>
  bs
    .map((b) => b.toLowerCase())
    .sort()
    .join('|');

/** Brand wording that must never reach the customer as an offer (owner: no "Buy for" price). */
const NO_PRICE_WORDS = /buy for|net price|effective price|after cashback|price after/i;

/** Owner 28-11: dealer-only wording (finance charges, payouts) never reaches the customer. */
export const DEALER_WORDS =
  /processing fee|\bdbd\b|\bmdr\b|subvention|payout|\bmargin\b|\bdealer\b|\bdistributor\b|excl\.?\s*gst/i;

/** Owner 28-11: a brand's internal offer name ("Dealer Scheme ... Offer Sheet") is not a customer heading. */
export const INTERNAL_TITLE =
  /dealer|scheme|offer sheet|pine ?labs|paytm|\bpos\b|distributor|partner|sell[- ]?in/i;

interface Line {
  l: OfferBenefit;
  offerId: string;
  end: string;
}

/** One cashback by bill slab: bill (paise, 0 = any bill) -> cashback (paise or percent). */
interface Group {
  kind: 'card' | 'upi';
  pct: boolean;
  banks: string[];
  note: string | null;
  slabs: { bill: number; value: number }[];
  offerId: string;
  end: string;
  /** The brand's name for the cashback ("Bank cashback", "Full Swipe Cashback"), or null. */
  label: string | null;
}

/**
 * The EMI kind of a line. A line with tenures but no EMI type (finance companies' EMI offers
 * arrive that way) is a plain "EMI"; one with cashback of its own stays a cashback line.
 */
const emiTypeOf = (l: OfferBenefit): 'no_cost' | 'low_cost' | 'plain' | null =>
  l.emiType ??
  ((l.emiTenures ?? '').trim() !== '' &&
  flatOf(l) === 0 &&
  pctOf(l) === 0 &&
  paiseOf(l.upiCashback) === 0
    ? 'plain'
    : null);

const flatOf = (l: OfferBenefit) => paiseOf(l.cardCashback) || paiseOf(l.slabCashback);
const pctOf = (l: OfferBenefit) =>
  l.cardCashbackPct !== null && l.cardCashbackPct > 0 ? l.cardCashbackPct : 0;

/** Lines -> groups by banks (or UPI note), slabs deduped; identical slabs across banks merged. */
function groups(
  lines: readonly Line[],
  kind: 'card' | 'upi',
  pct: boolean,
  value: (l: OfferBenefit) => number,
): Group[] {
  const byBanks = new Map<string, Group>();
  for (const x of lines) {
    const v = value(x.l);
    if (v <= 0) continue;
    const banks = kind === 'card' ? banksOf([x.l.banks ?? x.l.cardLabel]) : [];
    const note = kind === 'upi' ? (x.l.upiNote?.trim() ?? '') || null : null;
    const label = kind === 'card' ? x.l.cardLabel?.trim() || null : null;
    const key =
      kind === 'card'
        ? `${bankKey(banks)}|${(label ?? '').toLowerCase()}`
        : (note ?? '').toLowerCase();
    let g = byBanks.get(key);
    if (!g) {
      g = { kind, pct, banks, note, slabs: [], offerId: x.offerId, end: x.end, label };
      byBanks.set(key, g);
    }
    if (x.end > g.end) g.end = x.end;
    const bill = paiseOf(x.l.minBill);
    const s = g.slabs.find((y) => y.bill === bill);
    if (s) s.value = Math.max(s.value, v);
    else g.slabs.push({ bill, value: v });
  }
  const merged: Group[] = [];
  for (const g of byBanks.values()) {
    g.slabs.sort((a, b) => a.bill - b.bill);
    const sig = JSON.stringify(g.slabs);
    const same = merged.find(
      (m) =>
        m.kind === 'card' &&
        JSON.stringify(m.slabs) === sig &&
        m.end === g.end &&
        (m.label ?? '').toLowerCase() === (g.label ?? '').toLowerCase(),
    );
    if (same && kind === 'card') same.banks = banksOf([[...same.banks, ...g.banks].join(',')]);
    else merged.push(g);
  }
  return merged;
}

const what = (g: Group, v: number) => (g.pct ? `${Number(v.toFixed(2))}%` : money(v));

/** Build the customer-facing view (Ruling 416). */
export function explainOffers(input: ExplainInput): ExplainView {
  const lang = input.lang ?? 'en';
  const s = EXPLAIN_STRINGS[lang];
  const offers = customerOffers(input.offers);
  const lines: Line[] = offers.flatMap((o) =>
    // owner 28-11: a line with "Show to customers" unticked in Sales Connect is the partner's only
    o.lines
      .filter((l) => l.partnerOnly !== true)
      .map((l) => ({ l, offerId: o.id, end: l.validTo ?? o.validTo })),
  );
  const brands = [...new Set(offers.map((o) => o.brand.name))];
  const price = parseSellingPrice(input.sellingPrice ?? null);

  const flat = lines.filter((x) => flatOf(x.l) > 0);
  const pct = lines.filter((x) => flatOf(x.l) === 0 && pctOf(x.l) > 0);
  // owner 28-11: the same cashback twice (Toshiba's two UPI lines) is shown once, with its note
  const cash: Group[] = [];
  for (const g of [
    ...groups(flat, 'card', false, flatOf),
    ...groups(pct, 'card', true, pctOf),
    ...groups(lines, 'upi', false, (l) => paiseOf(l.upiCashback)),
  ]) {
    const sig = (x: Group) =>
      `${x.kind}|${x.pct}|${bankKey(x.banks)}|${(x.label ?? '').toLowerCase()}|${x.slabs.map((y) => `${y.bill}:${y.value}`).join(',')}`;
    const twin = cash.find((c) => sig(c) === sig(g));
    if (!twin) cash.push(g);
    else {
      if (twin.note === null) twin.note = g.note;
      if (g.end > twin.end) twin.end = g.end;
    }
  }
  const ends = lines.map((x) => x.end);
  const last = ends.length > 0 ? ends.reduce((a, b) => (b > a ? b : a)) : null;
  const tillPlain = (end: string): string | null =>
    last !== null && end < last ? s.till(day(s, end, false)) : null;
  const tillOf = (end: string) => (tillPlain(end) !== null ? ` (${tillPlain(end)})` : '');

  const benefits: ExplainBenefit[] = [];
  const dealerNote: string[] = [];
  const qualify = cash.length > 1;
  // owner 27-11 ("show that properly"): a "full swipe" cashback says what full swipe means
  for (const g of cash)
    if (g.kind === 'card' && g.note === null && /full\s*swipe/i.test(g.label ?? ''))
      g.note = s.fullSwipeHint;
  // owner 27-11 ("Sbi 2 different prices??"): when the card cashbacks are different offers (HP's
  // "Bank cashback" and SBI's "Full Swipe Cashback"), each block carries its own name
  const named =
    new Set(cash.filter((g) => g.kind === 'card').map((g) => (g.label ?? '').toLowerCase())).size >
    1;
  for (const g of cash) {
    const [first, ...rest] = g.slabs;
    if (!first) continue;
    const lead =
      g.kind === 'upi'
        ? s.payByUpi
        : g.banks.length > 0
          ? s.payWith(s.cards(s.orList(g.banks)))
          : s.payByCard;
    const leadShort =
      g.kind === 'upi' ? s.payByUpi : g.banks.length > 0 ? s.payWithLead : s.payByCard;
    const name = named && g.kind === 'card' && g.label ? g.label : null;
    let text = `${name ? `${name}: ` : ''}${lead}: ${s.getCashback(what(g, first.value))}`;
    if (first.bill > 0) text += ` ${s.onBillsFrom(money(first.bill))}`;
    if (rest.length > 0)
      text += ` (${rest.map((r) => s.slabMore(what(g, r.value), money(r.bill))).join(', ')})`;
    if (g.note) text += ` (${g.note})`;
    text += tillOf(g.end);

    let applies: string | null = null;
    let reachedBill = -1;
    if (price !== null) {
      const reached = g.slabs.filter((x) => x.bill <= price).at(-1);
      const how = !qualify
        ? ''
        : g.kind === 'upi'
          ? s.onUpi
          : g.banks.length > 0
            ? s.withCards(s.cards(s.orList(g.banks)))
            : '';
      if (reached) {
        reachedBill = reached.bill;
        applies = s.forThisBill(what(g, reached.value));
        dealerNote.push(s.atYourPrice(what(g, reached.value), how));
      } else
        dealerNote.push(
          s.belowSlab(money(first.bill), g.kind === 'upi' ? s.upiCashbackName : s.cardCashbackName),
        );
    }
    benefits.push({
      key: `${g.kind}|${text}`,
      kind: g.kind,
      offerId: g.offerId,
      text,
      applies,
      parts: {
        lead: name ? `${name} · ${leadShort.toLowerCase()}` : leadShort,
        banks: g.kind === 'card' ? g.banks : [],
        emiBanks: [],
        upi: g.kind === 'upi',
        slabs: g.slabs.map((x) => ({
          bill: x.bill > 0 ? money(x.bill) : null,
          cashback: what(g, x.value),
          applies: x.bill === reachedBill,
        })),
        note: g.note,
        till: tillPlain(g.end),
        months: null,
        on: null,
      },
    });
  }

  const cardBankKeys = new Set(cash.filter((g) => g.kind === 'card').map((g) => bankKey(g.banks)));
  for (const type of ['no_cost', 'low_cost', 'plain'] as const) {
    const emi = lines.filter((x) => emiTypeOf(x.l) === type);
    if (emi.length === 0) continue;
    const months = [...new Set(emi.flatMap((x) => emiMonths(x.l.emiTenures)))].sort(
      (a, b) => a - b,
    );
    const banks = banksOf(emi.map((x) => x.l.banks));
    const on =
      banks.length === 0
        ? s.onListedCards
        : cardBankKeys.has(bankKey(banks))
          ? s.onSameCards
          : s.onCards(s.cards(s.orList(banks)));
    const end = emi.map((x) => x.end).reduce((a, b) => (b > a ? b : a));
    const text =
      s.emi(
        s.emiLabel[type],
        months.length > 0 ? s.months(s.orList(months.map(String))) : null,
        on,
      ) + tillOf(end);
    const specific = banks.length > 0 && !cardBankKeys.has(bankKey(banks));
    benefits.push({
      key: `emi|${text}`,
      kind: 'emi',
      offerId: emi[0]!.offerId,
      text,
      applies: null,
      parts: {
        lead: s.emiLabel[type],
        banks: specific ? banks : [],
        emiBanks: banks,
        upi: false,
        slabs: [],
        note: null,
        till: tillPlain(end),
        months: months.length > 0 ? s.months(s.orList(months.map(String))) : null,
        on,
      },
    });
  }

  const seen = new Set<string>();
  for (const x of lines) {
    const l = x.l;
    const counted =
      flatOf(l) > 0 || pctOf(l) > 0 || paiseOf(l.upiCashback) > 0 || emiTypeOf(l) !== null;
    const t = (l.benefitText ?? '').trim();
    if (
      counted ||
      t === '' ||
      NO_PRICE_WORDS.test(t) ||
      DEALER_WORDS.test(t) ||
      seen.has(t.toLowerCase())
    )
      continue;
    seen.add(t.toLowerCase());
    const text = t + tillOf(x.end);
    benefits.push({
      key: `other|${text}`,
      kind: 'other',
      offerId: x.offerId,
      text,
      applies: null,
      parts: null,
    });
  }

  const firm = (input.firmName ?? '').trim();
  const brandText = s.andList(brands);
  return {
    lang,
    brand: brandText,
    brandSlug: brands.length === 1 ? (offers[0]?.brand.slug ?? null) : null,
    product: input.product
      ? { name: input.product.name, photoId: input.product.photo?.id ?? null }
      : null,
    heading:
      input.product || offers.length !== 1
        ? s.offersFrom(brandText)
        : offers[0] && !INTERNAL_TITLE.test(offers[0].title)
          ? offers[0].title
          : s.offersFrom(brandText),
    benefits,
    valid: last !== null ? s.validTill(day(s, last, true)) : null,
    terms: s.terms(brandText),
    price: input.showPrice === true && price !== null ? s.ourPrice(money(price)) : null,
    priceBlock:
      input.showPrice === true && price !== null
        ? { label: s.ourPriceLabel, amount: money(price) }
        : null,
    askAt: input.showFirm !== false && firm !== '' ? s.askAt(firm) : null,
    dealerNote,
    offerIds: [...new Set(offers.map((o) => o.id))],
  };
}

/** The text version for WhatsApp (*bold*, bullets). Never the dealer's note. */
export function explainShareText(v: ExplainView): string {
  const out = [`*${v.product?.name ?? v.heading}*`];
  if (v.product) out.push(`${v.heading}:`);
  for (const b of v.benefits) {
    out.push(`• ${b.text}`);
    // one slab: the line above already says it; several: say which one this bill reaches
    if (b.applies && (b.parts?.slabs.length ?? 0) > 1) out.push(`   ${b.applies}`);
  }
  if (v.price) out.push(v.price);
  if (v.valid) out.push(v.valid);
  out.push(v.terms);
  if (v.askAt) out.push(v.askAt);
  return out.join('\n');
}

/** Greedy word wrap to `max` characters a line (a longer word is cut). */
export function wrapWords(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w0 of text.split(/\s+/).filter((x) => x !== '')) {
    let w = w0;
    while (w.length > max) {
      if (cur !== '') {
        out.push(cur);
        cur = '';
      }
      out.push(w.slice(0, max));
      w = w.slice(max);
    }
    if (cur === '') cur = w;
    else if (cur.length + 1 + w.length <= max) cur += ` ${w}`;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur !== '') out.push(cur);
  return out;
}

/**
 * Owner 28-11 (the Offers page showed "TOSHIBA_Dealer_Scheme_-_Pine_Labs,_Paytm Card & UPI
 * Transaction Offer Sheet"): the title a partner sees. A file-name style title is spaced, and a
 * title written for GroNext's books (dealer, scheme, Pine Labs, offer sheet…) becomes
 * "<Brand> customer offer"; the brand's own titles ("ASUS Diwali Dhamaka") stay as they are.
 */
export function offerTitleShown(title: string, brand: string): string {
  const t = title
    .replace(/_+/g, ' ')
    // M1 (UX review 09-12-2026): only a hyphen already spaced on one side (a file name's
    // "_-_"); "No-cost EMI" and model codes such as "CQ-LA965B" keep theirs
    .replace(/\s+-\s*|\s*-\s+/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
  return t === '' || INTERNAL_TITLE.test(t) ? `${brand} customer offer` : t;
}

/** "Ends today" / "Ends tomorrow" / "Ends in 3 days" within a week of the last day (yyyy-mm-dd); else ''. */
export function endsSoonText(validTo: string, now: Date = new Date()): string {
  const [y, m, d] = validTo.split('-').map(Number);
  if (!y || !m || !d) return '';
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.UTC(y, m - 1, d) - today) / 86_400_000);
  if (days < 0 || days > 7) return '';
  return days === 0 ? 'Ends today' : days === 1 ? 'Ends tomorrow' : `Ends in ${days} days`;
}
