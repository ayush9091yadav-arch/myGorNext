import { describe, expect, it } from 'vitest';
import {
  HERO_STAGES,
  HomeBanner,
  HomeHero,
  MAX_HERO_SLIDES,
  clientSubjectOk,
  heroArtSrc,
  heroArtWidth,
  heroLayout,
  heroOrder,
  heroSlides,
  mergeSlides,
  stageForType,
  typePlural,
  type HeroArtRow,
  type HeroFacts,
} from '../src/index.js';

// Ruling 433 (review points 69 to 75, Fable's CHOICE.md option A).

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;

function row(code: string, brand: string, o: Partial<HeroArtRow> = {}): HeroArtRow {
  return {
    id: uuid(),
    code,
    name: `${brand} ${code}`,
    kind: 'render',
    brand: { slug: brand.toLowerCase(), name: brand },
    group: { slug: 'laptop', name: 'Laptop' },
    category: 'IT',
    createdOn: '2026-09-01',
    isNew: false,
    photoId: uuid(),
    image: `/catalogue/hero-art/${code}?v=abc`,
    width: 1600,
    height: 1100,
    boughtOn: null,
    bundleFrom: null,
    offer: false,
    ...o,
  };
}

const facts = (o: Partial<HeroFacts> = {}): HeroFacts => ({
  newCount: 0,
  bundleCount: 0,
  offers: null,
  lastBought: null,
  firmCategories: [],
  groups: {},
  ...o,
});

const TODAY = '2026-11-24';
const codes = (s: { products: { code: string }[] }) => s.products.map((p) => p.code);

describe('heroSlides: the automatic slides and their products', () => {
  it('New launches: one of each brand, newest first; a tie goes to the render; counts are the facts', () => {
    const art = [
      row('V1', 'Voltas', {
        isNew: true,
        createdOn: '2026-10-27',
        kind: 'catalogue',
        width: 800,
        height: 1200,
      }),
      row('A1', 'ASUS', { isNew: true, createdOn: '2026-10-25' }),
      row('A2', 'ASUS', { isNew: true, createdOn: '2026-10-20' }),
      row('H2', 'HP', { isNew: true, createdOn: '2026-10-23', kind: 'catalogue' }),
      row('H1', 'HP', { isNew: true, createdOn: '2026-10-23' }),
      row('M1', 'Midea', { isNew: true, createdOn: '2026-10-22', width: 600, height: 1200 }),
      row('D1', 'Dell', { isNew: true, createdOn: '2026-10-01' }),
    ];
    const [s] = heroSlides(art, facts({ newCount: 21 }), TODAY);
    expect(s).toMatchObject({
      id: 'new',
      stage: 'new',
      eyebrow: 'Just added',
      headline: 'New launches',
      sub: '21 added in the last 60 days',
      cta: 'See all 21',
      target: { type: 'new' },
    });
    // rule order V1, A1, H1, M1; then wide first, tall after
    expect(codes(s!)).toEqual(['A1', 'H1', 'V1', 'M1']);
  });

  it('a slide with fewer than two products is not made; a product is used once', () => {
    const art = [
      row('A1', 'ASUS', { isNew: true, boughtOn: '2026-11-18' }),
      row('H1', 'HP', { isNew: true, boughtOn: '2026-11-10' }),
    ];
    const s = heroSlides(art, facts({ newCount: 2, lastBought: '2026-11-18' }), TODAY);
    expect(s.map((x) => x.id)).toEqual(['new']);
    expect(heroSlides([art[0]!], facts({ newCount: 1 }), TODAY)).toEqual([]);
  });

  it("Buy again: the firm's own, newest bought first, two of a brand at most, with the last day", () => {
    const art = [
      row('A1', 'ASUS', { boughtOn: '2026-11-18' }),
      row('A2', 'ASUS', { boughtOn: '2026-10-14' }),
      row('A3', 'ASUS', { boughtOn: '2026-10-13' }),
      row('H1', 'HP', { boughtOn: '2026-10-05' }),
      row('M1', 'MSI', { boughtOn: '2026-09-22' }),
    ];
    const [s] = heroSlides(art, facts({ lastBought: '2026-11-18' }), TODAY);
    expect(s).toMatchObject({
      id: 'again',
      stage: 'again',
      headline: 'Buy again',
      sub: 'Last bought 18-11-2026',
      open: { type: 'bought' },
      target: { type: 'product', id: art[0]!.id },
    });
    expect(codes(s!)).toEqual(['A1', 'A2', 'H1', 'M1']);
  });

  it('Category of the day: types with two brands, A to Z, one a day; brands A to Z turned daily', () => {
    const fridge = { group: { slug: 'refrigerator', name: 'Refrigerator' }, category: 'CE' };
    const art = [
      row('A1', 'ASUS'),
      row('D1', 'Dell'),
      row('H1', 'HP'),
      row('B1', 'Bosch', { ...fridge, width: 800, height: 1600 }),
      row('T1', 'Toshiba', { ...fridge, width: 700, height: 1600, createdOn: '2026-10-01' }),
      row('T2', 'Toshiba', { ...fridge, width: 700, height: 1600, createdOn: '2026-08-01' }),
    ];
    const f = facts({
      groups: { laptop: { models: 46, brands: 4 }, refrigerator: { models: 28, brands: 3 } },
    });
    // day 20782 (25-11-2026): 20782 % 2 = 0, Laptop (A to Z before Refrigerator)
    const [a] = heroSlides(art, f, '2026-11-25');
    expect(a).toMatchObject({
      id: 'type-laptop',
      stage: 'it',
      eyebrow: 'For your counter',
      headline: 'Laptops for your counter',
      sub: '46 models · 4 brands',
      cta: 'Shop laptops',
      target: { type: 'category', code: 'IT' },
      open: { type: 'group', slug: 'laptop' },
    });
    // 3 brands; the start moves one a day: 20782 % 3 = 1 -> Dell, HP, ASUS
    expect(codes(a!)).toEqual(['D1', 'H1', 'A1']);
    // the day before: refrigerators; two brands give two, so a second round adds Toshiba's next
    const [b] = heroSlides(art, f, TODAY);
    expect(b).toMatchObject({
      id: 'type-refrigerator',
      stage: 'home',
      sub: '28 models · 3 brands',
    });
    expect(codes(b!).sort()).toEqual(['B1', 'T1', 'T2']);
    // a firm that buys only CE sees only CE types
    const [c] = heroSlides(art, { ...f, firmCategories: ['CE'] }, '2026-11-25');
    expect(c?.id).toBe('type-refrigerator');
  });

  it('Customer offers: last, one covered product per brand, never a price; Bundles before it', () => {
    const art = [
      row('A1', 'ASUS', { offer: true, group: { slug: 'g1', name: 'G1' } }),
      row('H1', 'HP', { offer: true, group: { slug: 'g2', name: 'G2' } }),
      row('H2', 'HP', { offer: true, group: { slug: 'g3', name: 'G3' } }),
      row('L1', 'Lenovo', { bundleFrom: '2026-11-01', group: { slug: 'tablet', name: 'Tablet' } }),
      row('D1', 'Dell', { bundleFrom: '2026-11-05', group: { slug: 'tablet2', name: 'Tablet2' } }),
    ];
    const s = heroSlides(art, facts({ bundleCount: 7, offers: { count: 2, brands: 2 } }), TODAY);
    expect(s.map((x) => x.id)).toEqual(['bundles', 'offer-all']);
    const offers = s.at(-1)!;
    expect(offers).toMatchObject({
      id: 'offer-all',
      stage: 'offers',
      headline: 'Offers for your customers',
      sub: '2 offers live from 2 brands',
      cta: 'See offers',
    });
    expect(JSON.stringify(offers)).not.toMatch(/₹|price|Buy for/i);
    expect(new Set(offers.products.map((p) => p.brand.slug)).size).toBe(offers.products.length);
  });

  it('no counts invented: a slide whose live count is 0 is not made', () => {
    const art = [row('A1', 'ASUS', { isNew: true }), row('H1', 'HP', { isNew: true })];
    expect(heroSlides(art, facts({ newCount: 0 }), TODAY).some((s) => s.id === 'new')).toBe(false);
  });
});

describe('mergeSlides (amends Ruling 407)', () => {
  const b = (id: string) => ({ id });
  it('a managed banner takes its slot, the automatic ones follow, offers last, six at most', () => {
    expect(
      mergeSlides([{ slot: 1, banner: b('m1') }], [b('new'), b('again'), b('offer-all')]).map(
        (x) => x.id,
      ),
    ).toEqual(['m1', 'new', 'again', 'offer-all']);
    expect(mergeSlides([], [b('new'), b('offer-all')]).map((x) => x.id)).toEqual([
      'new',
      'offer-all',
    ]);
    expect(
      mergeSlides([{ slot: 3, banner: b('m3') }], [b('new'), b('again'), b('type-tv')]).map(
        (x) => x.id,
      ),
    ).toEqual(['new', 'again', 'm3', 'type-tv']);
    const many = mergeSlides(
      [1, 2, 3, 4].map((slot) => ({ slot, banner: b(`m${slot}`) })),
      [b('new'), b('again'), b('bundles'), b('offer-all')],
    );
    expect(many).toHaveLength(MAX_HERO_SLIDES);
    expect(many.map((x) => x.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'new', 'again']);
  });
});

describe('heroLayout: the row measured from real widths', () => {
  it('phone, two wide: 2nd then 1st, the 1st on top, the group 8 px from the right', () => {
    const l = heroLayout(
      [
        { width: 1600, height: 1213 },
        { width: 1600, height: 1256 },
      ],
      'phone',
    );
    const [first, second] = l;
    expect(first!.floor).toBe(216);
    expect(second!.floor).toBe(206);
    expect(first!.left + first!.width).toBe(382);
    expect(second!.left).toBeLessThan(first!.left);
    expect(first!.z).toBeGreaterThan(second!.z);
    // fitted whole in the largest box
    expect(first!.width).toBeLessThanOrEqual(148);
    expect(first!.height).toBeLessThanOrEqual(150);
  });

  it('phone, three wide: the 3rd stands behind the 1st, raised by 44% of its height', () => {
    const w = { width: 1600, height: 1000 };
    const [f, , third] = heroLayout([w, w, w], 'phone');
    expect(third!.floor).toBe(Math.round(216 - 0.44 * f!.height));
    expect(third!.left + third!.width / 2).toBeCloseTo(f!.left + f!.width / 2, 0);
    expect(third!.z).toBeLessThan(f!.z);
  });

  it('Fable check 2: phone, a tall 3rd that would hide behind the 1st leaves a two-product row', () => {
    const w = { width: 1600, height: 1000 };
    const tall = { width: 700, height: 1600 };
    const l = heroLayout([w, w, tall], 'phone');
    expect(l.map((x) => x.index)).toEqual([0, 1]);
    expect(l[0]!.left + l[0]!.width).toBe(382);
    expect(l[0]!.z).toBeGreaterThan(l[1]!.z);
  });

  it('phone, three tall: a row, 6 px clear between them', () => {
    const t = { width: 700, height: 1600 };
    const [f, s, th] = heroLayout([t, t, t], 'phone');
    expect(s!.left + s!.width + 6).toBe(f!.left);
    expect(th!.left).toBe(f!.left + f!.width + 6);
    expect(th!.floor).toBe(198);
  });

  it('computer: four at most, the group ends at the column edge; a phone draws three', () => {
    const w = { width: 1600, height: 1100 };
    const l = heroLayout([w, w, w, w, w], 'wide');
    expect(l).toHaveLength(4);
    expect(l.map((x) => x.floor)).toEqual([304, 290, 280, 268]);
    expect(Math.max(...l.map((x) => x.left + x.width))).toBeLessThanOrEqual(1240);
    expect(heroLayout([w, w, w, w], 'phone')).toHaveLength(3);
  });

  it('heroOrder puts wide before tall, keeping the rule order', () => {
    const ps = [
      { c: 'a', width: 600, height: 1200 },
      { c: 'b', width: 1600, height: 1000 },
      { c: 'c', width: 500, height: 1100 },
      { c: 'd', width: 1600, height: 1100 },
    ];
    expect(heroOrder(ps).map((p) => p.c)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('the words, stages and pictures', () => {
  it('names a type in the plural', () => {
    expect(typePlural('Laptop')).toBe('laptops');
    expect(typePlural('Washing Machine')).toBe('washing machines');
    expect(typePlural('LED TV')).toBe('LED TVs');
    expect(typePlural('Air Fryer')).toBe('air fryers');
    expect(typePlural('Water Heater')).toBe('water heaters');
  });

  it("a type takes its stage colour; the amber stage is the scheme's only", () => {
    expect(stageForType('Laptop', 'IT')).toBe('it');
    expect(stageForType('LED TV', 'CE')).toBe('tv');
    expect(stageForType('Refrigerator', 'CE')).toBe('home');
    expect(stageForType('Washing Machine', 'CE')).toBe('home');
    expect(stageForType('Water Heater', 'SDA')).toBe('sda');
    expect(stageForType('Something', 'CE')).toBe('home');
    expect(HERO_STAGES.scheme.to).toBe('#FFF4CC');
    const others = Object.entries(HERO_STAGES).filter(([k]) => k !== 'scheme');
    expect(others.some(([, v]) => v.to === '#FFF4CC')).toBe(false);
  });

  it('picks the smallest kept width that covers the drawn size', () => {
    expect(heroArtWidth(300)).toBe(320);
    expect(heroArtWidth(450)).toBe(640);
    expect(heroArtWidth(2000)).toBe(1040);
    expect(heroArtSrc('/catalogue/hero-art/I1?v=ab', 600)).toBe(
      '/catalogue/hero-art/I1?v=ab&w=640',
    );
  });
});

describe('the answer stays readable by an older app', () => {
  const product = {
    id: uuid(),
    code: 'I1',
    brand: 'HP',
    name: 'HP 15',
    image: '/catalogue/hero-art/I1?v=ab',
    width: 1600,
    height: 1200,
  };
  it('a banner with products parses, and an older schema drops the new fields', () => {
    const b = {
      id: 'new',
      source: 'auto',
      headline: 'New launches',
      sub: '3 added in the last 60 days',
      brand: null,
      photo: { id: uuid() },
      image: null,
      target: { type: 'new' },
      products: [product, { ...product, code: 'I2' }],
      stage: 'new',
      cta: 'See all 3',
    };
    expect(HomeBanner.parse(b).products).toHaveLength(2);
    expect(
      HomeHero.parse({ data: { banners: [b], offerPick: null }, asOf: new Date().toISOString() })
        .data.banners,
    ).toHaveLength(1);
  });

  it('the new slide ids are usage subjects', () => {
    for (const id of ['again', 'type-washing-machine'])
      expect(clientSubjectOk({ kind: 'banner_view', subjectId: id })).toBe(true);
  });
});
