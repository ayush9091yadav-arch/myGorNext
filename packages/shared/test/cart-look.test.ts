import { describe, expect, it } from 'vitest';
import {
  addedRecs,
  addedRecGroups,
  accessoryGroups,
  addedRecsTitle,
  alsoBought,
  cardFigure,
  cartExclude,
  cartProductIds,
  groupSingular,
  itemsText,
  subtotalLabel,
  type CartLine,
  type ProductCard,
} from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: id(n),
  name: `P${n}`,
  brand: 'HP',
  model: null,
  photo: { id: id(900 + n) } as ProductCard['photo'],
  isNew: false,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
  ...over,
});
const line = (n: number, over: Partial<CartLine> = {}): CartLine => ({
  id: id(500 + n),
  product: { id: id(n), name: `P${n}`, brand: 'HP', model: null, category: 'IT', photo: null },
  units: 1,
  unitPriceInclGst: '100.00',
  lineTotalInclGst: '100.00',
  priceWas: null,
  problem: null,
  ...over,
});

describe('cart look (owner 27-11 Amazon cart)', () => {
  it('counts items as Amazon does', () => {
    expect(itemsText(1)).toBe('1 item');
    expect(itemsText(4)).toBe('4 items');
    expect(subtotalLabel(2)).toBe('Subtotal (2 items):');
  });

  it('seeds and excludes from the cart, never a product no longer offered', () => {
    const cart = {
      lines: [line(1), line(2, { problem: 'not_listed' }), line(3), line(1)],
      saved: [line(4)],
    };
    expect(cartProductIds(cart)).toEqual([id(1), id(3)]);
    expect(cartProductIds(null)).toEqual([]);
    expect(cartExclude(cart)).toEqual([id(1), id(2), id(3), id(1), id(4)]);
  });

  it('also bought: merged in turn, none in the cart, at most 4', () => {
    const out = alsoBought([[card(1), card(5), card(6)], undefined, [card(7), card(5)]], [id(1)]);
    expect(out.map((p) => p.name)).toEqual(['P5', 'P7', 'P6']);
    expect(alsoBought([[card(2), card(3), card(4), card(5), card(6)]], []).length).toBe(4);
  });

  it('a group name made singular for the sheet title', () => {
    expect(groupSingular('Laptops')).toBe('laptop');
    expect(groupSingular('Batteries')).toBe('battery');
    expect(groupSingular('Watches')).toBe('watch');
    expect(groupSingular('Air Conditioners')).toBe('air conditioner');
    expect(groupSingular('Glass')).toBe('glass');
    expect(groupSingular('Printer Toner')).toBe('printer toner');
    expect(groupSingular('  ')).toBeNull();
    expect(addedRecsTitle('Laptops')).toBe('Recommended products with this laptop');
    expect(addedRecsTitle(null)).toBe('Recommended products');
  });

  it('sheet suggestions: bought together first, then similar; never the product or the cart', () => {
    const out = addedRecs(id(1), [card(1), card(2), card(3)], [card(3), card(4), card(5)], [id(5)]);
    expect(out.map((p) => p.name)).toEqual(['P2', 'P3', 'P4']);
    expect(addedRecs(id(1), undefined, undefined)).toEqual([]);
    expect(addedRecs(id(1), [], [card(2), card(3)], [], 1).map((p) => p.name)).toEqual(['P2']);
  });

  it('a card figure only when a price is shown', () => {
    expect(cardFigure(card(1, { price: { amountInclGst: '10.00', from: null } }))).toBe('10.00');
    expect(cardFigure(card(1))).toBeNull();
    expect(
      cardFigure(
        card(1, {
          price: { amountInclGst: '10.00', from: null },
          priceWithheld: 'stale' as ProductCard['priceWithheld'],
        }),
      ),
    ).toBeNull();
  });
});

describe('added sheet groups (owner 27-11: "Mouse (1)" …)', () => {
  const facets = [
    { slug: 'laptop', name: 'Laptop', count: 46 },
    { slug: 'bag', name: 'Laptop Bag', count: 9 },
    { slug: 'mouse', name: 'Mouse', count: 3 },
    { slug: 'ext-warranty', name: 'Laptop Extended Warranty', count: 4 },
    { slug: 'keyboard', name: 'Keyboard', count: 0 },
    { slug: 'stabilizer', name: 'Stabilizer', count: 5 },
    { slug: 'led-tv-smart-18', name: 'LED TV Smart (18%)', count: 12 },
  ];
  it('picks the accessory groups the catalogue holds, in the rule order, never plans', () => {
    const g = accessoryGroups({ slug: 'laptop', name: 'Laptop' }, facets);
    expect(g.map((x) => x.slug)).toEqual(['mouse', 'bag']);
    expect(accessoryGroups({ slug: 'a-c', name: 'AC' }, facets).map((x) => x.slug)).toEqual([
      'stabilizer',
    ]);
    expect(accessoryGroups({ slug: 'cooler', name: 'Cooler' }, facets)).toEqual([]);
    expect(accessoryGroups(null, facets)).toEqual([]);
  });
  it('groups: 2 rows each, the product and cart left out, empty groups dropped', () => {
    const out = addedRecGroups({
      productId: id(1),
      group: { slug: 'laptop', name: 'Laptop' },
      accessories: [
        { group: facets[2]!, items: [card(1), card(2), card(3), card(4)] },
        { group: facets[1]!, items: [card(2), card(9)] },
        { group: facets[5]!, items: [] },
      ],
      inCart: [id(3)],
    });
    expect(out.map((g) => [g.title, g.count, g.items.map((p) => p.name)])).toEqual([
      ['Mouse', 3, ['P2', 'P4']],
      ['Laptop Bag', 9, ['P9']],
    ]);
  });
  it('no accessory group: often bought together, then similar under the own group', () => {
    const out = addedRecGroups({
      productId: id(1),
      group: { slug: 'led-tv-smart-18', name: 'LED TV Smart (18%)' },
      accessories: [],
      boughtTogether: [card(5)],
      similar: [card(5), card(6), card(7), card(8)],
    });
    expect(out.map((g) => [g.key, g.title, g.count, g.items.map((p) => p.name), g.group])).toEqual([
      ['together', 'Often bought together', 1, ['P5'], null],
      ['similar', 'LED TV Smart', 3, ['P6', 'P7'], 'led-tv-smart-18'],
    ]);
    expect(addedRecGroups({ productId: id(1), group: null, accessories: [] })).toEqual([]);
  });
});
