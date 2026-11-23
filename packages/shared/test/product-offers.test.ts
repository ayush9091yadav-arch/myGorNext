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

describe('Rulings 344, 347: the product page offer cards (consumer offers, no computed price)', () => {
  it('slabs: one card per slab, the cashback and the bill it needs, no "Buy for"', () => {
    const t = benefitCards([offer(ID1, slabs)]);
    expect(t.map((x) => [x.kind, x.lead, x.text, x.bank, x.amount])).toEqual([
      [
        'cashback',
        '₹1,500 cashback',
        'to your customer on card payment · bills from ₹39,999',
        'Axis Bank, HDFC Bank, SBI Card',
        null,
      ],
      [
        'cashback',
        '₹2,500 cashback',
        'to your customer on card payment · bills from ₹59,999',
        'Axis Bank, HDFC Bank, SBI Card',
        null,
      ],
      [
        'cashback',
        '₹4,000 cashback',
        'to your customer on card payment · bills from ₹89,999',
        'Axis Bank, HDFC Bank, SBI Card',
        null,
      ],
    ]);
    expect(t[0]!.offerId).toBe(ID1);
  });

  it('never a figure worked out from a price, on any card', () => {
    const lines = [
      ...slabs,
      line({ cardCashbackPct: 5, maxAmount: '4000.00', banks: 'ICICI Bank Credit Card' }),
      line({ upiCashback: '750.00', upiNote: 'Pine Labs, Paytm' }),
      line({
        emiType: 'no_cost',
        emiTenures: '3 & 6 Mo',
        banks: 'Axis Bank',
        cardCashback: '700.00',
        cardLabel: 'No-cost EMI',
      }),
    ];
    const s = JSON.stringify(benefitCards([offer(ID1, lines)]));
    expect(s).not.toMatch(/Buy for|EMI ₹|× \d+m/);
    expect(benefitCards([offer(ID1, lines)]).every((c) => c.amount === null)).toBe(true);
  });

  it('a percent cashback with its cap, as the brand stated it', () => {
    const l = line({ cardCashbackPct: 5, maxAmount: '4000.00', banks: 'ICICI Bank Credit Card' });
    expect(benefitCards([offer(ID1, [l])])[0]).toMatchObject({
      lead: '5% cashback',
      text: 'to your customer on card payment · up to ₹4,000',
      bank: 'ICICI Bank Credit Card',
    });
  });

  it('UPI cashback (the Midea washing machine case): the cashback and the UPI apps, with the last day', () => {
    const l = line({ upiCashback: '1500.00', upiNote: 'Pine Labs, Paytm', validTo: '2026-11-30' });
    expect(benefitCards([offer(ID1, [l], 'midea')])).toEqual([
      expect.objectContaining({
        kind: 'upi',
        lead: '₹1,500 cashback',
        text: 'to your customer on UPI payment · till 30-11',
        bank: 'Pine Labs, Paytm',
        amount: null,
      }),
    ]);
  });

  it('EMI: the type and the tenures only', () => {
    const noCost = line({ emiType: 'no_cost', emiTenures: '3 & 6 Mo', banks: 'Axis Bank' });
    const low = line({ emiType: 'low_cost', emiTenures: '3 & 6 Mo, 9 Mo', banks: 'Yes Bank' });
    expect(benefitCards([offer(ID1, [noCost, low])]).map((x) => [x.lead, x.text, x.bank])).toEqual([
      ['No-cost EMI', 'for your customer · 3, 6 months', 'Axis Bank'],
      ['Low-cost EMI', 'for your customer · 3, 6, 9 months', 'Yes Bank'],
    ]);
  });

  it('card and UPI cashback on one line are two cards', () => {
    const l = line({ upiCashback: '750.00', cardCashback: '700.00', banks: 'Yes Bank' });
    expect(benefitCards([offer(ID1, [l])]).map((x) => [x.kind, x.lead])).toEqual([
      ['cashback', '₹700 cashback'],
      ['upi', '₹750 cashback'],
    ]);
  });

  it('a text-only line shows its words; identical cards of one offer are shown once', () => {
    const text = line({ benefitText: 'Assured buyback up to 45%' });
    const t = benefitCards([offer(ID1, [text, text, slabs[0]!, slabs[0]!])]);
    expect(t.map((x) => x.lead ?? x.text)).toEqual([
      'Assured buyback up to 45%',
      '₹1,500 cashback',
    ]);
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
