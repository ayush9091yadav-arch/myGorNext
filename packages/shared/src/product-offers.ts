import type { ProductOffer } from './catalogue.js';
import { formatInr } from './money.js';
import { EMI_LABEL, type OfferBenefit } from './offers.js';

/*
 * Ruling 344 (owner 23-11-2026): the product page's "Offers" row, one card per benefit of the
 * live brand offers covering the product (the marketplace pattern). Built from the structured
 * line fields only (decision 120). A computed figure ("Buy for", EMI a month) needs the
 * product's GST-inclusive price, which only a price role receives: called with `price` null
 * (any other role, a stale or price-on-request product) a card carries only what the brand
 * stated (a flat cashback, a percentage, the banks, the EMI tenures), never a figure derived
 * from GroNext's price.
 */

export type BenefitCardKind = 'cashback' | 'upi' | 'emi' | 'other';

export interface BenefitCard {
  key: string;
  offerId: string;
  kind: BenefitCardKind;
  /** The computed figure, shown bold on a yellow mark ("Buy for ₹97,900"); null when none. */
  lead: string | null;
  /** The rest of the first line ("with cashback", "No-cost EMI", the brand's own text). */
  text: string;
  /** The banks or the card the benefit is on, as the brand stated them. */
  bank: string | null;
  /** Right-aligned: the cashback ("₹4,895") or the EMI saving ("−₹700"); null when none. */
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

/** Whole rupees, rounded ("Buy for" and EMI a month). */
const roundRupees = (paise: number): string => money(Math.round(paise / 100) * 100);

/** EMI tenures in months from the brand's text ("3 & 6 Mo, 9 Mo, 12 Mo" -> [3, 6, 9, 12]). */
export function emiMonths(text: string | null): number[] {
  if (!text) return [];
  const out = (text.match(/\d{1,2}/g) ?? []).map(Number).filter((n) => n >= 1 && n <= 60);
  return [...new Set(out)].sort((a, b) => a - b);
}

const flatCash = (l: OfferBenefit): number => paiseOf(l.cardCashback) || paiseOf(l.slabCashback);

/**
 * Slab lines ("₹2,500 on a bill of ₹59,999 or more"): with a price, only the highest slab the
 * price reaches applies, per offer and bank group; a slab above the price does not apply.
 * Without a price, one card per bank group says "Up to" the largest slab.
 */
function slabGroups(o: ProductOffer, price: number | null) {
  const plain: OfferBenefit[] = [];
  const groups = new Map<string, OfferBenefit[]>();
  for (const l of o.lines) {
    if (paiseOf(l.minBill) === 0) {
      plain.push(l);
      continue;
    }
    if (price !== null && price < paiseOf(l.minBill)) continue;
    const k = [l.banks, l.cardLabel, l.emiType, l.emiTenures, l.validTo].join('~');
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  return { plain, groups: [...groups.values()] };
}

function cashTiles(
  l: OfferBenefit,
  price: number | null,
  emit: (t: Omit<BenefitCard, 'key' | 'offerId'>) => void,
): boolean {
  let any = false;
  const bank = l.banks ?? l.cardLabel;
  const flat = flatCash(l);
  const pct = l.cardCashbackPct !== null && l.cardCashbackPct > 0 ? l.cardCashbackPct : 0;
  const cap = paiseOf(l.maxAmount);
  let cash = flat;
  if (cash === 0 && pct > 0 && price !== null) {
    cash = Math.round((price * pct) / 100);
    if (cap > 0) cash = Math.min(cash, cap);
  }
  if (cash > 0 && price !== null && price - cash > 0) {
    emit({
      kind: 'cashback',
      lead: `Buy for ${roundRupees(price - cash)}`,
      text: 'with cashback',
      bank,
      amount: money(cash),
    });
    any = true;
  } else if (flat > 0) {
    emit({ kind: 'cashback', lead: null, text: 'Cashback', bank, amount: money(flat) });
    any = true;
  } else if (pct > 0) {
    const p = Number(pct.toFixed(2));
    emit({
      kind: 'cashback',
      lead: null,
      text: `${p}% cashback${cap > 0 ? `, up to ${money(cap)}` : ''}`,
      bank,
      amount: null,
    });
    any = true;
  }
  const upi = paiseOf(l.upiCashback);
  if (upi > 0) {
    const ub = l.upiNote ? `UPI · ${l.upiNote}` : 'UPI';
    if (price !== null && price - upi > 0)
      emit({
        kind: 'upi',
        lead: `Buy for ${roundRupees(price - upi)}`,
        text: 'with UPI cashback',
        bank: ub,
        amount: money(upi),
      });
    else emit({ kind: 'upi', lead: null, text: 'UPI cashback', bank: ub, amount: money(upi) });
    any = true;
  }
  if (l.emiType !== null) {
    const months = emiMonths(l.emiTenures);
    // An EMI saving is the line's flat cashback when the brand says it is on EMI too.
    const saving = /emi/i.test(l.cardLabel ?? '') ? flat : 0;
    const n = months.length > 0 ? months[months.length - 1]! : 0;
    // Only a no-cost EMI can be worked out: a low-cost EMI's interest is not stated.
    if (l.emiType === 'no_cost' && price !== null && n > 0 && price - saving > 0)
      emit({
        kind: 'emi',
        lead: `EMI ${roundRupees((price - saving) / n)} × ${n}m`,
        text: EMI_LABEL.no_cost,
        bank: l.banks ?? l.cardLabel,
        amount: saving > 0 ? `−${money(saving)}` : null,
      });
    else
      emit({
        kind: 'emi',
        lead: null,
        text: `${EMI_LABEL[l.emiType]}${months.length > 0 ? ` · ${months.join(', ')} months` : ''}`,
        bank: l.banks ?? l.cardLabel,
        amount: null,
      });
    any = true;
  }
  return any;
}

/**
 * The product page's offer cards (Ruling 344). `price` is the product's GST-inclusive price
 * for a price role, else null. Cards from the same offer that say the same are shown once;
 * computed cards first, at most BENEFIT_CARDS_MAX.
 */
export function benefitCards(offers: readonly ProductOffer[], price: string | null): BenefitCard[] {
  const p = price === null ? null : paiseOf(price) || null;
  const out: BenefitCard[] = [];
  const seen = new Set<string>();
  for (const o of offers) {
    const emit = (t: Omit<BenefitCard, 'key' | 'offerId'>) => {
      const key = [o.id, t.kind, t.lead, t.text, t.bank, t.amount].join('|');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ ...t, key, offerId: o.id });
    };
    const { plain, groups } = slabGroups(o, p);
    for (const l of plain) {
      const any = cashTiles(l, p, emit);
      if (!any && l.benefitText)
        emit({ kind: 'other', lead: null, text: l.benefitText, bank: l.banks, amount: null });
    }
    for (const g of groups) {
      const top = g.reduce((a, b) => (paiseOf(b.minBill) > paiseOf(a.minBill) ? b : a));
      if (p !== null) {
        cashTiles(top, p, emit);
        continue;
      }
      const best = g.reduce((a, b) => (flatCash(b) > flatCash(a) ? b : a));
      const low = Math.min(...g.map((l) => paiseOf(l.minBill)));
      if (flatCash(best) > 0)
        emit({
          kind: 'cashback',
          lead: null,
          text: `Cashback on bills from ${money(low)}`,
          bank: best.banks ?? best.cardLabel,
          amount: `${g.length > 1 ? 'Up to ' : ''}${money(flatCash(best))}`,
        });
      else cashTiles(best, null, emit);
    }
  }
  const rank = (t: BenefitCard) => (t.lead !== null ? 0 : t.amount !== null ? 1 : 2);
  return out
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map((x) => x.t)
    .slice(0, BENEFIT_CARDS_MAX);
}

/** Where "See all offers" goes: the one offer, else the brand's offers, else all offers. */
export function seeAllOffers(
  offers: readonly ProductOffer[],
): { offerId: string } | { brand: string | undefined } {
  if (offers.length === 1) return { offerId: offers[0]!.id };
  const brands = new Set(offers.map((o) => o.brand.slug));
  return { brand: brands.size === 1 ? [...brands][0] : undefined };
}
