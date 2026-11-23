import { describe, expect, it } from 'vitest';
import {
  BrandStore,
  BrandStoreResponse,
  ClientUsageEvent,
  UsageQueue,
  brandFromHash,
  brandHash,
  brandSectionQuery,
  brandStorePath,
  brandStoreSections,
  brandTagline,
  clientSubjectOk,
  productsPath,
  usagePropsOk,
  visitStoreLabel,
  type ClientUsageEvent as Ev,
} from '../src/index.js';

const card = (id: string) => ({
  id,
  name: 'HP 15s',
  brand: 'HP',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
});

const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'hp', name: 'HP', code: 'B0028' },
  categories: ['IT'],
  total: 34,
  groups: [
    { slug: 'laptops', name: 'Laptops', count: 20, photo: null },
    { slug: 'monitors', name: 'Monitors', count: 14, photo: null },
  ],
  banner: { photo: null },
  offers: [],
  bestsellers: [],
  newLaunches: [],
  bundles: [],
  ...over,
});

describe('brand store contract (Ruling 418)', () => {
  it('parses a store and keeps prices optional on cards', () => {
    const r = BrandStoreResponse.parse({
      data: store({ bestsellers: [card('00000000-0000-4000-8000-000000000001')] }),
      asOf: '2026-11-24T00:00:00.000Z',
    });
    expect(r.data.bestsellers[0]).not.toHaveProperty('price');
  });

  it('has no stock, quantity or rank key anywhere', () => {
    const keys = JSON.stringify(Object.keys(BrandStore.shape)).toLowerCase();
    for (const w of ['stock', 'qty', 'quantity', 'rank', 'units', 'warehouse'])
      expect(keys).not.toContain(w);
  });

  it('paths and addresses', () => {
    expect(brandStorePath('hp')).toBe('/catalogue/brands/hp');
    expect(brandHash('dell-commercial')).toBe('#brand/dell-commercial');
    expect(brandFromHash('#brand/hp')).toBe('hp');
    expect(brandFromHash('brand/bpl-sda')).toBe('bpl-sda');
    expect(brandFromHash('#brand/HP')).toBeNull();
    expect(brandFromHash('#brand/')).toBeNull();
    expect(brandFromHash('#brand/hp/x')).toBeNull();
    expect(brandFromHash('#brand/../x')).toBeNull();
    expect(visitStoreLabel('HP')).toBe('Visit the HP store');
  });

  it('the tagline names the categories, never OTHER', () => {
    expect(brandTagline(['IT', 'CE', 'SDA'])).toBe(
      'Authorised GroNext partner brand · IT / CE / SDA',
    );
    expect(brandTagline(['OTHER'])).toBe('Authorised GroNext partner brand');
  });

  it('every empty section hides; chips need two groups; letters only when known', () => {
    expect(brandStoreSections(store())).toEqual(['groups', 'all']);
    expect(brandStoreSections(store({ groups: [store().groups[0]!] }))).toEqual(['all']);
    expect(brandStoreSections(store({ total: 0, groups: [] }))).toEqual([]);
    const full = store({
      offers: [
        {
          id: '00000000-0000-4000-8000-000000000009',
          brand: { slug: 'hp', name: 'HP' },
          category: 'IT',
          title: 'Diwali',
          type: 'card_cashback',
          audience: 'customers',
          headline: 'Up to ₹5,000 cashback',
          validFrom: '2026-11-01',
          validTo: '2026-11-30',
        },
      ],
      bestsellers: [card('00000000-0000-4000-8000-000000000001')],
      newLaunches: [card('00000000-0000-4000-8000-000000000002')],
      bundles: [card('00000000-0000-4000-8000-000000000003')],
    });
    expect(brandStoreSections(full, 2)).toEqual([
      'groups',
      'offers',
      'bestsellers',
      'new',
      'bundles',
      'all',
      'letters',
    ]);
    expect(brandStoreSections(full, 0)).not.toContain('letters');
    expect(brandStoreSections(full, null)).not.toContain('letters');
  });

  it('"See all" opens the brand list with the section filter', () => {
    expect(productsPath(brandSectionQuery('hp', 'bestsellers')!)).toContain('best=1');
    expect(brandSectionQuery('hp', 'new')).toEqual({ brand: 'hp', new: '1' });
    expect(brandSectionQuery('hp', 'bundles')).toEqual({ brand: 'hp', has: 'bundle' });
    expect(brandSectionQuery('hp', 'groups', 'laptops')).toEqual({
      brand: 'hp',
      group: 'laptops',
    });
    expect(brandSectionQuery('hp', 'offers')).toBeNull();
  });
});

describe('brand store usage section (Ruling 418)', () => {
  it('a section rides on brand_view only', () => {
    const ok = ClientUsageEvent.parse({ kind: 'brand_view', subjectId: 'hp', section: 'offers' });
    expect(clientSubjectOk(ok)).toBe(true);
    const bad: Ev = { kind: 'product_view', subjectId: 'hp', section: 'offers' };
    expect(clientSubjectOk(bad)).toBe(false);
    expect(
      ClientUsageEvent.safeParse({ kind: 'brand_view', subjectId: 'hp', section: 'x' }).success,
    ).toBe(false);
  });

  it('props: none or the section, nothing else', () => {
    expect(usagePropsOk('brand_view', {})).toBe(true);
    expect(usagePropsOk('brand_view', { section: 'bestsellers' })).toBe(true);
    expect(usagePropsOk('brand_view', { section: 'bestsellers', price: 1 })).toBe(false);
    expect(usagePropsOk('brand_view', { section: 'nope' })).toBe(false);
  });

  it('the queue sends the section and keeps two sections apart', async () => {
    const sent: Ev[][] = [];
    const q = new UsageQueue({
      send: (e) => {
        sent.push(e);
        return Promise.resolve('sent');
      },
      now: () => 1000,
    });
    q.record('brand_view', 'hp');
    q.record('brand_view', 'hp', 'offers');
    q.record('brand_view', 'hp', 'offers'); // a re-render: same view
    q.record('brand_view', 'hp', 'new');
    q.record('product_view', '00000000-0000-4000-8000-000000000001', 'offers'); // dropped
    await q.flush();
    expect(sent[0]!.map((e) => e.section ?? null)).toEqual([null, 'offers', 'new']);
  });
});
