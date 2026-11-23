import type { ProductOffer } from './catalogue.js';
import { formatInr } from './money.js';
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

/** At most this many cards in the row; "See all offers" opens the rest. */
export const BENEFIT_CARDS_MAX = 12;

const paiseOf = (m: string | null): number => {
  if (m === null) return 0;
  const n = Math.round(Number(m) * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** "₹4,895" for whole rupees, "₹2,447.50" otherwise. */
const money = (paise: number): string => formatInr((paise / 100).toFixed(2)).replace(/\.00$/, '');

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

function lineCards(l: OfferBenefit, emit: (t: Omit<BenefitCard, 'key' | 'offerId'>) => void) {
  let any = false;
  const bill = paiseOf(l.minBill) > 0 ? `bills from ${money(paiseOf(l.minBill))}` : '';
  const end = till(l.validTo);
  const cardBank = l.banks ?? l.cardLabel;
  const flat = paiseOf(l.cardCashback) || paiseOf(l.slabCashback);
  const pct = l.cardCashbackPct !== null && l.cardCashbackPct > 0 ? l.cardCashbackPct : 0;
  const cap = paiseOf(l.maxAmount);
  if (flat > 0) {
    emit({
      kind: 'cashback',
      lead: `${money(flat)} cashback`,
      text: join('to your customer on card payment', bill, end),
      bank: cardBank,
      amount: null,
    });
    any = true;
  } else if (pct > 0) {
    emit({
      kind: 'cashback',
      lead: `${Number(pct.toFixed(2))}% cashback`,
      text: join(
        'to your customer on card payment',
        cap > 0 ? `up to ${money(cap)}` : '',
        bill,
        end,
      ),
      bank: cardBank,
      amount: null,
    });
    any = true;
  }
  const upi = paiseOf(l.upiCashback);
  if (upi > 0) {
    emit({
      kind: 'upi',
      lead: `${money(upi)} cashback`,
      text: join('to your customer on UPI payment', bill, end),
      bank: l.upiNote,
      amount: null,
    });
    any = true;
  }
  if (l.emiType !== null) {
    const months = emiMonths(l.emiTenures);
    emit({
      kind: 'emi',
      lead: EMI_LABEL[l.emiType],
      text: join(
        'for your customer',
        months.length > 0 ? `${months.join(', ')} months` : '',
        bill,
        end,
      ),
      bank: l.banks ?? l.cardLabel,
      amount: null,
    });
    any = true;
  }
  if (!any && l.benefitText)
    emit({
      kind: 'other',
      lead: null,
      text: join(l.benefitText, end),
      bank: l.banks,
      amount: null,
    });
}

/**
 * The product page's offer cards (Rulings 344, 347): every benefit line of the live brand
 * offers, as the brand stated it, the same for every role. Identical cards of one offer are
 * shown once; at most BENEFIT_CARDS_MAX.
 */
export function benefitCards(offers: readonly ProductOffer[]): BenefitCard[] {
  const out: BenefitCard[] = [];
  const seen = new Set<string>();
  for (const o of offers) {
    const emit = (t: Omit<BenefitCard, 'key' | 'offerId'>) => {
      const key = [o.id, t.kind, t.lead, t.text, t.bank].join('|');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ ...t, key, offerId: o.id });
    };
    for (const l of o.lines) lineCards(l, emit);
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
