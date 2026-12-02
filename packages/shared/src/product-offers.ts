import type { ProductOffer } from './catalogue.js';
import { priceInr } from './money.js';
import { EMI_LABEL, type OfferBenefit } from './offers.js';

/*
 * Ruling 344 (owner 23-11-2026): the product page's "Offers" row, one card per benefit of the
 * live brand offers covering the product (the marketplace pattern). Built from the structured
 * line fields only (decision 120).
 *
 * Ruling 347 (owner 23-11-2026): brand offers are CONSUMER offers (the reseller's customer pays
 * by UPI or card and gets the cashback). A figure worked out from GroNext's price to the dealer
 * ("Buy for ₹12,800 with cashback", "EMI ₹X a month") is misleading, so none is ever computed:
 * each card states only what the brand stated (the cashback, how the customer pays, the bill it
 * needs, the banks or apps, the EMI tenures, the last day).
 */

export type BenefitCardKind = 'cashback' | 'upi' | 'emi' | 'other';

export interface BenefitCard {
  key: string;
  offerId: string;
  kind: BenefitCardKind;
  /** The benefit, shown bold on a yellow mark ("₹1,500 cashback", "No-cost EMI"); null when none. */
  lead: string | null;
  /** How the customer gets it ("on UPI payment, bills from ₹39,999 · till 30-11"). */
  text: string;
  /** The banks, cards or payment apps, as the brand stated them. */
  bank: string | null;
  /** Kept for the tile layout; never a figure derived from a price (Ruling 347). Always null. */
  amount: string | null;
}

/**
 * Owner 27-11-2026 ("the light yellow again looks like AI"): Amazon's "Offers" cards. Each card's
 * bold title says what kind of offer it is (as Amazon's "Bank Offer", "Cashback", "No Cost EMI"),
 * and its two lines say the brand's benefit and how the customer gets it. Words only from the
 * card's own facts: nothing new is claimed.
 */
export function benefitTitle(c: Pick<BenefitCard, 'kind' | 'lead'> & { text?: string }): string {
  if (c.kind === 'cashback') return 'Bank offer';
  if (c.kind === 'upi') return 'UPI offer';
  if (c.kind === 'emi') return c.lead ?? 'EMI';
  return otherOfferKind(c.text ?? '').title;
}

/** What a brand's free-text benefit is about, read from its own words. */
export type OtherOfferKey =
  'warranty' | 'finance' | 'buyback' | 'referral' | 'software' | 'gift' | 'brand';

/**
 * Owner 28-11 ("this page is not that great looking"): every card said "Brand offer". A free-text
 * benefit is named by what its own words are about (Amazon's "Extended warranty", "Exchange"…);
 * nothing new is claimed, and an unknown one stays "Brand offer".
 */
export function otherOfferKind(text: string): { key: OtherOfferKey; title: string } {
  const t = text.toLowerCase();
  if (/warrant|damage protection|\badp\b|accidental/.test(t))
    return { key: 'warranty', title: 'Warranty & protection' };
  if (/processing fee|\bdbd\b|finance|financ|loan|consumer durable/.test(t))
    return { key: 'finance', title: 'Finance offer' };
  if (/buy ?back|exchange|trade[- ]in/.test(t))
    return { key: 'buyback', title: 'Buyback & exchange' };
  if (/refer/.test(t)) return { key: 'referral', title: 'Referral offer' };
  if (/office|microsoft|software|antivirus|subscription|game pass|adobe/.test(t))
    return { key: 'software', title: 'Software offer' };
  if (/gift|free |freebie|bundle/.test(t)) return { key: 'gift', title: 'Free gift' };
  return { key: 'brand', title: 'Brand offer' };
}

/** The card's two lines: the benefit then how ("₹2,500 cashback to your customer on card payment · …"). */
export function benefitBody(c: Pick<BenefitCard, 'kind' | 'lead' | 'text'>): string {
  return c.kind === 'emi' || c.lead === null ? c.text : `${c.lead} ${c.text}`;
}

/** At most this many cards in the row; "See all offers" opens the rest. */
export const BENEFIT_CARDS_MAX = 12;

const paiseOf = (m: string | null): number => {
  if (m === null) return 0;
  const n = Math.round(Number(m) * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** "₹4,895" for whole rupees, "₹2,447.50" otherwise. */
const money = (paise: number): string => priceInr((paise / 100).toFixed(2));

/** EMI tenures in months from the brand's text ("3 & 6 Mo, 9 Mo, 12 Mo" -> [3, 6, 9, 12]). */
export function emiMonths(text: string | null): number[] {
  if (!text) return [];
  const out = (text.match(/\d{1,2}/g) ?? []).map(Number).filter((n) => n >= 1 && n <= 60);
  return [...new Set(out)].sort((a, b) => a - b);
}

/** "till 30-11" from a yyyy-mm-dd date; '' when none. */
const till = (d: string | null): string => {
  const m = d ? /^\d{4}-(\d{2})-(\d{2})/.exec(d) : null;
  return m ? `till ${m[2]}-${m[1]}` : '';
};

const join = (...parts: string[]): string => parts.filter((x) => x !== '').join(' · ');

/** The latest of the lines' last days. */
const lastDay = (ds: (string | null)[]): string =>
  till(
    ds
      .filter((d): d is string => d !== null)
      .sort()
      .at(-1) ?? null,
  );

/** "Axis Bank, HDFC Bank, SBI Card +4 more" from the lines' bank texts, each bank once. */
export function bankList(texts: (string | null)[], show = 3): string | null {
  const seen = new Map<string, string>();
  for (const t of texts)
    for (const b of (t ?? '').split(/,|\/|&|\band\b/i)) {
      const n = b.trim();
      if (n !== '' && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    }
  const all = [...seen.values()];
  if (all.length === 0) return null;
  return all.length > show
    ? `${all.slice(0, show).join(', ')} +${all.length - show} more`
    : all.join(', ');
}

interface Tagged {
  l: OfferBenefit;
  offerId: string;
  end: string | null;
}

/** The offer of the line with the biggest benefit, for the card's link. */
const bestOffer = (xs: Tagged[], size: (l: OfferBenefit) => number): string =>
  xs.reduce((a, b) => (size(b.l) > size(a.l) ? b : a)).offerId;

const minBillText = (xs: Tagged[]): string => {
  const bills = xs.map((x) => paiseOf(x.l.minBill)).filter((n) => n > 0);
  return bills.length === 0 ? '' : `bills from ${money(Math.min(...bills))}`;
};

const flatOf = (l: OfferBenefit) => paiseOf(l.cardCashback) || paiseOf(l.slabCashback);
const pctOf = (l: OfferBenefit) =>
  l.cardCashbackPct !== null && l.cardCashbackPct > 0 ? l.cardCashbackPct : 0;
const pctText = (p: number) => `${Number(p.toFixed(2))}%`;

/**
 * The product page's offer cards (Rulings 344, 347, 370, 380). A brand offer can have dozens of lines
 * (HP: one per bank group and bill slab), so the lines of all the live offers covering the
 * product are summed up into at most one card per way the customer pays: card cashback, UPI
 * cashback, no-cost EMI, low-cost EMI, then each other benefit in the brand's words. A card says
 * "Up to" the biggest cashback the brand states, the lowest bill it needs, the banks or apps and
 * the last day; "See all offers" opens every line. Benefits are never added together (whether
 * two offers combine is in the brand's terms), nothing is worked out from GroNext's price, and a
 * line's "max amount" is not shown (it is not known whether it caps the cashback or the bill).
 */
export function benefitCards(
  offers: readonly ProductOffer[],
  price: string | null = null,
): BenefitCard[] {
  const p = price === null ? null : paiseOf(price) || null;
  const lines: Tagged[] = offers.flatMap((o) =>
    o.lines.map((l) => ({ l, offerId: o.id, end: l.validTo ?? o.validTo })),
  );
  const out: BenefitCard[] = [];
  const add = (offerId: string, t: Omit<BenefitCard, 'key' | 'offerId'>) =>
    out.push({ ...t, offerId, key: [t.kind, t.lead, t.text].join('|') });

  const card = lines.filter((x) => flatOf(x.l) > 0 || pctOf(x.l) > 0);
  const flatCard = card.filter((x) => flatOf(x.l) > 0);
  const pctCard = card.filter((x) => flatOf(x.l) === 0);
  if (flatCard.length > 0) {
    // Ruling 380: a cashback by bill slab shows the slab this product's price reaches (the
    // customer's bill is at least about that) and the next one up, never the top slab of the
    // whole offer ("Up to ₹15,000" on a ₹60,000 laptop). The price only picks the slab; no
    // figure is worked out from it (Ruling 347). Without a price: the lowest slab.
    const bill = (x: Tagged) => paiseOf(x.l.minBill);
    const reached = p === null ? [] : flatCard.filter((x) => bill(x) <= p);
    const base =
      reached.length > 0
        ? reached
        : flatCard.filter((x) => bill(x) === Math.min(...flatCard.map(bill)));
    const top = Math.max(...base.map((x) => flatOf(x.l)));
    const at = base.filter((x) => flatOf(x.l) === top);
    const atBill = Math.min(...at.map(bill));
    const above = flatCard.filter((x) => bill(x) > (p ?? atBill) && flatOf(x.l) > top);
    const nextBill = above.length > 0 ? Math.min(...above.map(bill)) : 0;
    const next = above.filter((x) => bill(x) === nextBill);
    const nextCash = next.length > 0 ? Math.max(...next.map((x) => flatOf(x.l))) : 0;
    add(bestOffer(at, flatOf), {
      kind: 'cashback',
      lead: `${money(top)} cashback`,
      text: join(
        'to your customer on card payment',
        atBill > 0 ? `bills from ${money(atBill)}` : '',
        nextCash > 0 ? `${money(nextCash)} on bills from ${money(nextBill)}` : '',
        lastDay(at.map((x) => x.end)),
      ),
      bank: bankList([...at, ...next].map((x) => x.l.banks ?? x.l.cardLabel)),
      amount: null,
    });
  }
  if (pctCard.length > 0) {
    const topPct = Math.max(...pctCard.map((x) => pctOf(x.l)));
    const several = new Set(pctCard.map((x) => pctOf(x.l))).size > 1;
    add(bestOffer(pctCard, pctOf), {
      kind: 'cashback',
      lead: `${several ? 'Up to ' : ''}${pctText(topPct)} cashback`,
      text: join(
        'to your customer on card payment',
        minBillText(pctCard),
        lastDay(pctCard.map((x) => x.end)),
      ),
      bank: bankList(pctCard.map((x) => x.l.banks ?? x.l.cardLabel)),
      amount: null,
    });
  }

  const upi = lines.filter((x) => paiseOf(x.l.upiCashback) > 0);
  if (upi.length > 0) {
    const top = Math.max(...upi.map((x) => paiseOf(x.l.upiCashback)));
    const several = new Set(upi.map((x) => paiseOf(x.l.upiCashback))).size > 1;
    add(
      bestOffer(upi, (l) => paiseOf(l.upiCashback)),
      {
        kind: 'upi',
        lead: `${several ? 'Up to ' : ''}${money(top)} cashback`,
        text: join(
          'to your customer on UPI payment',
          minBillText(upi),
          lastDay(upi.map((x) => x.end)),
        ),
        bank: bankList(upi.map((x) => x.l.upiNote)),
        amount: null,
      },
    );
  }

  for (const type of ['no_cost', 'low_cost'] as const) {
    const emi = lines.filter((x) => x.l.emiType === type);
    if (emi.length === 0) continue;
    const months = [...new Set(emi.flatMap((x) => emiMonths(x.l.emiTenures)))].sort(
      (a, b) => a - b,
    );
    add(emi[0]!.offerId, {
      kind: 'emi',
      lead: EMI_LABEL[type],
      text: join(
        'for your customer',
        months.length > 0 ? `up to ${months[months.length - 1]} months` : '',
        minBillText(emi),
        lastDay(emi.map((x) => x.end)),
      ),
      bank: bankList(emi.map((x) => x.l.banks ?? x.l.cardLabel)),
      amount: null,
    });
  }

  const seen = new Set<string>();
  for (const x of lines) {
    const l = x.l;
    const counted =
      flatOf(l) > 0 || pctOf(l) > 0 || paiseOf(l.upiCashback) > 0 || l.emiType !== null;
    const t = (l.benefitText ?? '').trim();
    if (counted || t === '' || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    add(x.offerId, {
      kind: 'other',
      lead: null,
      text: join(t, till(x.end)),
      bank: l.banks,
      amount: null,
    });
  }
  return out.slice(0, BENEFIT_CARDS_MAX);
}

/** Where "See all offers" goes: the one offer, else the brand's offers, else all offers. */
export function seeAllOffers(
  offers: readonly ProductOffer[],
): { offerId: string } | { brand: string | undefined } {
  if (offers.length === 1) return { offerId: offers[0]!.id };
  const brands = new Set(offers.map((o) => o.brand.slug));
  return { brand: brands.size === 1 ? [...brands][0] : undefined };
}

/** The longest brand wording kept in a one-line summary. */
const SUMMARY_TEXT = 40;

/**
 * The one line under a search result (Ruling 386): the offer cards' benefits, at most `max`
 * ("Up to ₹4,000 card cashback · Up to ₹500 UPI cashback · No-cost EMI · +1 more"). Same
 * Ruling 347: only what the brand stated, never a figure worked from a price. Null for none.
 */
export function offerSummary(cards: readonly BenefitCard[], max = 3): string | null {
  const parts = cards.map((c) => {
    if (c.kind === 'cashback' && c.lead) return c.lead.replace(/ cashback$/, ' card cashback');
    if (c.kind === 'upi' && c.lead) return c.lead.replace(/ cashback$/, ' UPI cashback');
    if (c.lead) return c.lead;
    const t = c.text.split(' · ')[0] ?? c.text;
    return t.length > SUMMARY_TEXT ? `${t.slice(0, SUMMARY_TEXT - 1).trimEnd()}…` : t;
  });
  if (parts.length === 0) return null;
  const rest = parts.length - max;
  return [...parts.slice(0, max), ...(rest > 0 ? [`+${rest} more`] : [])].join(' · ');
}

/** The kind of one offer line, for its icon and label on the offer page (owner 28-11). */
export type OfferLineKind = OtherOfferKey | 'card' | 'upi' | 'emi';
export const OFFER_LINE_TITLE: Readonly<Record<OfferLineKind, string>> = {
  card: 'Bank offer',
  upi: 'UPI offer',
  emi: 'EMI',
  warranty: 'Warranty & protection',
  finance: 'Finance offer',
  buyback: 'Buyback & exchange',
  referral: 'Referral offer',
  software: 'Software offer',
  gift: 'Free gift',
  brand: 'Brand offer',
};
/** From the line's own fields first, else its words. */
export function offerLineKind(
  l: Pick<
    OfferBenefit,
    'cardCashback' | 'cardCashbackPct' | 'slabCashback' | 'upiCashback' | 'emiType'
  >,
  words: string,
): OfferLineKind {
  if (l.cardCashback || l.cardCashbackPct || l.slabCashback) return 'card';
  if (l.upiCashback) return 'upi';
  if (l.emiType) return 'emi';
  return otherOfferKind(words).key;
}
