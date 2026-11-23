import { describe, expect, it } from 'vitest';
import {
  CLIENT_EVENT_KINDS,
  CLIENT_EVENT_SUBJECT,
  EXPLAIN_STRINGS,
  USAGE_PROPS,
  explainImageBlocks,
  explainOffers,
  explainShareText,
  customerOffers,
  parseSellingPrice,
  Product,
  wrapWords,
  type ExplainInput,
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

const offer = (id: string, lines: OfferBenefit[], brand = 'hp', validTo = '2026-12-15') =>
  ({
    id,
    brand: { slug: brand, name: brand.toUpperCase() },
    category: 'IT',
    title: 'Welcome Winter Offer',
    type: 'card_cashback',
    audience: 'customers',
    headline: 'Cashback',
    validFrom: '2026-11-16',
    validTo,
    lines,
  }) satisfies ProductOffer;

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

// The demo HP offer (BO-2026-00003-1): the same bill slabs for two bank groups, lines ending 30-11.
const HP_SLABS = [
  ['39999.00', '1500.00'],
  ['59999.00', '2500.00'],
  ['89999.00', '4000.00'],
];
const hpLines = [
  'Axis Bank, HDFC Bank, SBI Card',
  'Kotak Mahindra Bank, BOBCARD, RBL Bank',
].flatMap((banks) =>
  HP_SLABS.map(([minBill, cash]) =>
    line({
      cardCashback: cash!,
      slabCashback: cash!,
      minBill: minBill!,
      cardLabel: 'Bank cashback',
      banks,
      validTo: '2026-11-30',
    }),
  ),
);
const hp = offer(ID1, hpLines);

// The demo Midea line: card + UPI cashback and low-cost EMI on one line, no bill slab.
const MIDEA_BANKS = 'Yes Bank, BOB, IDFC, SCAPIA, South Indian Bank, HSBC credit cards';
const midea = offer(
  ID2,
  [
    line({
      cardCashback: '1500.00',
      upiCashback: '1000.00',
      upiNote: 'Valid on Pine Labs and Paytm POS terminals',
      cardLabel: 'Credit card / No-cost EMI',
      emiType: 'low_cost',
      emiTenures: '3 & 6 Mo, 9 Mo',
      banks: MIDEA_BANKS,
      maxAmount: '31039.00',
      benefitText: '12 Mo: NO',
    }),
  ],
  'midea',
  '2026-11-23',
);

const product = { name: 'HP Victus 15 Gaming Laptop', photo: { id: ID2 } };
const explain = (x: Partial<ExplainInput> = {}) =>
  explainOffers({ offers: [hp], product, firmName: 'Shree Ram Computers', ...x });

/** Every string the customer could see or receive: the view, the share text, the image. */
const everything = (x: Partial<ExplainInput> = {}) => {
  const v = explain(x);
  return [
    JSON.stringify(v),
    explainShareText(v),
    explainImageBlocks(v)
      .map((b) => b.text)
      .join('\n'),
  ].join('\n');
};

describe('Ruling 416: "Explain to customer", plain words from the brand offer', () => {
  it('flat slabs: one sentence per bank group, identical slabs merged, every bank named', () => {
    const v = explain();
    expect(v.benefits).toHaveLength(1);
    expect(v.benefits[0]!.text).toBe(
      'Pay with Axis Bank, HDFC Bank, SBI Card, Kotak Mahindra Bank, BOBCARD or RBL Bank cards: ' +
        'get ₹1,500 cashback on bills from ₹39,999 (₹2,500 from ₹59,999, ₹4,000 from ₹89,999)',
    );
    expect(v.brand).toBe('HP');
    expect(v.product).toEqual({ name: 'HP Victus 15 Gaming Laptop', photoId: ID2 });
    // The lines end 30-11 (before the offer's 15-12): the customer is told the lines' day.
    expect(v.valid).toBe('Valid till 30 Nov 2026');
    expect(v.terms).toBe('Offer by HP. Terms by the brand and bank apply.');
    expect(v.askAt).toBe('Ask at Shree Ram Computers');
    expect(v.offerIds).toEqual([ID1]);
  });

  it('different slabs per bank group stay two sentences', () => {
    const v = explain({
      offers: [
        offer(ID1, [
          line({ cardCashback: '2500.00', minBill: '59999.00', banks: 'HDFC Bank, ICICI Bank' }),
          line({ cardCashback: '4000.00', minBill: '89999.00', banks: 'HDFC Bank, ICICI Bank' }),
          line({ cardCashback: '1000.00', minBill: '59999.00', banks: 'SBI Card' }),
        ]),
      ],
    });
    expect(v.benefits.map((b) => b.text)).toEqual([
      'Pay with HDFC Bank or ICICI Bank cards: get ₹2,500 cashback on bills from ₹59,999 (₹4,000 from ₹89,999)',
      'Pay with SBI Card: get ₹1,000 cashback on bills from ₹59,999',
    ]);
  });

  it('card + UPI + low-cost EMI on one line (Midea), the brand note kept, "12 Mo: NO" not shown', () => {
    const v = explain({ offers: [midea] });
    expect(v.benefits.map((b) => [b.kind, b.text])).toEqual([
      [
        'card',
        'Pay with Yes Bank, BOB, IDFC, SCAPIA, South Indian Bank or HSBC credit cards: get ₹1,500 cashback',
      ],
      ['upi', 'Pay by UPI: get ₹1,000 cashback (Valid on Pine Labs and Paytm POS terminals)'],
      ['emi', 'Low-cost EMI for 3, 6 or 9 months on the same bank cards'],
    ]);
    expect(v.valid).toBe('Valid till 23 Nov 2026');
    expect(v.terms).toBe('Offer by MIDEA. Terms by the brand and bank apply.');
  });

  it('percent cashback, no-cost EMI on listed bank cards, and the brand words as they are', () => {
    const v = explain({
      offers: [
        offer(ID1, [
          line({ cardCashbackPct: 10, banks: 'ICICI Bank', minBill: '20000.00' }),
          line({ emiType: 'no_cost', emiTenures: '3, 6, 9 months' }),
          line({ upiCashback: '500.00' }),
          line({ benefitText: 'Exchange your old laptop for up to ₹5,000 extra' }),
          line({ benefitText: 'Buy for ₹49,999 with cashback' }),
        ]),
      ],
    });
    expect(v.benefits.map((b) => b.text)).toEqual([
      'Pay with ICICI Bank cards: get 10% cashback on bills from ₹20,000',
      'Pay by UPI: get ₹500 cashback',
      'No-cost EMI for 3, 6 or 9 months on listed bank cards',
      'Exchange your old laptop for up to ₹5,000 extra',
    ]);
  });

  it('a part that ends before the others says its own day', () => {
    const v = explain({
      offers: [
        offer(ID1, [
          line({ upiCashback: '500.00', validTo: '2026-11-25' }),
          line({ emiType: 'no_cost', emiTenures: '6' }),
        ]),
      ],
    });
    expect(v.benefits.map((b) => b.text)).toEqual([
      'Pay by UPI: get ₹500 cashback (till 25 Nov)',
      'No-cost EMI for 6 months on listed bank cards',
    ]);
    expect(v.valid).toBe('Valid till 15 Dec 2026');
  });

  it('a partner-only offer (dealer incentive) is never explained to the customer', () => {
    const partners = {
      ...offer(ID2, [line({ benefitText: 'Dealer incentive ₹700 a unit' })]),
      audience: 'partners' as const,
    };
    const v = explain({ offers: [hp, partners] });
    expect(v.offerIds).toEqual([ID1]);
    expect(JSON.stringify(v)).not.toContain('incentive');
    expect(customerOffers([hp, partners])).toEqual([hp]);
  });

  it('two brands on one view: both named in the terms', () => {
    expect(explain({ offers: [hp, midea] }).terms).toBe(
      'Offer by HP and MIDEA. Terms by the brand and bank apply.',
    );
  });

  it('from the offer page (no product): the offer title is the heading', () => {
    const v = explain({ product: null });
    expect(v.product).toBeNull();
    expect(v.heading).toBe('Welcome Winter Offer');
  });

  it('the shop name line is on by default and can be turned off; empty name: none', () => {
    expect(explain({ showFirm: false }).askAt).toBeNull();
    expect(explain({ firmName: '  ' }).askAt).toBeNull();
  });
});

describe('Ruling 416: the dealer’s selling price picks the cashback slab', () => {
  it('parses what the dealer types; nothing silly', () => {
    expect(parseSellingPrice('65000')).toBe(6_500_000);
    expect(parseSellingPrice('₹ 65,000.50')).toBe(6_500_050);
    expect(parseSellingPrice('1,09,999')).toBe(10_999_900);
    for (const x of ['', ' ', '0', '-5', 'abc', '12a', '1e9', '99999999999']) {
      expect(parseSellingPrice(x), x).toBeNull();
    }
  });

  it('highlights the slab the price reaches and tells the dealer', () => {
    const v = explain({ sellingPrice: '65000' });
    expect(v.benefits[0]!.applies).toBe('For this bill: ₹2,500 cashback');
    expect(v.dealerNote).toEqual(['At your price, the customer gets ₹2,500 cashback.']);
    expect(explain({ sellingPrice: '95,000' }).benefits[0]!.applies).toBe(
      'For this bill: ₹4,000 cashback',
    );
    // At exactly the slab's bill it applies.
    expect(explain({ sellingPrice: '59999' }).benefits[0]!.applies).toBe(
      'For this bill: ₹2,500 cashback',
    );
  });

  it('below the lowest bill: no cashback, said plainly', () => {
    const v = explain({ sellingPrice: '30000' });
    expect(v.benefits[0]!.applies).toBeNull();
    expect(v.dealerNote).toEqual([
      'At your price, the bill is under ₹39,999, so the card cashback does not apply.',
    ]);
  });

  it('each bank group gets its own note when they differ; percent and UPI too', () => {
    const v = explain({
      sellingPrice: '70000',
      offers: [
        offer(ID1, [
          line({ cardCashback: '2500.00', minBill: '59999.00', banks: 'HDFC Bank' }),
          line({ cardCashback: '1000.00', minBill: '59999.00', banks: 'SBI Card' }),
          line({ cardCashbackPct: 5, banks: 'Axis Bank' }),
          line({ upiCashback: '500.00', minBill: '50000.00' }),
        ]),
      ],
    });
    expect(v.dealerNote).toEqual([
      'At your price, the customer gets ₹2,500 cashback with HDFC Bank cards.',
      'At your price, the customer gets ₹1,000 cashback with SBI Card.',
      'At your price, the customer gets 5% cashback with Axis Bank cards.',
      'At your price, the customer gets ₹500 cashback on UPI.',
    ]);
  });

  it('the price is shown to the customer only when the dealer turns it on (default off)', () => {
    expect(explain({ sellingPrice: '65000' }).price).toBeNull();
    expect(everything({ sellingPrice: '65000' })).not.toContain('65,000');
    const on = explain({ sellingPrice: '65000', showPrice: true });
    expect(on.price).toBe('Our price: ₹65,000');
    expect(explainShareText(on)).toContain('Our price: ₹65,000');
  });

  it('never a "Buy for", net or effective price, in any output, with or without a price', () => {
    const banned = /buy for|net price|effective|after cashback|you pay|final price|−|price after/i;
    for (const x of [
      {},
      { sellingPrice: '65000' },
      { sellingPrice: '65000', showPrice: true },
      { sellingPrice: '200000', showPrice: true, offers: [hp, midea] },
    ]) {
      expect(everything(x)).not.toMatch(banned);
      // No figure is worked out from the price: the only amounts are the brand's and the typed one.
      const v = explain({ ...x, offers: x.offers ?? [hp] });
      const amounts = everything(x).match(/₹\d{1,3}(,\d{2,3})*/g) ?? [];
      const allowed = new Set([
        ...HP_SLABS.flat().map((m) => `₹${Number(m).toLocaleString('en-IN')}`),
        '₹1,000',
        '₹1,500',
        '₹65,000',
        '₹2,00,000',
      ]);
      for (const a of amounts)
        expect(allowed, `${a} in ${JSON.stringify(v.benefits)}`).toContain(a);
    }
    // The strings table holds no such words either.
    expect(JSON.stringify(EXPLAIN_STRINGS)).not.toMatch(banned);
  });

  it('no GroNext price ever: a full product with its NLC passed in shows nothing of it', () => {
    // Parsed, so fields other branches add (with defaults) never break this fixture.
    const full = Product.parse({
      id: ID1,
      name: 'HP Victus 15 Gaming Laptop',
      brand: 'HP',
      model: null,
      photo: { id: ID2 },
      price: { amountInclGst: '58123.45', from: '2026-11-01' },
      isNew: false,
      bundle: null,
      offerCount: 1,
      partNo: null,
      warranty: null,
      category: 'IT',
      group: { slug: 'laptops', name: 'Laptops' },
      photos: [],
      offers: [hp],
    });
    const out = everything({ product: full, sellingPrice: '65000', showPrice: true });
    for (const s of ['58,123', '58123', 'NLC', 'GroNext', 'myGroNext'])
      expect(out).not.toContain(s);
    expect(explain({ product: full }).product).toEqual({ name: full.name, photoId: ID2 });
  });
});

describe('Ruling 416: the share text and the image card', () => {
  it('a WhatsApp text: bold title, bullets, the slab for this bill, validity, terms, shop', () => {
    const v = explain({ sellingPrice: '65000', showPrice: true });
    expect(explainShareText(v)).toBe(
      [
        '*HP Victus 15 Gaming Laptop*',
        'Offers from HP:',
        '• Pay with Axis Bank, HDFC Bank, SBI Card, Kotak Mahindra Bank, BOBCARD or RBL Bank cards: get ₹1,500 cashback on bills from ₹39,999 (₹2,500 from ₹59,999, ₹4,000 from ₹89,999)',
        '   For this bill: ₹2,500 cashback',
        'Our price: ₹65,000',
        'Valid till 30 Nov 2026',
        'Offer by HP. Terms by the brand and bank apply.',
        'Ask at Shree Ram Computers',
      ].join('\n'),
    );
    // The dealer's note is never in what is shared.
    expect(explainShareText(v)).not.toContain('At your price');
  });

  it('the image card: the same lines in order, for the canvas and the phone', () => {
    const v = explain({ sellingPrice: '65000' });
    const b = explainImageBlocks(v);
    expect(b.map((x) => x.role)).toEqual([
      'brand',
      'title',
      'heading',
      'benefit',
      'applies',
      'valid',
      'terms',
      'shop',
    ]);
    expect(b.map((x) => x.text).join('\n')).not.toContain('At your price');
  });

  it('wraps words to a width, never splitting a word unless it is longer than the line', () => {
    expect(wrapWords('Pay with HDFC Bank cards: get ₹2,500 cashback', 20)).toEqual([
      'Pay with HDFC Bank',
      'cards: get ₹2,500',
      'cashback',
    ]);
    expect(wrapWords('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrapWords('', 10)).toEqual([]);
  });

  it('copy lives in one table per language (English now)', () => {
    expect(Object.keys(EXPLAIN_STRINGS)).toEqual(['en']);
    expect(EXPLAIN_STRINGS.en.button).toBe('Explain to customer');
  });
});

describe('Ruling 416: usage events (Ruling 398)', () => {
  it('offer_explain_view and offer_explain_share are client kinds naming the offer, no props', () => {
    for (const k of ['offer_explain_view', 'offer_explain_share'] as const) {
      expect(CLIENT_EVENT_KINDS).toContain(k);
      expect(CLIENT_EVENT_SUBJECT[k]).toBe('offer');
      expect(USAGE_PROPS[k].safeParse({}).success).toBe(true);
      expect(USAGE_PROPS[k].safeParse({ price: 1 }).success).toBe(false);
    }
  });
});
