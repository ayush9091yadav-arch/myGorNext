import { describe, expect, test } from 'vitest';
import {
  FEW_RESULTS,
  fewAnchor,
  offerSummary,
  popularBrands,
  popularGroups,
  productsPath,
  similarOrder,
  underItems,
  underRails,
  wideRows,
  type BenefitCard,
  type ProductCard,
} from '../src/index.js';

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  name: `Nimbus Book ${n}`,
  brand: 'Nimbus',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const at = (n: number, amount: string, brand = 'Nimbus') =>
  card(n, { brand, price: { amountInclGst: amount, from: '2026-11-01' } });
const c = (slug: string, count: number) => ({ slug, name: slug.toUpperCase(), count });

describe('few results (Ruling 386)', () => {
  test('wide rows for 1 to 4 products only', () => {
    expect(FEW_RESULTS).toBe(4);
    expect([0, 1, 4, 5].map(wideRows)).toEqual([false, true, true, false]);
  });

  test('anchor: the biggest group and brand of the facets', () => {
    expect(
      fewAnchor({ groups: [c('aio', 1), c('laptop', 3)], brands: [c('hp', 2), c('asus', 2)] }),
    ).toEqual({ group: { slug: 'laptop', name: 'LAPTOP' }, brand: { slug: 'asus', name: 'ASUS' } });
    expect(fewAnchor({ groups: [], brands: [c('hp', 0)] })).toEqual({});
  });

  test('a search of 1 to 4: similar, more from the brand, customer offers in the group', () => {
    const anchor = { group: { slug: 'laptop', name: 'Laptop' }, brand: { slug: 'hp', name: 'HP' } };
    const rails = underRails({ q: '883tu' }, 1, false, '', anchor);
    expect(rails.map((r) => [r.title, productsPath(r.query)])).toEqual([
      ['Similar products', '/catalogue/products?group=laptop'],
      ['More from HP', '/catalogue/products?brand=hp'],
      ['Customer offers in Laptop', '/catalogue/products?group=laptop&has=offer'],
    ]);
    // A list of products with offers gets no offers rail.
    expect(underRails({ q: 'x', has: 'offer' }, 2, false, '', anchor).map((r) => r.id)).toEqual([
      'similar',
      'brand',
    ]);
    // Too many, more pages, an offer's products, no results: nothing.
    expect(underRails({ q: 'x' }, 5, false, '', anchor)).toEqual([]);
    expect(underRails({ q: 'x' }, 3, true, '', anchor)).toEqual([]);
    expect(underRails({ offer: card(1).id }, 2, false, '', anchor)).toEqual([]);
    expect(underRails({ q: 'x' }, 0, false, '', anchor)).toEqual([]);
  });

  test('a short list of one category keeps Ruling 373 (no duplicate rails)', () => {
    const anchor = { group: { slug: 'aio', name: 'Aio' }, brand: { slug: 'hp', name: 'HP' } };
    expect(
      underRails({ category: 'IT', group: 'aio' }, 3, false, 'IT', anchor).map((r) => r.id),
    ).toEqual(['more', 'more-offers']);
  });

  test('similar: the same brand first, then the nearest price', () => {
    const like = at(1, '64000', 'HP');
    const got = similarOrder(
      [at(2, '30000', 'Asus'), at(3, '90000', 'HP'), at(4, '60000', 'Asus'), at(5, '70000', 'HP')],
      like,
    );
    expect(got.map((p) => p.id.slice(-1))).toEqual(['5', '3', '4', '2']);
    // No prices (roles without prices): the brand first, else the API's order.
    const plain = similarOrder(
      [card(2, { brand: 'Asus' }), card(3, { brand: 'HP' })],
      card(1, { brand: 'HP' }),
    );
    expect(plain.map((p) => p.id.slice(-1))).toEqual(['3', '2']);
  });

  test('rails leave out the listed cards and drop one with fewer than 2 of its own', () => {
    const listed = [card(1)];
    const out = underItems(listed, [
      { id: 'similar', items: [card(1), card(2), card(3)] },
      { id: 'brand', items: [card(1), card(4)] },
    ]);
    expect(out['similar']!.map((p) => p.id)).toEqual([card(2).id, card(3).id]);
    expect(out['brand']).toEqual([]);
  });

  test('0 results: the biggest groups (each once) and brands', () => {
    expect(
      popularGroups(
        [{ groups: [c('tv', 4), c('laptop', 9)] }, { groups: [c('ac', 6), c('tv', 4), c('x', 0)] }],
        3,
      ).map((g) => g.slug),
    ).toEqual(['laptop', 'ac', 'tv']);
    expect(popularBrands([c('a', 1), c('b', 5), c('z', 0)]).map((b) => b.slug)).toEqual(['b', 'a']);
  });
});

describe('offer summary line (Ruling 386)', () => {
  const b = (kind: BenefitCard['kind'], lead: string | null, text = ''): BenefitCard => ({
    key: `${kind}${lead}${text}`,
    offerId: 'o',
    kind,
    lead,
    text,
    bank: null,
    amount: null,
  });
  test('says how the customer pays, at most 3 then "+N more"', () => {
    expect(offerSummary([b('cashback', 'Up to ₹4,000 cashback'), b('emi', 'No-cost EMI')])).toBe(
      'Up to ₹4,000 card cashback · No-cost EMI',
    );
    expect(
      offerSummary([
        b('cashback', '₹1,500 cashback'),
        b('upi', 'Up to ₹500 cashback'),
        b('emi', 'No-cost EMI'),
        b('other', null, 'Free extended warranty of one year on every model · till 30-11'),
      ]),
    ).toBe('₹1,500 card cashback · Up to ₹500 UPI cashback · No-cost EMI · +1 more');
    expect(
      offerSummary([
        b('other', null, 'Free extended warranty of one year on every model · till 30-11'),
      ]),
    ).toBe('Free extended warranty of one year on e…');
    expect(offerSummary([])).toBeNull();
  });
});
