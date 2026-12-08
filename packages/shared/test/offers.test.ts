import { describe, expect, test } from 'vitest';
import {
  FeedOfferLine,
  BANNED_OFFER_WORDS,
  CatalogueHome,
  Offer,
  OffersFeed,
  OffersQuery,
  ProductCard,
  ProductsQuery,
  addOnLabel,
  brandTerms,
  cleanText,
  offerHeadline,
  plainTextProblem,
  stockKeysIn,
} from '../src/index.js';

const line = (over: Record<string, unknown> = {}) => ({
  appliesTo: 'group',
  items: [],
  group: 'LAPTOP',
  upiCashback: null,
  upiNote: null,
  cardCashback: 2000,
  cardCashbackPct: null,
  cardLabel: 'Credit cards',
  emiType: null,
  emiTenures: null,
  banks: 'Bank One, Bank Two',
  minBill: 40000,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  lineFrom: null,
  lineTo: null,
  ...over,
});
const offer = (over: Record<string, unknown> = {}) => ({
  code: 'BO-2026-00001',
  brand: 'BRAND-1',
  category: 'IT',
  title: 'Festive card cashback on laptops',
  offerType: 'card_cashback',
  audience: 'customers',
  status: 'Live',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
  partnerNote: null,
  lines: [line()],
  ...over,
});
const bundle = (over: Record<string, unknown> = {}) => ({
  code: 'SB-00001',
  mainItem: 'ITEM-0001',
  validFrom: '2026-11-01',
  validTo: null,
  showToPartners: true,
  addOns: [{ item: 'BAG-1', name: 'Laptop bag', units: 1 }],
  ...over,
});
const feed = (over: Record<string, unknown> = {}) => ({
  v: 1,
  kind: 'offers',
  generatedAt: '2026-11-22T10:00:00Z',
  offers: [offer()],
  bundles: [bundle()],
  ...over,
});

const money = (n: number | null) => (n === null ? null : `${n}.00`);
const hl = (over: Record<string, unknown>) => ({
  upiCashback: null,
  cardCashback: null,
  slabCashback: null,
  cardCashbackPct: null,
  emiType: null,
  benefitText: null,
  ...over,
});

describe('finance lines: dbdPct (store only, optional)', () => {
  test('is accepted on a line, optional, and kept 0 to 100', () => {
    expect(FeedOfferLine.safeParse(line({ dbdPct: 3.5, benefitText: 'No PF' })).success).toBe(true);
    expect(FeedOfferLine.safeParse(line({ dbdPct: null })).success).toBe(true);
    expect(FeedOfferLine.safeParse(line()).success).toBe(true);
    expect(FeedOfferLine.safeParse(line({ dbdPct: 101 })).success).toBe(false);
    expect(FeedOfferLine.safeParse(line({ dbdPct: -1 })).success).toBe(false);
  });
  test("the brand's MBD is not a key of the feed: a strict line refuses it", () => {
    expect(FeedOfferLine.safeParse(line({ mbdPct: 10.75 })).success).toBe(false);
  });
});

describe('offers feed (SC-2 offers v1)', () => {
  test('a good feed parses', () => {
    expect(OffersFeed.safeParse(feed()).success).toBe(true);
  });

  test('offers feed refuses unknown keys, a kind other than offers and a stock key', () => {
    expect(OffersFeed.safeParse(feed({ extra: 1 })).success).toBe(false);
    expect(OffersFeed.safeParse(feed({ kind: 'catalogue' })).success).toBe(false);
    expect(OffersFeed.safeParse(feed({ offers: [offer({ ruleText: 'x' })] })).success).toBe(false);
    expect(OffersFeed.safeParse(feed({ offers: [offer({ pdf: 'x' })] })).success).toBe(false);
    const withQty = feed({ bundles: [bundle({ addOns: [{ item: 'B', name: 'Bag', qty: 1 }] })] });
    expect(OffersFeed.safeParse(withQty).success).toBe(false);
    expect(stockKeysIn(withQty)).toEqual(['bundles.0.addOns.0.qty']);
    expect(OffersFeed.safeParse(feed({ offers: [offer({ status: 'Cancelled' })] })).success).toBe(
      false,
    );
  });

  test('onlyStores: 1-5000 card codes, or null/absent for every store; anything else is refused', () => {
    const ok = (onlyStores: unknown) =>
      OffersFeed.safeParse(feed({ offers: [offer({ lines: [line({ onlyStores })] })] })).success;
    expect(ok(['C00138'])).toBe(true);
    expect(ok(['C00138', 'C00138', 'TST-ab12_3.4'])).toBe(true); // duplicates are the worker's to drop
    expect(ok(null)).toBe(true);
    expect(OffersFeed.safeParse(feed()).success).toBe(true); // absent
    expect(ok(Array.from({ length: 5000 }, (_, i) => `C${i}`))).toBe(true);
    expect(ok(Array.from({ length: 5001 }, (_, i) => `C${i}`))).toBe(false);
    expect(ok([])).toBe(false);
    expect(ok('C00138')).toBe(false);
    for (const bad of ['', ' C1', 'C 1', 'C1;DROP', '<b>', 'x'.repeat(33), 'C\n1'])
      expect(ok([bad]), JSON.stringify(bad)).toBe(false);
    expect(ok([1])).toBe(false);
    expect(ok([null])).toBe(false);
  });

  test('a line names items only when it applies to items, a group only for a group', () => {
    const ok = (l: Record<string, unknown>) =>
      OffersFeed.safeParse(feed({ offers: [offer({ lines: [line(l)] })] })).success;
    expect(ok({ appliesTo: 'items', items: ['ITEM-1'], group: null })).toBe(true);
    expect(ok({ appliesTo: 'items', items: [], group: null })).toBe(false);
    expect(ok({ appliesTo: 'group', items: ['ITEM-1'] })).toBe(false);
    expect(ok({ appliesTo: 'group', group: null })).toBe(false);
    expect(ok({ appliesTo: 'brand', group: null })).toBe(true);
    expect(ok({ appliesTo: 'brand', group: 'LAPTOP' })).toBe(false);
    // a benefit is required, and line dates come in pairs and in order
    expect(ok({ cardCashback: null })).toBe(false);
    expect(ok({ lineFrom: '2026-11-05', lineTo: null })).toBe(false);
    expect(ok({ lineFrom: '2026-11-09', lineTo: '2026-11-05' })).toBe(false);
    expect(ok({ lineFrom: '2026-11-05', lineTo: '2026-11-09' })).toBe(true);
    expect(ok({ cardCashback: -1 })).toBe(false);
    expect(ok({ cardCashback: 10.5 })).toBe(false);
  });

  test('offer dates are ordered; at most 100 lines (Ruling 337: HP sends 42)', () => {
    expect(
      OffersFeed.safeParse(feed({ offers: [offer({ validFrom: '2026-12-01' })] })).success,
    ).toBe(false);
    const many = (n: number) => Array.from({ length: n }, () => line());
    for (const n of [42, 100])
      expect(OffersFeed.safeParse(feed({ offers: [offer({ lines: many(n) })] })).success).toBe(
        true,
      );
    expect(OffersFeed.safeParse(feed({ offers: [offer({ lines: many(101) })] })).success).toBe(
      false,
    );
  });

  test('an offer has no tick (Ruling 337); an older feed with one still parses; a bundle keeps it', () => {
    expect(OffersFeed.safeParse(feed()).success).toBe(true);
    for (const showToPartners of [true, false])
      expect(OffersFeed.safeParse(feed({ offers: [offer({ showToPartners })] })).success).toBe(
        true,
      );
    expect(OffersFeed.safeParse(feed({ offers: [offer({ showToPartners: 1 })] })).success).toBe(
      false,
    );
    const noTick: Record<string, unknown> = bundle();
    delete noTick['showToPartners'];
    expect(OffersFeed.safeParse(feed({ bundles: [noTick] })).success).toBe(false);
  });

  test('bundle add-ons carry units, never a price', () => {
    const priced = bundle({ addOns: [{ item: 'B', name: 'Bag', units: 1, price: 500 }] });
    expect(OffersFeed.safeParse(feed({ bundles: [priced] })).success).toBe(false);
    expect(OffersFeed.safeParse(feed({ bundles: [bundle({ addOns: [] })] })).success).toBe(false);
    const zero = bundle({ addOns: [{ item: 'B', name: 'Bag', units: 0 }] });
    expect(OffersFeed.safeParse(feed({ bundles: [zero] })).success).toBe(false);
    expect(addOnLabel({ name: 'Laptop bag', units: 1 })).toBe('Laptop bag');
    expect(addOnLabel({ name: 'Laptop bag', units: 2 })).toBe('2 × Laptop bag');
  });

  test('an add-on category is optional and one of IT, CE, SDA or OTHER (Ruling 279)', () => {
    for (const category of ['IT', 'CE', 'SDA', 'OTHER']) {
      const b = bundle({ addOns: [{ item: 'B', name: 'Bag', units: 1, category }] });
      expect(OffersFeed.safeParse(feed({ bundles: [b] })).success).toBe(true);
    }
    // an older feed without it still parses
    expect(OffersFeed.safeParse(feed({ bundles: [bundle()] })).success).toBe(true);
    for (const category of ['it', 'COOLER', '', null]) {
      const b = bundle({ addOns: [{ item: 'B', name: 'Bag', units: 1, category }] });
      expect(OffersFeed.safeParse(feed({ bundles: [b] })).success).toBe(false);
    }
  });
});

describe('plain text (decision 118)', () => {
  test('plain text check refuses markup, links, contacts and banned words', () => {
    expect(plainTextProblem('₹2,000 cashback on Bank One credit cards')).toBeNull();
    expect(plainTextProblem('EMI 3, 6, 9, 12, 18, 24 months')).toBeNull();
    expect(plainTextProblem('On bills of ₹40,000 or more')).toBeNull();
    expect(plainTextProblem('<b>Big</b> cashback')).toBe('markup');
    expect(plainTextProblem('See https://brand.example')).toBe('link');
    expect(plainTextProblem('See www.brand.example')).toBe('link');
    expect(plainTextProblem('Details on brandsite.com')).toBe('link');
    expect(plainTextProblem('Write to offers@brand.example')).toBe('email');
    expect(plainTextProblem('Call 9876543210')).toBe('phone');
    expect(plainTextProblem('Call +91 98765 43210')).toBe('phone');
    // review M1: stock, delivery, contact and link wording in its usual disguises
    for (const t of [
      'Only 5 units available',
      'Limited quantity, ships in 2 days',
      'Free shipping',
      'instock now',
      'Home delivering free',
      'WhatsApp us to book',
    ])
      expect(plainTextProblem(t), t).toBe('word');
    for (const t of [
      'Call 987-654-3210',
      'Call 98765 432 10',
      'Call 1800 123 4567',
      'Ring (98765) 43210',
    ])
      expect(plainTextProblem(t), t).toBe('phone');
    for (const t of ['bit.do/x', 'Visit brand.shop', 'wa.me/919', 'see offers.brand.in'])
      expect(plainTextProblem(t), t).toBe('link');
    // ordinary offer text stays clean
    for (const t of [
      'Available on credit cards',
      'Listed in the no.in list of banks',
      'Valid on 3, 6, 9 and 12 month EMI',
      'Up to ₹5,000 on bills of ₹40,000 or more',
      'Exchange any old TV, 2 per bill',
    ])
      expect(plainTextProblem(t), t).toBeNull();
    for (const t of [
      'While stocks last',
      'Free delivery',
      'Order now',
      'Mega scheme',
      'Guaranteed cashback',
      'Dispatch in 2 days',
    ])
      expect(plainTextProblem(t), t).toBe('word');
  });

  test("a brand offer's own text may say scheme; GroNext's texts may not (Ruling 337)", () => {
    const brand = { brandOfferText: true };
    for (const t of [
      'Dealer Scheme - Midea Pine Labs, Paytm Card & UPI Transaction Offer Sheet',
      'Schemes valid on HP laptops',
      'Mega scheme',
    ]) {
      expect(plainTextProblem(t, brand), t).toBeNull();
      expect(plainTextProblem(t), t).toBe('word');
    }
    // Ruling 338: the brand's own promise words too; GroNext's texts keep refusing them
    for (const t of [
      'Assured Buyback up to 45% on your next ASUS purchase',
      'Guaranteed cashback',
      'New models coming soon',
      'Launching soon, stay tuned',
    ]) {
      expect(plainTextProblem(t, brand), t).toBeNull();
      expect(plainTextProblem(t), t).toBe('word');
    }
    // every other check still applies to brand text
    expect(plainTextProblem('Assured cashback, free delivery', brand)).toBe('word');
    expect(plainTextProblem('Guaranteed: call 9876543210', brand)).toBe('phone');
    expect(plainTextProblem('Scheme while stocks last', brand)).toBe('word');
    expect(plainTextProblem('Free delivery scheme', brand)).toBe('word');
    expect(plainTextProblem('Scheme details at www.brand.example', brand)).toBe('link');
    expect(plainTextProblem('<b>Scheme</b>', brand)).toBe('markup');
    expect(plainTextProblem('Scheme helpline 9876543210', brand)).toBe('phone');
    expect(plainTextProblem('Scheme: write to offers@brand.example', brand)).toBe('email');
  });

  test('clean text drops control characters and collapses spaces', () => {
    expect(cleanText('  Big\u0000 \n\t cashback\u200b ')).toBe('Big cashback');
  });

  test('the brand terms line names the brand twice and promises nothing', () => {
    expect(brandTerms('Brand One')).toBe("Brand One's offer. Brand One's terms and dates apply.");
    expect(brandTerms('X')).not.toMatch(BANNED_OFFER_WORDS);
  });
});

describe('headline (decision 120)', () => {
  test('headline from structured fields', () => {
    expect(offerHeadline('card_cashback', [hl({ cardCashback: money(2000) })])).toBe(
      '₹2,000 cashback',
    );
    expect(
      offerHeadline('card_cashback', [
        hl({ cardCashback: money(2000) }),
        hl({ upiCashback: money(5000) }),
      ]),
    ).toBe('Up to ₹5,000 cashback');
    expect(offerHeadline('card_cashback', [hl({ cardCashbackPct: 10 })])).toBe('10% card cashback');
    expect(
      offerHeadline('card_cashback', [hl({ cardCashbackPct: 7.5 }), hl({ cardCashbackPct: 10 })]),
    ).toBe('Up to 10% card cashback');
    expect(offerHeadline('emi', [hl({ emiType: 'no_cost' })])).toBe('No-cost EMI');
    expect(offerHeadline('exchange', [hl({ benefitText: 'Old laptop exchange' })])).toBe(
      'Exchange offer',
    );
    expect(offerHeadline('other', [hl({ benefitText: 'Free bag with the laptop' })])).toBe(
      'Free bag with the laptop',
    );
    expect(offerHeadline('other', [hl({ benefitText: 'x'.repeat(80) })])).toBe('x'.repeat(80));
    // review P1 point 43: a long text is cut only at a word
    const long =
      'Pay just ₹100 more on extended warranty to get accidental damage protection '.repeat(3);
    const h = offerHeadline('other', [hl({ benefitText: long })]);
    expect(h.length).toBeLessThanOrEqual(141);
    expect(h.endsWith('…')).toBe(true);
    expect(long.startsWith(h.slice(0, -1))).toBe(true);
    expect(long.charAt(h.length - 1)).toBe(' ');
    expect(offerHeadline('upi_cashback', [hl({})])).toBe('UPI cashback');
  });
});

describe('partner-facing offers shapes', () => {
  const card = {
    id: '00000000-0000-4000-8000-000000000001',
    brand: { slug: 'brand-one', name: 'Brand One' },
    category: 'IT',
    title: 'Festive card cashback',
    type: 'card_cashback',
    audience: 'customers',
    headline: '₹2,000 cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
  };
  test('an offer has 1-100 lines with structured fields', () => {
    const benefit = {
      appliesTo: { kind: 'brand' },
      upiCashback: null,
      upiNote: null,
      cardCashback: '2000.00',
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
    };
    expect(
      Offer.safeParse({ ...card, note: null, lines: [benefit], productCount: 3 }).success,
    ).toBe(true);
    expect(Offer.safeParse({ ...card, note: null, lines: [], productCount: 3 }).success).toBe(
      false,
    );
    const rows = (n: number) => Array.from({ length: n }, () => benefit);
    expect(Offer.safeParse({ ...card, note: null, lines: rows(42), productCount: 3 }).success).toBe(
      true,
    );
    expect(
      Offer.safeParse({ ...card, note: null, lines: rows(101), productCount: 3 }).success,
    ).toBe(false);
  });

  test('queries are strict', () => {
    expect(OffersQuery.safeParse({ category: 'IT', brand: 'brand-one' }).success).toBe(true);
    expect(OffersQuery.safeParse({ category: 'OTHER' }).success).toBe(false);
    expect(OffersQuery.safeParse({ firm: 'x' }).success).toBe(false);
    expect(ProductsQuery.safeParse({ offer: card.id, has: 'bundle' }).success).toBe(true);
    expect(ProductsQuery.safeParse({ offer: 'not-a-uuid' }).success).toBe(false);
    expect(ProductsQuery.safeParse({ has: 'stock' }).success).toBe(false);
  });

  test('cards carry a bundle (names only) and an offer count; home carries offers and bundles', () => {
    const p = {
      id: card.id,
      name: 'Laptop',
      brand: 'Brand One',
      model: null,
      photo: null,
      isNew: false,
      bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] },
      offerCount: 2,
    };
    expect(ProductCard.safeParse(p).success).toBe(true);
    expect(ProductCard.safeParse({ ...p, bundle: { addOns: [] } }).success).toBe(false);
    const home = CatalogueHome.safeParse({
      data: { categories: [], newLaunches: [], boughtBefore: [], offers: [card], bundles: [p] },
      asOf: '2026-11-22T10:00:00.000Z',
    });
    expect(home.success).toBe(true);
  });
});
