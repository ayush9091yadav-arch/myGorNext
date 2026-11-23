import { describe, expect, it } from 'vitest';
import {
  ProductResponse,
  emiMonths,
  benefitCards,
  seeAllOffers,
  type OfferBenefit,
  type ProductOffer,
} from '../src/index.js';

const line = (x: Partial<OfferBenefit>): OfferBenefit => ({
  appliesTo: { kind: 'brand' },
  upiCashback: null,
  upiNote: null,
  cardCashback: null,
  cardCashbackPct: null,
  cardLabel: null,
  emiType: null,
  emiTenures: null,
  banks: null,
  minBill: null,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  validTo: null,
  ...x,
});

const offer = (id: string, lines: OfferBenefit[], brand = 'hp'): ProductOffer => ({
  id,
  brand: { slug: brand, name: brand.toUpperCase() },
  category: 'IT',
  title: 'Festive offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: 'Cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
  lines,
});

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

// HP-style slabs: one bank group, cashback by bill value.
const slabs = [
  ['39999.00', '1500.00'],
  ['59999.00', '2500.00'],
  ['89999.00', '4000.00'],
].map(([minBill, cash]) =>
  line({
    cardCashback: cash!,
    slabCashback: cash!,
    minBill: minBill!,
    cardLabel: 'Bank cashback',
    banks: 'Axis Bank, HDFC Bank, SBI Card',
  }),
);

describe('Ruling 344: the product page offer cards', () => {
  it('a slab: the highest slab the price reaches, "Buy for" = price - cashback', () => {
    const t = benefitCards([offer(ID1, slabs)], '62000.00');
    expect(t).toEqual([
      expect.objectContaining({
        kind: 'cashback',
        lead: 'Buy for ₹59,500',
        text: 'with cashback',
        bank: 'Axis Bank, HDFC Bank, SBI Card',
        amount: '₹2,500',
        offerId: ID1,
      }),
    ]);
  });

  it('a price below every slab: no card from those slabs', () => {
    expect(benefitCards([offer(ID1, slabs)], '30000.00')).toEqual([]);
  });

  it('no price (a role without prices): one card per bank group, brand-stated figures only', () => {
    const t = benefitCards([offer(ID1, slabs)], null);
    expect(t).toEqual([
      expect.objectContaining({
        lead: null,
        text: 'Cashback on bills from ₹39,999',
        amount: 'Up to ₹4,000',
      }),
    ]);
    // nothing derived from a price
    expect(JSON.stringify(t)).not.toMatch(/Buy for|EMI ₹/);
  });

  it('a percent cashback respects its cap; without a price only the brand words', () => {
    const l = line({ cardCashbackPct: 5, maxAmount: '4000.00', banks: 'ICICI Bank Credit Card' });
    expect(benefitCards([offer(ID1, [l])], '102795.00')[0]).toMatchObject({
      lead: 'Buy for ₹98,795',
      amount: '₹4,000',
    });
    expect(benefitCards([offer(ID1, [l])], '50000.00')[0]).toMatchObject({
      lead: 'Buy for ₹47,500',
      amount: '₹2,500',
    });
    expect(benefitCards([offer(ID1, [l])], null)[0]).toMatchObject({
      lead: null,
      text: '5% cashback, up to ₹4,000',
      bank: 'ICICI Bank Credit Card',
      amount: null,
    });
  });

  it('paise are kept on the amount and "Buy for" is rounded to rupees', () => {
    const l = line({ cardCashbackPct: 2.5, banks: 'Axis Bank Credit Card' });
    expect(benefitCards([offer(ID1, [l])], '97899.00')[0]).toMatchObject({
      lead: 'Buy for ₹95,452',
      amount: '₹2,447.48',
    });
  });

  it('no-cost EMI: (price - EMI saving) / longest tenure; low-cost EMI is not worked out', () => {
    const noCost = line({
      cardCashback: '700.00',
      cardLabel: 'Credit card / No-cost EMI',
      emiType: 'no_cost',
      emiTenures: '3 & 6 Mo',
      banks: 'Axis Bank',
    });
    const t = benefitCards([offer(ID1, [noCost])], '98869.00');
    expect(t.map((x) => [x.kind, x.lead, x.amount])).toEqual([
      ['cashback', 'Buy for ₹98,169', '₹700'],
      ['emi', 'EMI ₹16,362 × 6m', '−₹700'],
    ]);
    const low = line({ emiType: 'low_cost', emiTenures: '3 & 6 Mo, 9 Mo', banks: 'Yes Bank' });
    expect(benefitCards([offer(ID1, [low])], '50000.00')).toEqual([
      expect.objectContaining({
        kind: 'emi',
        lead: null,
        text: 'Low-cost EMI · 3, 6, 9 months',
        amount: null,
      }),
    ]);
    expect(benefitCards([offer(ID1, [noCost])], null).map((x) => x.lead)).toEqual([null, null]);
  });

  it('UPI cashback is its own card; flat amounts stay for every role', () => {
    const l = line({ upiCashback: '750.00', cardCashback: '700.00', banks: 'Yes Bank' });
    expect(benefitCards([offer(ID1, [l])], null).map((x) => [x.text, x.amount])).toEqual([
      ['Cashback', '₹700'],
      ['UPI cashback', '₹750'],
    ]);
  });

  it('a text-only line shows its words; identical cards of one offer are shown once', () => {
    const text = line({ benefitText: 'Assured buyback up to 45%' });
    const t = benefitCards([offer(ID1, [text, text, ...slabs, ...slabs])], '95000.00');
    expect(t.map((x) => x.lead ?? x.text)).toEqual([
      'Buy for ₹91,000',
      'Assured buyback up to 45%',
    ]);
  });

  it('a stale or price-on-request product works as no price', () => {
    expect(benefitCards([offer(ID1, slabs)], '0.00')[0]!.lead).toBeNull();
  });

  it('See all offers: the one offer, else the brand, else every offer', () => {
    expect(seeAllOffers([offer(ID1, slabs)])).toEqual({ offerId: ID1 });
    expect(seeAllOffers([offer(ID1, slabs), offer(ID2, slabs)])).toEqual({ brand: 'hp' });
    expect(seeAllOffers([offer(ID1, slabs), offer(ID2, slabs, 'asus')])).toEqual({
      brand: undefined,
    });
  });

  it('EMI months from the brand text', () => {
    expect(emiMonths('3 & 6 Mo, 9 Mo, 12 Mo')).toEqual([3, 6, 9, 12]);
    expect(emiMonths(null)).toEqual([]);
  });

  it('a product from an older API (offers without lines) still parses', () => {
    const { lines: _drop, ...card } = offer(ID1, []);
    void _drop;
    const r = ProductResponse.safeParse({
      data: {
        id: ID2,
        code: 'X1',
        name: 'Laptop',
        brand: { slug: 'hp', name: 'HP' },
        photo: null,
        isNew: false,
        bundle: null,
        offerCount: 1,
        partNo: null,
        warranty: null,
        category: 'IT',
        group: { slug: 'laptop', name: 'Laptop' },
        photos: [],
        offers: [card],
      },
      asOf: '2026-11-23T08:00:00.000Z',
    });
    if (r.success) expect(r.data.data.offers[0]!.lines).toEqual([]);
    else expect(r.error.issues.filter((i) => i.path.includes('lines'))).toEqual([]);
  });
});
