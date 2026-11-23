import { describe, expect, it } from 'vitest';
import {
  AffinityFeed,
  BOUGHT_TOGETHER_MAX,
  BOUGHT_TOGETHER_MIN,
  type FbtCatalogueItem,
  boughtTogetherSelection,
  pickBoughtTogether,
} from '../src/index.js';

// Every code is synthetic.
const feed = () => ({
  v: 1,
  kind: 'affinity',
  generatedAt: '2026-11-23T21:00:00Z',
  computedAt: '2026-11-23T20:30:00Z',
  items: [{ code: 'LP-1', with: [{ code: 'BAG-1', confidence: 0.553, lift: 6.31 }] }],
  groups: [{ code: 'G-LP', with: [{ code: 'G-BAG', confidence: 0.8312, lift: 2.93 }] }],
  groupTop: [{ code: 'G-BAG', items: ['BAG-1', 'BAG-2'] }],
});

describe('AffinityFeed (contract A)', () => {
  it('reads the contract example', () => {
    expect(AffinityFeed.parse(feed()).items[0]?.with[0]?.code).toBe('BAG-1');
  });
  it('reads a feed whose job never ran (computedAt null, all empty)', () => {
    expect(
      AffinityFeed.safeParse({ ...feed(), computedAt: null, items: [], groups: [], groupTop: [] })
        .success,
    ).toBe(true);
  });
  it('is strict everywhere', () => {
    const extra = (f: (d: ReturnType<typeof feed>) => void) => {
      const d = feed();
      f(d);
      return AffinityFeed.safeParse(d).success;
    };
    expect(extra((d) => Object.assign(d, { cards: [] }))).toBe(false);
    expect(extra((d) => Object.assign(d.items[0]!, { baskets: 3 }))).toBe(false);
    expect(extra((d) => Object.assign(d.items[0]!.with[0]!, { customers: 3 }))).toBe(false);
    expect(extra((d) => Object.assign(d, { kind: 'catalogue' }))).toBe(false);
    expect(extra((d) => Object.assign(d, { v: 2 }))).toBe(false);
  });
  it('limits: 1-8 partners per item, 1-5 per group, 1-10 top items, codes 1-64', () => {
    const w = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ code: `X${i}`, confidence: 0.1, lift: 2 }));
    const ok = (f: (d: ReturnType<typeof feed>) => void) => {
      const d = feed();
      f(d);
      return AffinityFeed.safeParse(d).success;
    };
    expect(ok((d) => (d.items[0]!.with = w(8)))).toBe(true);
    expect(ok((d) => (d.items[0]!.with = w(9)))).toBe(false);
    expect(ok((d) => (d.items[0]!.with = []))).toBe(false);
    expect(ok((d) => (d.groups[0]!.with = w(6)))).toBe(false);
    expect(ok((d) => (d.groupTop[0]!.items = Array.from({ length: 11 }, (_, i) => `I${i}`)))).toBe(
      false,
    );
    expect(ok((d) => (d.items[0]!.code = 'x'.repeat(65)))).toBe(false);
    expect(ok((d) => (d.items[0]!.with[0]!.confidence = 1.5))).toBe(false);
    expect(ok((d) => (d.items[0]!.with[0]!.lift = -1))).toBe(false);
  });
});

const cat = (entries: [string, string, boolean?][]): Map<string, FbtCatalogueItem> =>
  new Map(entries.map(([code, group, priced]) => [code, { group, priced: priced ?? true }]));

describe('pickBoughtTogether', () => {
  const base = {
    product: { code: 'LP-1', group: 'G-LP' },
    itemPairs: ['BAG-1', 'BAG-2', 'KB-1', 'EAR-1'],
    groupPairs: [] as string[],
    groupTop: new Map<string, string[]>(),
    addOns: new Set<string>(),
    catalogue: cat([
      ['LP-1', 'G-LP'],
      ['LP-2', 'G-LP'],
      ['BAG-1', 'G-BAG'],
      ['BAG-2', 'G-BAG'],
      ['KB-1', 'G-KB'],
      ['EAR-1', 'G-EAR'],
    ]),
  };

  it('item pairs first, one per item group, at most 3', () => {
    expect(pickBoughtTogether(base)).toEqual(['BAG-1', 'KB-1', 'EAR-1']);
    expect(BOUGHT_TOGETHER_MAX).toBe(3);
    expect(BOUGHT_TOGETHER_MIN).toBe(2);
  });

  it('skips itself, items not in the catalogue, price on request, and the same group', () => {
    expect(
      pickBoughtTogether({
        ...base,
        itemPairs: ['LP-1', 'LP-2', 'GONE', 'BAG-1', 'KB-1'],
        catalogue: cat([
          ['LP-1', 'G-LP'],
          ['LP-2', 'G-LP'],
          ['BAG-1', 'G-BAG', false],
          ['KB-1', 'G-KB'],
          ['EAR-1', 'G-EAR'],
        ]),
        groupPairs: ['G-EAR'],
        groupTop: new Map([['G-EAR', ['EAR-1']]]),
      }),
    ).toEqual(['KB-1', 'EAR-1']);
  });

  it("skips the product's own bundle add-ons", () => {
    expect(pickBoughtTogether({ ...base, addOns: new Set(['BAG-1']) })).toEqual([
      'BAG-2',
      'KB-1',
      'EAR-1',
    ]);
  });

  it('fills from the group fallback: group pairs in order, then that group top items', () => {
    expect(
      pickBoughtTogether({
        ...base,
        itemPairs: ['BAG-1'],
        groupPairs: ['G-BAG', 'G-KB', 'G-EAR'],
        groupTop: new Map([
          ['G-BAG', ['BAG-2', 'BAG-1']],
          ['G-KB', ['KB-GONE', 'KB-1']],
          ['G-EAR', ['EAR-1']],
        ]),
      }),
    ).toEqual(['BAG-1', 'KB-1', 'EAR-1']);
  });

  it('a product with no item pairs at all uses its group', () => {
    expect(
      pickBoughtTogether({
        ...base,
        product: { code: 'LP-2', group: 'G-LP' },
        itemPairs: [],
        groupPairs: ['G-BAG', 'G-LP', 'G-KB'],
        groupTop: new Map([
          ['G-BAG', ['BAG-2']],
          ['G-LP', ['LP-1']],
          ['G-KB', ['KB-1']],
        ]),
      }),
    ).toEqual(['BAG-2', 'KB-1']);
  });

  it('fewer than 2 suggestions: none (the section is hidden)', () => {
    expect(pickBoughtTogether({ ...base, itemPairs: ['BAG-1'] })).toEqual([]);
    expect(pickBoughtTogether({ ...base, itemPairs: [] })).toEqual([]);
  });

  it('one per group, but a second of a group when that is the only way to reach 2', () => {
    expect(pickBoughtTogether({ ...base, itemPairs: ['BAG-1', 'BAG-2'] })).toEqual([
      'BAG-1',
      'BAG-2',
    ]);
  });
});

describe('boughtTogetherSelection (the section footer)', () => {
  const e = (id: string, amount: string | null) => ({ id, amount });
  const all = [e('p', '52000.00'), e('a', '900.00'), e('b', '1100.00')];

  it('everything ticked: "Add all 3 to cart" and the total', () => {
    expect(boughtTogetherSelection(all, new Set(['p', 'a', 'b']))).toEqual({
      ids: ['p', 'a', 'b'],
      label: 'Add all 3 to cart',
      total: '54000.00',
    });
  });
  it('two items, both ticked: "Add both to cart"', () => {
    expect(boughtTogetherSelection(all.slice(0, 2), new Set(['p', 'a'])).label).toBe(
      'Add both to cart',
    );
  });
  it('some ticked: "Add selected to cart"; one: "Add to cart"; none: nothing to add', () => {
    expect(boughtTogetherSelection(all, new Set(['p', 'b']))).toEqual({
      ids: ['p', 'b'],
      label: 'Add selected to cart',
      total: '53100.00',
    });
    expect(boughtTogetherSelection(all, new Set(['a'])).label).toBe('Add to cart');
    expect(boughtTogetherSelection(all, new Set())).toEqual({
      ids: [],
      label: 'Add to cart',
      total: null,
    });
  });
  it('an item without a figure is never added (price on request, no price role)', () => {
    const s = boughtTogetherSelection([e('p', null), ...all.slice(1)], new Set(['p', 'a', 'b']));
    expect(s).toEqual({ ids: ['a', 'b'], label: 'Add both to cart', total: '2000.00' });
  });
});
