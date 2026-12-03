import { describe, expect, it } from 'vitest';
import {
  autoBanners,
  bannerLive,
  bannerProblem,
  bannerTargetText,
  HomeBanner,
  HomeHero,
  gridLabel,
  heroCardKey,
  heroCards,
  MAX_HOME_BANNERS,
  parseBannerTarget,
  shortcutsFor,
  type BannerRow,
  type ProductCard,
} from '../src/index.js';

const CDN = 'https://cdn.gronext.example';
const rules = { cdnOrigin: CDN, pilotReadOnly: false };
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

const row = (x: Partial<BannerRow> = {}): BannerRow => ({
  slot: 1,
  headline: 'Laptops for the new term',
  sub: null,
  imageUrl: null,
  photoItem: 'I0002043',
  target: 'category:IT',
  audience: 'all',
  activeFrom: null,
  activeTo: null,
  ...x,
});

const card = (x: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: U1,
  name: 'HP 15s laptop',
  brand: 'HP',
  model: null,
  photo: { id: U2 },
  isNew: false,
  bundle: null,
  offerCount: 1,
  isBestseller: false,
  isBack: false,
  ...x,
});

describe('banner targets (Ruling 408)', () => {
  it('parses every kind and writes it back the same', () => {
    for (const s of [
      `offer:${U1}`,
      'offers',
      'offers:hp',
      'brand:asus',
      'category:SDA',
      `product:${U1}`,
      `letter:${U1}`,
      'bundles',
      'new',
    ]) {
      const t = parseBannerTarget(s);
      expect(t, s).not.toBeNull();
      expect(bannerTargetText(t!)).toBe(s);
    }
  });

  it('refuses unknown kinds, bad ids, OTHER and extra parts', () => {
    for (const s of [
      '',
      'shop',
      'offer:12',
      'brand:HP Inc',
      'category:OTHER',
      'new:1',
      'offers:a:b',
    ])
      expect(parseBannerTarget(s), s).toBeNull();
  });
});

describe('managed banner rules', () => {
  it('accepts a catalogue photo or a CDN picture, never both or neither', () => {
    expect(bannerProblem(row(), rules)).toBeNull();
    expect(bannerProblem(row({ photoItem: null, imageUrl: `${CDN}/b/1.webp` }), rules)).toBeNull();
    expect(bannerProblem(row({ imageUrl: `${CDN}/b/1.webp` }), rules)).toMatch(/one picture/);
    expect(bannerProblem(row({ photoItem: null }), rules)).toMatch(/one picture/);
  });

  it('checks the picture as a login slide is checked', () => {
    expect(
      bannerProblem(row({ photoItem: null, imageUrl: 'https://evil.example/b.png' }), rules),
    ).not.toBeNull();
    expect(bannerProblem(row({ photoItem: null, imageUrl: `${CDN}/b.svg` }), rules)).not.toBeNull();
  });

  it('refuses long, empty or multi-line words, and ordering words while the pilot is read-only', () => {
    expect(bannerProblem(row({ headline: 'x'.repeat(61) }), rules)).not.toBeNull();
    expect(bannerProblem(row({ headline: ' ' }), rules)).not.toBeNull();
    expect(bannerProblem(row({ sub: 'a\nb' }), rules)).not.toBeNull();
    expect(bannerProblem(row({ sub: 'y'.repeat(91) }), rules)).not.toBeNull();
    expect(
      bannerProblem(row({ headline: 'Order today' }), { ...rules, pilotReadOnly: true }),
    ).not.toBeNull();
    expect(bannerProblem(row({ headline: 'Order today' }), rules)).toBeNull();
  });

  it('refuses a bad slot, target, audience or dates out of order', () => {
    expect(bannerProblem(row({ slot: 0 }), rules)).not.toBeNull();
    expect(bannerProblem(row({ slot: MAX_HOME_BANNERS + 1 }), rules)).not.toBeNull();
    expect(bannerProblem(row({ target: 'shop' }), rules)).not.toBeNull();
    expect(bannerProblem(row({ target: 'product:I0002043' }), rules)).toBeNull();
    expect(bannerProblem(row({ audience: 'OTHER' }), rules)).not.toBeNull();
    expect(
      bannerProblem(row({ activeFrom: '2026-12-02', activeTo: '2026-12-01' }), rules),
    ).not.toBeNull();
  });

  it('is live inside its dates, for everyone or for firms that buy its category', () => {
    const it = new Set(['IT']);
    expect(bannerLive(row(), '2026-11-23', it)).toBe(true);
    expect(bannerLive(row({ activeFrom: '2026-11-24' }), '2026-11-23', it)).toBe(false);
    expect(bannerLive(row({ activeTo: '2026-11-22' }), '2026-11-23', it)).toBe(false);
    expect(bannerLive(row({ activeTo: '2026-11-23' }), '2026-11-23', it)).toBe(true);
    expect(bannerLive(row({ audience: 'IT' }), '2026-11-23', it)).toBe(true);
    expect(bannerLive(row({ audience: 'SDA' }), '2026-11-23', it)).toBe(false);
  });
});

describe('auto banners from live data', () => {
  const base = {
    brands: [
      { slug: 'asus', name: 'ASUS', count: 1, offerId: U1, endsOn: '2026-11-29', photoId: U2 },
      { slug: 'hp', name: 'HP', count: 3, offerId: null, endsOn: '2026-12-14', photoId: U3 },
      { slug: 'midea', name: 'Midea', count: 1, offerId: U3, endsOn: '2026-11-23', photoId: null },
    ],
    newLaunches: { count: 21, photoId: U1 },
    bundles: { count: 1, photoId: U2 },
  };

  it('New launches, Bundles, then one brand-neutral customer-offer banner (review P0 1, 2)', () => {
    const b = autoBanners(base, '2026-11-23');
    expect(b.map((x) => x.id)).toEqual(['new', 'bundles', 'offer-all']);
    expect(b[0]?.sub).toBe('21 added in the last 60 days');
    expect(b[1]?.sub).toBe('1 with add-ons');
    expect(b[2]).toMatchObject({
      headline: 'Offers for your customers',
      eyebrow: 'Customer offers',
      sub: '4 offers live from 2 brands',
      brand: null,
      kit: null,
      line: null,
      art: null,
      target: { type: 'offers' },
    });
    // no brand's name in its words
    expect(JSON.stringify(b[2])).not.toMatch(/asus|hp|midea/i);
    for (const x of b) expect(HomeBanner.safeParse(x).success).toBe(true);
  });

  it("the offer banner's photo takes the brands A to Z, one a day in turn", () => {
    const photos = ['2026-11-23', '2026-11-24', '2026-11-25'].map(
      (d) => autoBanners(base, d).find((x) => x.id === 'offer-all')?.photo?.id,
    );
    // ASUS (U2) and HP (U3) alternate; Midea has no photo and is skipped
    expect(new Set(photos)).toEqual(new Set([U2, U3]));
    expect(photos[0]).not.toBe(photos[1]);
    expect(photos[0]).toBe(photos[2]);
  });

  it('at most one offer banner, however many brands', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      slug: `b${i}`,
      name: `Brand ${i}`,
      count: 1,
      offerId: U1,
      endsOn: '2026-11-23',
      photoId: U2,
    }));
    const b = autoBanners({ ...base, brands: many }, '2026-11-23');
    expect(b.filter((x) => x.id.startsWith('offer'))).toHaveLength(1);
    expect(b.length).toBeLessThanOrEqual(MAX_HOME_BANNERS);
  });

  it('is empty with no live data', () => {
    expect(
      autoBanners(
        {
          brands: [],
          newLaunches: { count: 0, photoId: null },
          bundles: { count: 0, photoId: null },
        },
        '2026-11-23',
      ),
    ).toEqual([]);
  });

  it('never carries a price, a "Buy for" or a delivery promise (Rulings 92, 347)', () => {
    const text = JSON.stringify(autoBanners(base, '2026-11-23'));
    expect(text).not.toMatch(/price|buy for|₹|amount|eta|expected|arriv|deliver/i);
    const keys = Object.keys(HomeBanner.shape);
    expect(keys.some((k) => /price|amount|stock/i.test(k))).toBe(false);
    expect(Object.keys(HomeHero.shape.data.shape)).toEqual(['banners', 'offerPick']);
  });
});

describe('hero cards (each only with data)', () => {
  const empty = {
    invoices: null,
    boughtBefore: null,
    outstanding: null,
    ordersWaiting: null,
    wish: null,
  };

  it('shows nothing when nothing has data', () => {
    expect(heroCards(empty)).toEqual([]);
    expect(
      heroCards({
        ...empty,
        invoices: [],
        boughtBefore: [],
        outstanding: { overdue: '0.00', dueIn7: '-50.00' },
        ordersWaiting: 0,
        wish: { count: 0, first: { id: null, name: 'x', photo: null } },
      }),
    ).toEqual([]);
  });

  it('counts the invoices not yet delivered, with the last day goods left (never a day to come)', () => {
    const inv = (
      state: 'invoiced' | 'dispatched' | 'out_for_delivery' | 'delivered',
      on: string | null,
    ) => ({
      code: 'IN',
      cancelled: false,
      delivery: { state, dispatchedOn: on },
    });
    const c = heroCards({
      ...empty,
      invoices: [
        inv('dispatched', '2026-11-20'),
        inv('out_for_delivery', '2026-11-22'),
        inv('invoiced', null),
        inv('delivered', '2026-11-23'),
        {
          code: 'IN',
          cancelled: true,
          delivery: { state: 'dispatched', dispatchedOn: '2026-11-23' },
        },
        { code: 'CN', cancelled: false, delivery: null },
        { code: 'IN', cancelled: false, delivery: null },
      ],
    });
    expect(c).toEqual([
      { key: 'deliveries', title: 'Deliveries', awaiting: 3, out: 1, lastDispatched: '2026-11-22' },
    ]);
  });

  it('Outstanding due is the overdue plus due within 7 days, from the open documents', () => {
    const c = heroCards({ ...empty, outstanding: { overdue: '1200.50', dueIn7: '800.00' } });
    expect(c).toEqual([
      { key: 'due', title: 'Outstanding due', dueThisWeek: '2000.50', overdue: '1200.50' },
    ]);
    const credit = heroCards({ ...empty, outstanding: { overdue: '-100.00', dueIn7: '300.00' } });
    expect(credit[0]).toMatchObject({ dueThisWeek: '300.00', overdue: '0.00' });
  });

  it('orders the cards: buy again, due, orders, deliveries, wish list; no offers card (P0 4, 6)', () => {
    const c = heroCards({
      invoices: [
        { code: 'IN', cancelled: false, delivery: { state: 'dispatched', dispatchedOn: null } },
      ],
      boughtBefore: [card({ id: U3, photo: null }), card({ id: U2 })],
      outstanding: { overdue: '0.00', dueIn7: '10.00' },
      ordersWaiting: 2,
      wish: { count: 4, first: { id: U1, name: 'Fan', photo: { id: U2 } } },
    });
    expect(c.map((x) => x.key)).toEqual(['buyAgain', 'due', 'orders', 'deliveries', 'wish']);
    // Buy it again prefers a product with a photo.
    expect(c[0]).toMatchObject({ product: { id: U2 }, grid: null });
    expect(c[2]).toMatchObject({ key: 'orders', photos: [] });
  });

  it("Ruling 433 (point 76): Buy again as four real photos; Your orders with its items' photos", () => {
    const ids = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const c = heroCards({
      invoices: null,
      boughtBefore: [
        card({ id: U3, photo: null }),
        ...ids.map((id) => card({ id, photo: { id } })),
      ],
      outstanding: null,
      ordersWaiting: 1,
      ordersPhotos: ids.map((id) => ({ id })),
      wish: null,
    });
    const again = c[0] as Extract<(typeof c)[number], { key: 'buyAgain' }>;
    expect(again.grid?.map((p) => p.id)).toEqual(ids.slice(0, 4));
    expect(c[1]).toMatchObject({ key: 'orders', photos: ids.slice(0, 3).map((id) => ({ id })) });
    // Ruling 433 (point 79): a weak photo is never in the grid
    const weak = heroCards({
      invoices: null,
      boughtBefore: ids.map((id, i) => card({ id, photo: i === 0 ? { id, weak: true } : { id } })),
      outstanding: null,
      ordersWaiting: null,
      wish: null,
    });
    expect((weak[0] as typeof again).grid?.map((p) => p.id)).toEqual(ids.slice(1, 5));
  });
});

describe('heroCards with showEmpty (owner 03-12: all five cards)', () => {
  it('shows the five cards in order, each in its empty state, when every read is loaded and empty', () => {
    const c = heroCards({
      invoices: [],
      boughtBefore: [],
      outstanding: { overdue: '0.00', dueIn7: '0.00' },
      ordersWaiting: 0,
      wish: { count: 0, first: { id: null, name: '', photo: null } },
      showEmpty: true,
    });
    expect(c.map((x) => (x.key === 'empty' ? x.of : x.key))).toEqual([
      'buyAgain',
      'due',
      'orders',
      'deliveries',
      'wish',
    ]);
    // never an order call-to-action in an empty card
    for (const x of c) expect(JSON.stringify(x)).not.toMatch(/place|order now|add to cart/i);
  });

  it('a part that is not loaded or not allowed (null) still shows no card', () => {
    expect(
      heroCards({
        invoices: null,
        boughtBefore: null,
        outstanding: null,
        ordersWaiting: null,
        wish: null,
        showEmpty: true,
      }),
    ).toEqual([]);
  });

  it('a real card replaces its empty one', () => {
    const c = heroCards({
      invoices: [],
      boughtBefore: [card({ id: U2 })],
      outstanding: { overdue: '5.00', dueIn7: '0.00' },
      ordersWaiting: 2,
      wish: { count: 1, first: { id: U1, name: 'Fan', photo: null } },
      showEmpty: true,
    });
    expect(c.map((x) => x.key)).toEqual(['buyAgain', 'due', 'orders', 'empty', 'wish']);
  });
});

describe('gridLabel (Ruling 433, point 76)', () => {
  it('brand and model in a narrow cell, else the name', () => {
    expect(gridLabel({ name: 'Laptop Nimbus 15', brand: 'Nimbus', model: ' N15-A ' })).toBe(
      'Nimbus N15-A',
    );
    expect(gridLabel({ name: 'Laptop Nimbus 15', brand: 'Nimbus', model: null })).toBe(
      'Laptop Nimbus 15',
    );
  });
});

describe('shortcuts', () => {
  it('lists what the person may open, in order', () => {
    const all = shortcutsFor({
      catalogue: true,
      orders: true,
      outstanding: true,
      letters: true,
      bundles: true,
    });
    expect(all.map((s) => s.label)).toEqual([
      'Buy again',
      'Orders',
      'Outstanding',
      'Letters',
      'Bundles',
      'New launches',
      'Wish List',
      'Brands',
      'Customer offers',
    ]);
    const viewer = shortcutsFor({
      catalogue: true,
      orders: false,
      outstanding: false,
      letters: false,
    });
    expect(viewer.map((s) => s.key)).not.toContain('outstanding');
    expect(viewer.map((s) => s.key)).not.toContain('orders');
  });

  it('has no Bundles while the server shows none (Ruling 445: off by default)', () => {
    const may = { catalogue: true, orders: true, outstanding: true, letters: true };
    for (const off of [shortcutsFor(may), shortcutsFor({ ...may, bundles: false })])
      expect(off.map((s) => s.label)).toEqual([
        'Buy again',
        'Orders',
        'Outstanding',
        'Letters',
        'New launches',
        'Wish List',
        'Brands',
        'Customer offers',
      ]);
  });
});

describe('heroCardKey', () => {
  it('gives every card of a row a different key, also when all four are empty', () => {
    const cards = heroCards({
      invoices: [],
      showEmpty: true,
      boughtBefore: [],
      outstanding: { overdue: '0.00', dueIn7: '0.00' },
      ordersWaiting: 0,
      ordersPhotos: [],
      wish: { count: 0, first: { id: null, name: '', photo: null } },
    } as never);
    expect(cards.length).toBeGreaterThanOrEqual(4);
    const keys = cards.map(heroCardKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
