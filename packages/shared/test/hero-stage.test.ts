import { describe, expect, it } from 'vitest';
import {
  BRAND_ART,
  HomeBanner,
  autoBanners,
  contrast,
  heroArt,
  heroStage,
  kitAndLine,
} from '../src/index.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const DAY = '2026-11-24';

describe('Ruling 427: the hero banners are campaign stages', () => {
  it("a brand glows in its own colour; a line in the line's; New launches and Bundles their own", () => {
    expect(heroStage({ id: 'offer-hp', kit: 'hp' })).toMatchObject({
      base: '#0B0F14',
      glow: '#0096D6',
    });
    expect(heroStage({ id: 'offer-asus', kit: 'asus', line: 'asus-tuf' }).glow).toBe('#F6A800');
    expect(heroStage({ id: 'new' })).toMatchObject({ base: '#0B0F14', glow: '#19C39A' });
    expect(heroStage({ id: 'bundles' })).toMatchObject({
      base: '#232F3E',
      glow: '#FFD814',
      glowAlpha: 0.35,
    });
    expect(heroStage({ id: 'm1', kit: null }).glow).toBe('#3B82D6');
  });

  it("the key visual is of what the offer covers: the line's own, else the category's; never one with words", () => {
    const tuf = heroArt('asus', { line: 'asus-tuf', category: 'gaming' }, DAY);
    expect(tuf?.line).toBe('asus-tuf');
    const laptop = heroArt('hp', { line: null, category: 'laptop' }, DAY);
    expect(laptop?.category).toBe('laptop');
    expect(laptop?.hasText).toBe(false);
    // MSI's gaming key visuals (new, in SOURCES.md)
    expect(heroArt('msi', { line: null, category: 'gaming' }, DAY)?.brand).toBe('msi');
    // nothing for an unknown category, or a category the brand has no picture of
    expect(heroArt('hp', { line: null, category: null }, DAY)).toBeNull();
    expect(heroArt('hp', { line: null, category: 'refrigerator' }, DAY)).toBeNull();
    for (const a of BRAND_ART.filter((x) => x.hasText))
      for (let d = 0; d < 7; d++)
        expect(
          heroArt(a.brand, { line: a.line, category: a.category }, `2026-11-2${d}`)?.stem,
        ).not.toBe(a.stem);
  });

  it('several pictures: one a day, in turn', () => {
    const days = ['2026-11-24', '2026-11-25', '2026-11-26'].map(
      (d) => heroArt('hp', { line: 'hp-omen', category: 'gaming' }, d)?.stem,
    );
    expect(new Set(days).size).toBe(3);
  });

  it("Fable's review: the eyebrow reads on the stage (4.5:1); only pictures that can stand behind the words", () => {
    for (const kit of ['msi', 'toshiba', 'bosch', 'lg', 'carrier', 'hp', 'asus']) {
      const st = heroStage({ id: `offer-${kit}`, kit });
      expect(contrast(st.eyebrow, st.base), kit).toBeGreaterThanOrEqual(4.5);
    }
    // a range on white, a subject on the left (under the words), a tall picture: none
    expect(heroArt('bosch', { line: null, category: 'refrigerator' }, DAY)).toBeNull();
    for (let d = 20; d < 30; d++) {
      const a = heroArt('msi', { line: null, category: 'gaming' }, `2026-11-${d}`);
      expect(a?.fx ?? 100).toBeGreaterThanOrEqual(50);
      expect((a?.w ?? 2) / (a?.h ?? 1)).toBeGreaterThanOrEqual(1.3);
    }
    expect(heroArt('voltas', { line: null, category: 'water-heater' }, DAY)).toBeNull();
  });

  it('the line of an item, by its SAP name', () => {
    expect(kitAndLine('asus', 'Laptop Asus TUF Gaming FA506NCR-HN045W').line?.key).toBe('asus-tuf');
    expect(kitAndLine('hp', 'Laptop HP 15-FD1652TU').line).toBeNull();
    expect(kitAndLine('nobody', 'x').kit).toBeNull();
  });

  it('auto banners carry the kit, the line, the art and the eyebrow; never a price', () => {
    const b = autoBanners(
      {
        brands: [
          {
            slug: 'asus',
            name: 'ASUS',
            count: 1,
            offerId: U1,
            endsOn: '2026-11-30',
            photoId: U2,
            item: { name: 'Laptop Asus TUF Gaming FA506NCR (Ryzen 7)', group: 'Laptop' },
          },
          {
            slug: 'hp',
            name: 'HP',
            count: 2,
            offerId: null,
            endsOn: '2026-12-15',
            photoId: U2,
            item: { name: 'Laptop HP 15-FD1652TU (Core 3)', group: 'Laptop' },
          },
          {
            slug: 'bpl',
            name: 'BPL',
            count: 1,
            offerId: U1,
            endsOn: '2026-12-15',
            photoId: U2,
            item: { name: 'BPL Something', group: 'Misc' },
          },
        ],
        newLaunches: { count: 3, photoId: U1 },
        bundles: { count: 2, photoId: U2 },
      },
      DAY,
    );
    const [hp, asus, bpl, n, bu] = b;
    expect(asus).toMatchObject({
      headline: 'Customer offers on ASUS TUF Gaming',
      eyebrow: 'TUF Gaming',
      kit: 'asus',
      line: 'asus-tuf',
      sub: '1 offer live · till 30 Nov',
    });
    expect(asus?.art?.wide).toMatch(/^\/catalogue\/brand-art\/asus-tuf-/);
    expect(hp).toMatchObject({
      headline: 'HP customer offers',
      eyebrow: 'Brand offers',
      kit: 'hp',
    });
    expect(hp?.art?.narrow).toMatch(/^\/catalogue\/brand-art\/hp-/);
    // no picture of what it covers: a lit stage (no art), the product's photo
    expect(bpl?.art).toBeNull();
    expect(bpl?.photo).toEqual({ id: U2 });
    expect(n).toMatchObject({ eyebrow: 'Just added' });
    expect(bu).toMatchObject({ eyebrow: 'With add-ons' });
    for (const x of b) {
      expect(HomeBanner.safeParse(x).success).toBe(true);
      expect(JSON.stringify(x)).not.toMatch(/₹|buy for|price|amount|%/i);
    }
  });

  it('an older API (no item) still makes banners, as lit stages', () => {
    const [x] = autoBanners(
      {
        brands: [{ slug: 'hp', name: 'HP', count: 1, offerId: U1, endsOn: DAY, photoId: U2 }],
        newLaunches: { count: 0, photoId: null },
        bundles: { count: 0, photoId: null },
      },
      DAY,
    );
    expect(x).toMatchObject({ headline: 'HP customer offers', art: null, kit: 'hp' });
  });
});
