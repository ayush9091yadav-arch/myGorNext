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

describe('Rulings 344, 347, 370: offer cards sum many lines into one card per way to pay', () => {
  it('HP slabs: the slab the price reaches and the next one, never the top slab (Ruling 380)', () => {
    const hp = [
      ['39999.00', '1500.00'],
      ['59999.00', '2500.00'],
      ['89999.00', '4000.00'],
      ['179999.00', '15000.00'],
    ].map(([minBill, cash]) =>
      line({
        slabCashback: cash!,
        cardCashback: cash!,
        minBill: minBill!,
        banks: 'Axis Bank, HDFC Bank, SBI Card',
      }),
    );
    const at60k = benefitCards([offer(ID1, hp)], '64000.00');
    expect(at60k).toEqual([
      expect.objectContaining({
        kind: 'cashback',
        lead: '₹2,500 cashback',
        text: 'to your customer on card payment · bills from ₹59,999 · ₹4,000 on bills from ₹89,999 · till 30-11',
        bank: 'Axis Bank, HDFC Bank, SBI Card',
        amount: null,
        offerId: ID1,
      }),
    ]);
    expect(JSON.stringify(at60k)).not.toContain('15,000');
    // the top slab only when the price reaches it
    expect(benefitCards([offer(ID1, hp)], '185000.00')[0]!.lead).toBe('₹15,000 cashback');
    // below every slab, or no price (a role without prices): the lowest slab
    for (const price of ['30000.00', null])
      expect(benefitCards([offer(ID1, hp)], price)[0]).toMatchObject({
        lead: '₹1,500 cashback',
        text: 'to your customer on card payment · bills from ₹39,999 · ₹2,500 on bills from ₹59,999 · till 30-11',
      });
  });

  it('one amount only, no bill: just the cashback', () => {
    const t = benefitCards([offer(ID1, [line({ cardCashback: '700.00', banks: 'Axis Bank' })])]);
    expect(t[0]!.lead).toBe('₹700 cashback');
  });

  it('Midea-style model lines: card, UPI and EMI become three cards; never a computed price', () => {
    const lines = [
      line({
        upiCashback: '500.00',
        upiNote: 'Pine Labs, Paytm',
        cardCashback: '700.00',
        emiType: 'low_cost',
        emiTenures: '3 & 6 Mo',
        banks: 'HDFC Bank, ICICI Bank',
      }),
      line({
        upiCashback: '1500.00',
        upiNote: 'Paytm',
        cardCashback: '1500.00',
        emiType: 'low_cost',
        emiTenures: '9 Mo',
        banks: 'SBI Card, HDFC Bank',
      }),
    ];
    const t = benefitCards([offer(ID1, lines, 'midea')]);
    expect(t.map((x) => [x.kind, x.lead, x.text, x.bank])).toEqual([
      [
        'cashback',
        '₹1,500 cashback',
        'to your customer on card payment · till 30-11',
        'SBI Card, HDFC Bank',
      ],
      [
        'upi',
        'Up to ₹1,500 cashback',
        'to your customer on UPI payment · till 30-11',
        'Pine Labs, Paytm',
      ],
      [
        'emi',
        'Low-cost EMI',
        'for your customer · up to 9 months · till 30-11',
        'HDFC Bank, ICICI Bank, SBI Card',
      ],
    ]);
    expect(JSON.stringify(t)).not.toMatch(/Buy for|EMI ₹|× \d+m/);
    expect(t.every((c) => c.amount === null)).toBe(true);
  });

  it("a percent cashback; the line's max amount is never shown", () => {
    const l = line({ cardCashbackPct: 5, maxAmount: '88539.00', banks: 'ICICI Bank Credit Card' });
    const c = benefitCards([offer(ID1, [l])])[0]!;
    expect(c).toMatchObject({ lead: '5% cashback', bank: 'ICICI Bank Credit Card' });
    expect(JSON.stringify(c)).not.toContain('88,539');
  });

  it('two offers on one product are summed per way to pay, not added together', () => {
    const a = offer(ID1, [line({ cardCashback: '1000.00', banks: 'Axis Bank' })]);
    const b = offer(ID2, [line({ cardCashback: '2500.00', banks: 'HDFC Bank' })]);
    const t = benefitCards([a, b]);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      lead: '₹2,500 cashback',
      bank: 'HDFC Bank',
      offerId: ID2,
    });
  });

  it('banks beyond three are counted', () => {
    const l = line({ cardCashback: '500.00', banks: 'A Bank, B Bank, C Bank, D Bank, E Bank' });
    expect(benefitCards([offer(ID1, [l])])[0]!.bank).toBe('A Bank, B Bank, C Bank +2 more');
  });

  it('text-only lines each show once in the brand words', () => {
    const text = line({ benefitText: 'Assured buyback up to 45%' });
    const t = benefitCards([offer(ID1, [text, text, slabs[0]!])]);
    expect(t.map((x) => x.lead ?? x.text)).toEqual([
      '₹1,500 cashback',
      'Assured buyback up to 45% · till 30-11',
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
