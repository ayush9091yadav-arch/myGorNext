import { describe, expect, it } from 'vitest';
import {
  BRAND_ART,
  BRAND_KITS,
  BRAND_LOGOS,
  LOGO_FACTS,
  coverRect,
  BrandStore,
  EMPTY_SHOWCASE,
  INK,
  ShowcaseSection,
  artCategory,
  blockColors,
  brandArtProblem,
  brandKit,
  brandLogoPath,
  buildShowcase,
  brandLogo,
  brandTiles,
  featuredTitle,
  showcaseQuery,
  sectionInGroup,
  bannerTitleSize,
  contrast,
  hasBrandLogo,
  kitByKey,
  logoFit,
  parseSpecs,
  sectionTagline,
  welcomeTitle,
  type ArtEntry,
  type ShowcaseItem,
} from '../src/index.js';

/*
 * Ruling 423: brand kits (official logos and colours) and the store's showcase. Item names are
 * real SAP names from the demo catalogue; ids are made up.
 */

describe('brand kits', () => {
  it('maps SAP sub-lines to the parent brand', () => {
    expect(brandKit('dell-commercial')?.key).toBe('dell');
    expect(brandKit('bpl-sda')?.key).toBe('bpl');
    expect(brandKit('hp')?.name).toBe('HP');
    expect(brandKit('no-such-brand')).toBeNull();
    expect(kitByKey('midea')?.slugs).toContain('midea');
  });

  it('has one kit per key and per slug, colours as #RRGGBB', () => {
    const keys = BRAND_KITS.map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    const slugs = BRAND_KITS.flatMap((k) => k.slugs);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const k of BRAND_KITS) {
      for (const c of [k.color, k.accent, k.gaming, ...k.lines.map((l) => l.color)])
        expect(c, k.key).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it('every kit that claims a logo ships one, and every shipped logo has a kit or a line', () => {
    const lineKeys = BRAND_KITS.flatMap((k) => k.lines.map((l) => l.key));
    for (const k of BRAND_KITS) if (k.logo !== null) expect(BRAND_LOGOS, k.key).toContain(k.key);
    for (const l of BRAND_KITS.flatMap((k) => k.lines))
      if (l.logo !== null) expect(BRAND_LOGOS, l.key).toContain(l.key);
    for (const key of BRAND_LOGOS)
      expect([...BRAND_KITS.map((k) => k.key), ...lineKeys], key).toContain(key);
  });

  it('knows which brands have a logo, and where it is served', () => {
    for (const k of BRAND_KITS) expect(hasBrandLogo(k.slugs[0]!)).toBe(k.logo !== null);
    expect(hasBrandLogo('nobody')).toBe(false);
    expect(brandLogoPath('hp', 'svg')).toBe('/catalogue/brand-art/logo-hp.svg');
    expect(brandLogoPath('hp', 'png')).toBe('/catalogue/brand-art/logo-hp.png');
  });

  it('says "Welcome to HP"', () => {
    expect(welcomeTitle('HP')).toBe('Welcome to HP');
  });
});

describe('optical logo sizing', () => {
  const box = { w: 120, h: 56 };
  it('fits every shape inside the box', () => {
    for (const a of [0.5, 1, 2, 4, 8, 12]) {
      const f = logoFit(a, box);
      expect(f.w).toBeLessThanOrEqual(box.w);
      expect(f.h).toBeLessThanOrEqual(box.h);
    }
  });
  it('gives logos of different shapes about the same area', () => {
    const area = (a: number) => {
      const f = logoFit(a, box);
      return f.w * f.h;
    };
    // a round mark and a wordmark cover areas within 15% of each other
    expect(Math.abs(area(1) - area(4)) / area(4)).toBeLessThan(0.15);
    // a wide wordmark is lower than a square mark
    expect(logoFit(6, box).h).toBeLessThan(logoFit(1, box).h);
  });
  it('draws a dense mark smaller (its weight)', () => {
    expect(logoFit(1, box, 0.78).h).toBeLessThan(logoFit(1, box, 1).h);
  });
});

describe('banner colours', () => {
  it('lightens each brand colour until the black name reads (7:1)', () => {
    for (const k of BRAND_KITS) {
      for (const c of [k.color, k.accent, k.gaming]) {
        const b = blockColors(c);
        expect(contrast(b.block, INK), `${k.key} ${c}`).toBeGreaterThanOrEqual(7);
        expect(contrast(b.band, INK)).toBeGreaterThanOrEqual(7);
      }
    }
  });
});

describe('banner categories', () => {
  it.each([
    ['Laptop', 'laptop'],
    ['Aio', 'aio'],
    ['Tablet', 'tablet'],
    ['Desktop', 'desktop'],
    ['Refrigerator', 'refrigerator'],
    ['Washing Machine', 'washing-machine'],
    ['Dishwasher', 'dishwasher'],
    ['Air Fryer', 'air-fryer'],
    ['Led-TV (18%)', 'tv'],
    ['Led-TV-Smart', 'tv'],
    ['Led-TV Smart (18%)', 'tv'],
    ['A.C.', 'ac'],
    ['Cooler', 'cooler'],
    ['Instant Heater', 'water-heater'],
    ['Mixer Grinder', 'mixer-grinder'],
    ['Led-Monitor(18%)', 'monitor'],
    ['Server', 'server'],
    ['Printer', null],
  ])('%s is %s', (g, c) => {
    expect(artCategory(g)).toBe(c);
  });
});

const HP_LAPTOPS = [
  'Laptop HP 15-FC0500AU (AMD Ryzen 3 7320U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
  'Laptop HP 15-FD1458TU (Intel Core Ultra 5 125H/24Gb/1Tb Ssd/15.6" FHD/Backlit Kbd/W11+Office 2024/Silver)',
  'Laptop HP 14-EP1151TU (Intel Core Ultra 7 155U/16Gb/512Gb Ssd/Backlit KBD/14" FHD/W11+Office 2024/Silver)',
];
const HP_VICTUS = [
  'Laptop HP Gaming Victus 15-FA2100TX (I7-13620H/16Gb/512Gb Ssd/6Gb RTX4050/15.6" FHD/W11+Office/Silver)',
  'Laptop Hp Gaming Victus 15-FB3120AX (Ryzen 7 7445HS/16Gb/512Gb Ssd/6Gb RTX3050/15.6" FHD/W11+Office 2024/Blue)',
];
const HP_OMEN =
  'Laptop HP HyperX Omen 15-GA0028TX (I7-14650HX/24Gb/1Tb Ssd/8Gb RTX5050/15.3" IPS/W11+Office 2024/Black)';
const HP_AIO =
  'HP Desktop Aio 24-CR0016IN (Ryzen 3 7320U/8Gb/512Gb Ssd/24" FHD/W11+Office 2024/White)';

let n = 0;
const it_ = (name: string, group: string, slug: string, photo = true): ShowcaseItem => {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    id,
    name,
    groupName: group,
    groupSlug: slug,
    specs: parseSpecs(group, name),
    photo: photo ? id.replace('4000', '4001') : null,
  };
};

describe('taglines (real specs only)', () => {
  it('counts models and reads the RAM range of laptops', () => {
    const t = sectionTagline(HP_LAPTOPS.map((x) => parseSpecs('Laptop', x)));
    expect(t).toBe('3 models · 8 to 24 GB RAM');
  });
  it('reads litres, kg, inches and tons', () => {
    expect(
      sectionTagline([
        parseSpecs('Refrigerator', 'Refrigerator Midea 2 Star MRD190D3CBDB C Flower DC-190L Blue'),
        parseSpecs('Refrigerator', 'Refrigerator Toshiba GR-RS696WE-PMI(06) SBS-563L'),
      ]),
    ).toBe('2 models · 190 to 563 L');
    expect(sectionTagline([null])).toBe('1 model');
  });
  it('never mentions stock', () => {
    const t = sectionTagline(HP_LAPTOPS.map((x) => parseSpecs('Laptop', x)));
    expect(t).not.toMatch(/stock|available/i);
  });
});

const ART: ArtEntry[] = [
  {
    stem: 'hp-hero-1',
    brand: 'hp',
    line: null,
    kind: 'hero',
    category: 'laptop',
    hasText: false,
    textSide: null,
    focal: 'right',
    fx: 50,
    fy: 50,
    w: 1600,
    h: 640,
    alt: 'A person working on an HP laptop',
  },
  {
    stem: 'hp-laptop-1',
    brand: 'hp',
    line: null,
    kind: 'category',
    category: 'laptop',
    hasText: false,
    textSide: null,
    focal: 'center',
    fx: 50,
    fy: 50,
    w: 1600,
    h: 900,
    alt: 'An HP laptop on a park bench',
  },
  {
    stem: 'hp-printer-1', // a line we do not list: never shown
    brand: 'hp',
    line: null,
    kind: 'hero',
    category: 'tablet',
    hasText: true,
    textSide: 'left',
    focal: 'right',
    fx: 50,
    fy: 50,
    w: 1600,
    h: 640,
    alt: 'x',
  },
  {
    stem: 'asus-hero-1', // another brand's art
    brand: 'asus',
    line: null,
    kind: 'hero',
    category: 'laptop',
    hasText: false,
    textSide: null,
    focal: 'center',
    fx: 50,
    fy: 50,
    w: 1600,
    h: 640,
    alt: 'x',
  },
];

describe('the showcase', () => {
  const hp = brandKit('hp');
  const items = [
    ...HP_VICTUS.map((x) => it_(x, 'Laptop', 'laptop')),
    it_(HP_OMEN, 'Laptop', 'laptop'),
    ...HP_LAPTOPS.map((x) => it_(x, 'Laptop', 'laptop')),
    it_(HP_AIO, 'Aio', 'aio'),
  ];
  const sc = buildShowcase({ kit: hp, brandName: 'HP', items, art: ART });

  it('names the kit', () => {
    expect(sc.kit).toBe('hp');
    expect(sc.logo).toBeNull();
  });

  it('orders: the top category, Gaming, its line strips, then the other categories', () => {
    expect(sc.sections.map((s) => s.key)).toEqual([
      'cat-laptop',
      'gaming',
      'line-hp-omen',
      'line-hp-victus',
      'cat-aio',
    ]);
  });

  it('features a product once: its line, else gaming, else its category', () => {
    const ids = sc.sections.flatMap((s) => s.products.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
    const laptop = sc.sections.find((s) => s.key === 'cat-laptop')!;
    expect(laptop.products.map((p) => p.id)).toEqual(items.slice(3, 6).map((i) => i.id));
    // every gaming laptop here is in a line, so Gaming features none of its own
    expect(sc.sections.find((s) => s.key === 'gaming')!.products).toEqual([]);
    expect(sc.sections.find((s) => s.key === 'line-hp-victus')!.products).toHaveLength(2);
    expect(sc.sections.find((s) => s.key === 'line-hp-omen')!.target).toEqual({
      type: 'line',
      query: 'omen',
    });
  });

  it('detects gaming from the specs, not the word', () => {
    const plain = it_(
      'Laptop Asus FA506NCG-HN442W (AMD Ryzen 7 155/8Gb/512Gb Ssd/4Gb RTX3050/15.6" FHD/W11/Black)',
      'Laptop',
      'laptop',
    );
    const office = it_(
      'Laptop Asus X1504VAP-BQ1321WS (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Backlit KBD/W11+Office 2024/Silver)',
      'Laptop',
      'laptop',
    );
    const s = buildShowcase({
      kit: brandKit('asus'),
      brandName: 'ASUS',
      items: [plain, office],
      art: [],
    });
    // no "gaming" in the name: its own graphics make it gaming (the stored specs), and its TUF
    // model code puts it in the TUF strip
    expect(s.sections.find((x) => x.key === 'gaming')?.total).toBe(1);
    expect(s.sections.find((x) => x.key === 'line-asus-tuf')?.products.map((p) => p.id)).toEqual([
      plain.id,
    ]);
    expect(s.sections.find((x) => x.key === 'cat-laptop')?.products.map((p) => p.id)).toEqual([
      office.id,
    ]);
  });

  it('gives each banner the spec line and a plain tagline', () => {
    const laptop = sc.sections.find((s) => s.key === 'cat-laptop')!;
    expect(laptop.tagline).toBe('6 models · 8 to 24 GB RAM');
    expect(laptop.products[0]!.specLine).toContain('Ryzen 3');
    expect(laptop.products[0]!.specLine).toMatch(/\d+ GB RAM · \d+ GB SSD/);
    expect(laptop.products[0]!.title).toMatch(/^HP \d/);
    expect(laptop.title).toBe('Laptops');
    expect(laptop.total).toBe(6);
  });

  it("uses only the brand's own art for lines it lists", () => {
    const laptop = sc.sections.find((s) => s.key === 'cat-laptop')!;
    expect(laptop.image?.wide).toBe('/catalogue/brand-art/hp-laptop-1-1600.webp');
    expect(laptop.image?.narrowJpg).toBe('/catalogue/brand-art/hp-laptop-1-800.jpg');
    expect(sc.sections.find((s) => s.key === 'cat-aio')!.image).toBeNull();
    // the tablet hero is dropped: HP lists no tablet here; the ASUS hero is another brand's
    // then real-photo slides for the next banners (three slides, each a different headline)
    expect(sc.slides.map((s) => s.id)).toEqual(['art-hp-hero-1', 'made-gaming', 'made-cat-aio']);
    expect(sc.slides[0]!.headline).toBe('HP laptops');
    expect(sc.slides[0]!.target).toEqual({ type: 'groups', slugs: ['laptop'] });
  });

  it('a picture of the whole range opens the brand, with what the brand holds', () => {
    const range = { ...ART[0]!, stem: 'hp-hero-range', category: null };
    const s = buildShowcase({ kit: hp, brandName: 'HP', items, art: [ART[0]!, range] });
    const open = s.slides.find((x) => x.id === 'art-hp-hero-range')!;
    expect(open.headline).toBe('Shop HP');
    expect(open.target).toEqual({ type: 'all' });
    expect(open.sub).toMatch(/^\d+ products · Laptops, /);
  });

  it('designs slides from real product photos when there is no art', () => {
    const s = buildShowcase({ kit: hp, brandName: 'HP', items, art: [] });
    expect(s.slides.length).toBeGreaterThan(0);
    for (const x of s.slides) {
      expect(x.image).toBeNull();
      expect(x.photos.length).toBeGreaterThan(0);
    }
  });

  it("takes GroNext's override logo and slides first", () => {
    const s = buildShowcase({
      kit: hp,
      brandName: 'HP',
      items,
      art: ART,
      override: {
        logo: 'https://cdn.example.com/hp.png',
        slides: [
          { image: 'https://cdn.example.com/hp-1.webp', headline: 'HP for work', group: 'laptop' },
        ],
      },
    });
    expect(s.logo).toBe('https://cdn.example.com/hp.png');
    expect(s.slides).toHaveLength(1);
    expect(s.slides[0]!.image?.wide).toBe('https://cdn.example.com/hp-1.webp');
    // GroNext's own picture may carry words: nothing is drawn over it
    expect(s.slides[0]!.image?.hasText).toBe(true);
  });

  it('a brand without a kit gets plain banners and no logo', () => {
    const s = buildShowcase({ kit: null, brandName: 'Kestrel', items: items.slice(3), art: ART });
    expect(s.kit).toBeNull();
    expect(s.sections.every((x) => x.image === null)).toBe(true);
  });

  it('every section is valid in the contract once it has cards', () => {
    for (const x of sc.sections)
      expect(ShowcaseSection.safeParse({ ...x, products: [] }).success, x.key).toBe(true);
  });

  it('an older API (no showcase) reads as none', () => {
    const d = BrandStore.parse({
      brand: { slug: 'hp', name: 'HP', code: 'B0028' },
      categories: [],
      total: 0,
      groups: [],
      banner: { photo: null },
      offers: [],
      bestsellers: [],
      newLaunches: [],
      bundles: [],
    });
    expect(d.showcase).toEqual(EMPTY_SHOWCASE);
  });
});

describe('bundled art', () => {
  it('every art entry belongs to a kit (and its line), with a plain alt text', () => {
    for (const a of BRAND_ART) {
      const k = kitByKey(a.brand);
      expect(k, a.stem).not.toBeNull();
      if (a.line !== null)
        expect(
          k?.lines.map((l) => l.key),
          a.stem,
        ).toContain(a.line);
      expect(a.alt.length, a.stem).toBeGreaterThan(5);
      expect(a.stem).toMatch(/^[a-z0-9-]+$/);
    }
  });
});

describe("GroNext's override rules", () => {
  const rules = { cdnOrigin: 'https://cdn.example.com', pilotReadOnly: true };
  const ok = {
    kit: 'hp',
    logoUrl: 'https://cdn.example.com/hp.png',
    slides: [
      { image: 'https://cdn.example.com/hp-1.webp', headline: 'HP laptops', group: 'laptop' },
    ],
  };
  it('takes a known kit, CDN pictures and plain headlines', () => {
    expect(brandArtProblem(ok, rules)).toBeNull();
    expect(brandArtProblem({ ...ok, logoUrl: null, slides: [] }, rules)).toBeNull();
  });
  it('refuses anything else', () => {
    expect(brandArtProblem({ ...ok, kit: 'nobody' }, rules)).toMatch(/no brand kit/);
    expect(brandArtProblem({ ...ok, logoUrl: 'https://evil.example.com/x.png' }, rules)).toMatch(
      /logo/,
    );
    expect(brandArtProblem({ ...ok, logoUrl: 'https://cdn.example.com/x.svg' }, rules)).toMatch(
      /logo/,
    );
    const s = ok.slides[0]!;
    expect(brandArtProblem({ ...ok, slides: Array(6).fill(s) }, rules)).toMatch(/at most 5/);
    expect(brandArtProblem({ ...ok, slides: [{ ...s, headline: 'x'.repeat(61) }] }, rules)).toMatch(
      /60/,
    );
    expect(brandArtProblem({ ...ok, slides: [{ ...s, headline: 'Order now' }] }, rules)).toMatch(
      /pilot/,
    );
    expect(brandArtProblem({ ...ok, slides: [{ ...s, group: 'Bad Group' }] }, rules)).toMatch(
      /slug/,
    );
    expect(brandArtProblem(ok, { ...rules, cdnOrigin: undefined })).toMatch(/SLIDES_CDN_ORIGIN/);
  });
});

describe('featured card titles', () => {
  it('drops the group word and the bracketed specs, and spells the brand as the brand does', () => {
    expect(
      featuredTitle(
        'Laptop HP 15-FD0624TU (I3-1315U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
        'HP',
      ),
    ).toBe('HP 15-FD0624TU');
    expect(
      featuredTitle(
        'Laptop Hp Gaming Victus 15-FB3120AX (Ryzen 7 7445HS/16Gb/512Gb Ssd/6Gb RTX3050/15.6" FHD/W11+Office 2024/Blue)',
        'HP',
      ),
    ).toBe('HP Gaming Victus 15-FB3120AX');
    expect(
      featuredTitle(
        'Tablet HP Omnipad 12-M000QU (Snapdragon 6 Gen 3 SM6475Q/8Gb/128Gb UFS Storage/12.0" IPS Touch/Android 16/Meteor Silver) DN1W1PA',
        'HP',
      ),
    ).toBe('HP Omnipad 12-M000QU');
    expect(
      featuredTitle(
        'Laptop Asus E1504FA-BQ2117WS (AMD Ryzen 3 30/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Grey Green)',
        'ASUS',
      ),
    ).toBe('ASUS E1504FA-BQ2117WS');
    expect(
      featuredTitle(
        'HP Desktop Aio 24-CR0016IN (Ryzen 3 7320U/8Gb/512Gb Ssd/24" FHD/W11+Office 2024/White)',
        'HP',
      ),
    ).toBe('HP Desktop Aio 24-CR0016IN');
  });
  it('keeps an appliance name whole, less the group word (its model code is in brackets)', () => {
    expect(
      featuredTitle(
        'Refrigerator Midea 1 Star MDRD170D1HPCB C Flower Handle DC-170L Blue',
        'Midea',
      ),
    ).toBe('Midea 1 Star MDRD170D1HPCB C Flower Handle DC-170L Blue');
    expect(
      featuredTitle('Air Conditioner BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123ABFG5)', 'BPL'),
    ).toBe('BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123ABFG5)');
    expect(
      featuredTitle('Washing Machine Bosch Top Load WOE802B7IN 8.0KG Dark Lake', 'Bosch'),
    ).toBe('Bosch Top Load WOE802B7IN 8.0KG Dark Lake');
  });
  it('never returns an empty title', () => {
    expect(featuredTitle('Laptop', 'HP')).toBe('Laptop');
  });
});

describe('logos on brand tiles', () => {
  it('a brand tile names its kit when the kit ships a logo', () => {
    const tiles = brandTiles(
      [
        { slug: 'dell-commercial', name: 'DELL COMMERCIAL', count: 3 },
        { slug: 'kestrel', name: 'Kestrel', count: 2 },
      ],
      [],
    );
    const logo = (slug: string) => (hasBrandLogo(slug) ? brandKit(slug)!.key : undefined);
    expect(tiles[0]!.logo).toBe(logo('dell-commercial'));
    expect(tiles[1]!.logo).toBeUndefined();
    expect(brandLogo('kestrel')).toBeNull();
    const hp = brandLogo('hp');
    if (hp) expect(hp).toMatchObject({ key: 'hp', aspect: brandKit('hp')!.logo });
  });
});

describe('where a slide or banner opens', () => {
  it('opens the brand list, narrowed as the target says', () => {
    expect(showcaseQuery('hp', { type: 'groups', slugs: ['laptop'] })).toEqual({
      brand: 'hp',
      group: 'laptop',
    });
    expect(showcaseQuery('hp', { type: 'groups', slugs: ['led-tv', 'led-tv-smart'] })).toEqual({
      brand: 'hp',
    });
    expect(showcaseQuery('hp', { type: 'gaming' })).toEqual({ brand: 'hp', q: 'gaming' });
    expect(showcaseQuery('hp', { type: 'line', query: 'victus' })).toEqual({
      brand: 'hp',
      q: 'victus',
    });
    expect(showcaseQuery('hp', { type: 'all' })).toEqual({ brand: 'hp' });
  });
  it('a section shows for a picked group only when it holds that group', () => {
    const sec = { groups: ['laptop', 'aio'] };
    expect(sectionInGroup(sec, undefined)).toBe(true);
    expect(sectionInGroup(sec, 'aio')).toBe(true);
    expect(sectionInGroup(sec, 'tablet')).toBe(false);
  });
});

describe('banner title sizes', () => {
  it('a short name is huge; a long one steps down so it fits the phone', () => {
    expect(bannerTitleSize('Laptops', 'phone')).toBe(64);
    expect(bannerTitleSize('Gaming', 'wide')).toBe(96);
    expect(bannerTitleSize('Refrigerators', 'phone')).toBeLessThan(64);
    expect(bannerTitleSize('Washing machines', 'phone')).toBeLessThanOrEqual(40);
    // about 0.56 em a letter: the name fits 340px on a phone
    for (const t of [
      'Laptops',
      'All-in-ones',
      'Refrigerators',
      'Washing machines',
      'Air conditioners',
    ])
      expect(bannerTitleSize(t, 'phone') * 0.56 * t.length, t).toBeLessThanOrEqual(345);
  });
});

describe('the bundled showcase', () => {
  it('never shows one picture twice, and every slide names something different', () => {
    const hp = brandKit('hp')!;
    const items = [
      ...HP_VICTUS.map((x) => it_(x, 'Laptop', 'laptop')),
      it_(HP_OMEN, 'Laptop', 'laptop'),
      ...HP_LAPTOPS.map((x) => it_(x, 'Laptop', 'laptop')),
      it_(HP_AIO, 'Aio', 'aio'),
    ];
    const s = buildShowcase({ kit: hp, brandName: 'HP', items, art: BRAND_ART });
    const pics = s.sections.flatMap((x) => (x.image ? [x.image.wide] : []));
    expect(new Set(pics).size).toBe(pics.length);
    const heads = s.slides.map((x) => x.headline);
    expect(new Set(heads).size).toBe(heads.length);
  });
});

describe('owner 24-11: every logo shows, readable, wherever its brand appears', () => {
  it('every kit with a logo file is drawn in its store, and the two size facts agree', () => {
    for (const key of BRAND_LOGOS) {
      const kit = kitByKey(key);
      if (kit === null) continue; // a line's logo
      expect(LOGO_FACTS[key]?.aspect, key).toBeCloseTo(kit.logo ?? 0, 2);
      for (const slug of kit.slugs) {
        const l = brandLogo(slug);
        expect(l?.key, slug).toBe(key);
      }
    }
  });
  it('a wide wordmark (Toshiba, Kelvinator, Dell) is never too low to read', () => {
    // the boxes the screens use: store header (phone 92x44, web 84x48), the search's store
    // card and suggestion
    const boxes = [
      { box: { w: 92, h: 44 }, fill: 0.55, min: 15 },
      { box: { w: 84, h: 48 }, fill: 0.5, min: 14 },
      { box: { w: 68, h: 30 }, fill: 0.45, min: 11 },
      { box: { w: 56, h: 22 }, fill: 0.5, min: 9 },
    ];
    for (const key of ['toshiba', 'kelvinator', 'dell', 'voltas']) {
      const aspect = LOGO_FACTS[key]?.aspect ?? 1;
      for (const b of boxes) {
        const f = logoFit(aspect, b.box, 1, b.fill);
        expect(f.w, key).toBeLessThanOrEqual(b.box.w);
        expect(f.h, `${key} in ${b.box.w}x${b.box.h}`).toBeGreaterThanOrEqual(b.min - 2);
      }
    }
  });
});

describe("owner 24-11: crops keep people's heads (focus point)", () => {
  it('every picture has a focus point; the people pictures keep the top', () => {
    for (const a of BRAND_ART) {
      expect(a.fx, a.stem).toBeGreaterThanOrEqual(0);
      expect(a.fy, a.stem).toBeLessThanOrEqual(100);
    }
    const people = ['hp-hero-seaside-laptop', 'hp-tablet-omnipad-family', 'asus-hero-classroom'];
    for (const s of people) expect(BRAND_ART.find((a) => a.stem === s)?.fy, s).toBeLessThan(40);
    // the face-cut source is not bundled (its model's face is cut off at the top)
    expect(BRAND_ART.map((a) => a.stem)).not.toContain('toshiba-hero-laundry-basket');
  });
  it('coverRect crops as object-fit: cover with object-position fx% fy%', () => {
    // a 2:1 picture in a 3:1 box: cut top and bottom; fy 0 keeps the top edge
    const top = coverRect({ w: 1600, h: 800, fx: 50, fy: 0 }, { w: 1500, h: 500 });
    expect([top.width, top.height]).toEqual([1500, 750]);
    expect(top.top).toBeCloseTo(0, 5);
    const mid = coverRect({ w: 1600, h: 800, fx: 50, fy: 50 }, { w: 1500, h: 500 });
    expect(mid.top).toBe(-125);
    // a 2:1 picture in a phone box (1.6:1): cut the sides, fx 80 keeps the right
    const right = coverRect({ w: 1600, h: 800, fx: 80, fy: 50 }, { w: 390, h: 244 });
    expect(right.height).toBe(244);
    expect(right.left).toBeCloseTo((390 - 488) * 0.8, 5);
    // no focus point: the side it names, as before
    expect(coverRect({ w: 1600, h: 800, focal: 'left' }, { w: 390, h: 244 }).left).toBeCloseTo(
      (390 - 488) * 0.2,
      5,
    );
  });
});
