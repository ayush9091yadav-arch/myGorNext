import { describe, expect, test } from 'vitest';
import {
  BANNED_CATALOGUE_WORDS,
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  SORT_LABEL,
  WITHHELD_TEXT,
  benefitRows,
  listQueryString,
  offerPath,
  offersPath,
  productPath,
  productsPath,
  rupees,
  listSorts,
  sortAllowed,
  validText,
  withText,
  type OfferBenefit,
} from '../src/index.js';

const line = (over: Partial<OfferBenefit> = {}): OfferBenefit => ({
  upiCashback: null,
  cardCashback: null,
  cardCashbackPct: null,
  cardLabel: null,
  upiNote: null,
  emiType: null,
  emiTenures: null,
  banks: null,
  minBill: null,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  appliesTo: { kind: 'brand' },
  validTo: null,
  ...over,
});

describe('catalogue view helpers (shared by web and app)', () => {
  test('list paths keep the fixed key order and encode the search', () => {
    expect(listQueryString({ sort: 'name', q: 'i5 16gb', category: 'IT' })).toBe(
      'q=i5%2016gb&category=IT&sort=name',
    );
    expect(productsPath({})).toBe('/catalogue/products');
    expect(productsPath({ has: 'bundle' }, 'c/1')).toBe(
      '/catalogue/products?has=bundle&cursor=c%2F1',
    );
    expect(productPath('a1')).toBe('/catalogue/products/a1');
  });

  test('offers paths', () => {
    expect(offersPath({})).toBe('/catalogue/offers');
    expect(offersPath({ category: 'CE', brand: 'nova' })).toBe(
      '/catalogue/offers?category=CE&brand=nova',
    );
    expect(offerPath('x')).toBe('/catalogue/offers/x');
  });

  test('price sorts only for price roles', () => {
    expect(sortAllowed('owner', 'price_asc')).toBe(true);
    expect(sortAllowed('purchaser', 'price_desc')).toBe(true);
    expect(sortAllowed('accounts', 'price_asc')).toBe(false);
    expect(sortAllowed('viewer', 'price_desc')).toBe(false);
    expect(sortAllowed('viewer', 'newest')).toBe(true);
  });

  test('Ruling 413: Bestsellers, Newest and Offers first next to the default, which stays first', () => {
    expect(listSorts(true)).toEqual([
      'relevance',
      'bestseller',
      'newest',
      'offers',
      'name',
      'price_asc',
      'price_desc',
    ]);
    expect(listSorts(false)).toEqual([
      'newest',
      'bestseller',
      'offers',
      'name',
      'price_asc',
      'price_desc',
    ]);
    expect(SORT_LABEL.bestseller).toBe('Bestsellers');
    expect(SORT_LABEL.offers).toBe('Offers first');
    // Rank only: no sales words; every role may use them (no price in them).
    for (const s of ['bestseller', 'offers'] as const) {
      expect(SORT_LABEL[s]).not.toMatch(BANNED_CATALOGUE_WORDS);
      expect(SORT_LABEL[s]).not.toMatch(/sold|units|bought|sales|\d/i);
      for (const r of ['owner', 'purchaser', 'accounts', 'viewer'] as const)
        expect(sortAllowed(r, s)).toBe(true);
    }
  });

  test('price words: whole rupees, bundle add-ons by name', () => {
    expect(rupees('54990.00')).toBe('₹54,990');
    expect(
      withText({
        addOns: [
          { name: 'Laptop bag', units: 1 },
          { name: 'Mouse', units: 2 },
        ],
      }),
    ).toBe('+ Laptop bag + 2 × Mouse');
    expect(validText('2026-11-01', '2026-11-30')).toBe('Valid 01-11-2026 to 30-11-2026');
  });

  test('benefit rows come from the structured fields only', () => {
    expect(
      benefitRows(
        line({ cardCashback: '2000.00', cardLabel: 'credit cards', minBill: '40000.00' }),
        'Nova',
      ),
    ).toEqual([
      '₹2,000 cashback on credit cards',
      'On bills of ₹40,000 or more',
      'Applies to every Nova product',
    ]);
    expect(
      benefitRows(
        line({ emiType: 'no_cost', emiTenures: '3, 6, 9', appliesTo: { kind: 'items', count: 1 } }),
        'Nova',
      ),
    ).toEqual(['No-cost EMI · 3, 6, 9 months', 'Applies to 1 product']);
  });

  test('a finance line shows the tenure and the store\'s cost as "Your cost"', () => {
    expect(
      benefitRows(
        line({
          emiTenures: '15/0',
          benefitText: 'PF: customer pays ₹399',
          dbdPct: 3.5,
          appliesTo: { kind: 'items', count: 2 },
        }),
        'Nova',
      ),
    ).toEqual([
      'EMI · 15 months, no advance EMIs',
      'PF: customer pays ₹399',
      'Your cost: 3.5%',
      'Applies to 2 products',
    ]);
    expect(benefitRows(line({ emiTenures: '12/2', benefitText: 'No PF' }), 'Nova')[0]).toBe(
      'EMI · 12 months, 2 advance EMIs',
    );
    // no cost sent (or none worth showing): no row
    for (const dbdPct of [undefined, null, 0])
      expect(benefitRows(line({ emiTenures: '10/1', dbdPct }), 'Nova').join('|')).not.toMatch(
        /Your cost/,
      );
  });

  test('no fixed word says stock, order, scheme or coming soon', () => {
    const words = [
      ...Object.values(SORT_LABEL),
      ...Object.values(WITHHELD_TEXT),
      NO_PRICE_ROLE,
      PRICE_ORDER_OFF,
    ].join(' | ');
    expect(words).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(words).not.toMatch(/\bstock\b|cart|whatsapp/i);
  });
});
