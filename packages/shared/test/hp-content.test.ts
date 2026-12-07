import { describe, expect, it } from 'vitest';
import {
  CatalogueFeed,
  fillComputerSpecs,
  HP_CONTENT_HOSTS_DEFAULT,
  httpsHost,
  mergeUomRows,
  parseHp,
  parseSpecs,
  ProductResponse,
  restrictHpHosts,
  stockKeysIn,
  type HpContent,
} from '../src/index.js';

const IMG = 'https://product-images.www8-hp.com/digmedialib/prodimg/x.png';
const DOC = 'https://h20195.www2.hp.com/v2/GetPDF.aspx/c123.pdf';
const hp = (over: Record<string, unknown> = {}) => ({
  sku: '9A1B2EA',
  name: 'HP 250 G10 Notebook',
  overview: 'A reliable everyday laptop.',
  ksps: [{ headline: 'Everyday speed', description: 'Quick start-up and apps.' }],
  keySpecs: [{ name: 'Processor', value: 'Intel Core i5' }],
  specs: [{ group: 'Display', items: [{ name: 'Size', value: '15.6 in' }] }],
  facets: { processor: 'Intel Core i5', ramGb: 16, storageGb: 512, screenInches: 15.6 },
  inTheBox: 'Laptop, adapter',
  warranty: "HP's one year limited warranty",
  image: IMG,
  gallery: [{ url: IMG, view: 'Left' }],
  documents: [{ type: 'Data sheet', title: 'Datasheet', url: DOC }],
  videos: [{ category: 'Overview', url: 'https://ssl-product-images.www8-hp.com/v.mp4' }],
  companions: [{ itemCode: 'MOUSE-1', recommended: true }],
  syncedOn: '2026-12-06',
  ...over,
});

describe('HP content schema (catalogue feed v1.1)', () => {
  it('accepts a full object and an object with only the required parts', () => {
    expect(parseHp(hp()).ok).toBe(true);
    expect(parseHp({ sku: 'A', name: 'N', syncedOn: '2026-12-06' }).ok).toBe(true);
  });

  it('absent (or null) is no HP content, not an error', () => {
    expect(parseHp(undefined)).toEqual({ ok: true, hp: null });
    expect(parseHp(null)).toEqual({ ok: true, hp: null });
  });

  it.each([
    ['unknown key (a price)', { price: 100 }, 'price'],
    ['sku too long', { sku: 'X'.repeat(21) }, 'sku'],
    ['overview too long', { overview: 'x'.repeat(1001) }, 'overview'],
    [
      'nine ksps',
      { ksps: Array.from({ length: 9 }, (_, i) => ({ headline: `h${i}`, description: 'd' })) },
      'ksps',
    ],
    [
      'ksp description too long',
      { ksps: [{ headline: 'h', description: 'd'.repeat(241) }] },
      'ksps.0.description',
    ],
    [
      'eleven key specs',
      { keySpecs: Array.from({ length: 11 }, (_, i) => ({ name: `n${i}`, value: 'v' })) },
      'keySpecs',
    ],
    [
      'key spec value too long',
      { keySpecs: [{ name: 'n', value: 'v'.repeat(141) }] },
      'keySpecs.0.value',
    ],
    [
      'thirteen spec groups',
      { specs: Array.from({ length: 13 }, (_, i) => ({ group: `g${i}`, items: [] })) },
      'specs',
    ],
    [
      'forty-one spec items',
      {
        specs: [
          {
            group: 'g',
            items: Array.from({ length: 41 }, (_, i) => ({ name: `n${i}`, value: 'v' })),
          },
        ],
      },
      'specs.0.items',
    ],
    ['bad facet type', { facets: { ramGb: '16' } }, 'facets.ramGb'],
    ['unknown facet', { facets: { stock: 3 } }, 'facets.stock'],
    ['http picture', { image: 'http://product-images.www8-hp.com/x.png' }, 'image'],
    ['credentials in a link', { image: 'https://u:p@product-images.www8-hp.com/x.png' }, 'image'],
    [
      'nine gallery pictures',
      { gallery: Array.from({ length: 9 }, () => ({ url: IMG })) },
      'gallery',
    ],
    [
      'four documents',
      { documents: Array.from({ length: 4 }, () => ({ type: 't', title: 'x', url: DOC })) },
      'documents',
    ],
    [
      'four videos',
      { videos: Array.from({ length: 4 }, () => ({ category: 'c', url: IMG })) },
      'videos',
    ],
    ['inTheBox too long', { inTheBox: 'x'.repeat(401) }, 'inTheBox'],
    ['bad syncedOn', { syncedOn: '06-12-2026' }, 'syncedOn'],
    [
      'companion not boolean',
      { companions: [{ itemCode: 'A', recommended: 'yes' }] },
      'companions.0.recommended',
    ],
  ])('refuses %s', (_name, over, path) => {
    const r = parseHp(hp(over));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join(',')).toContain(path);
  });

  it('a bad hp never fails the feed: the item and the document stay valid', () => {
    const feed = {
      v: 1,
      generatedAt: '2026-12-07T08:30:00Z',
      photoHost: 'photos.example.test',
      brands: [{ code: 'B', name: 'B', listed: true }],
      groups: [{ code: 'G', name: 'G', listed: true, category: 'IT' }],
      items: [
        {
          code: 'I1',
          name: 'N',
          model: null,
          partNo: null,
          warranty: null,
          brand: 'B',
          group: 'G',
          displayStatus: 'Enabled',
          createdOn: '2026-11-01',
          nlc: 1,
          nlcFrom: null,
          photos: [],
          hp: { nonsense: true },
        },
      ],
    };
    const r = CatalogueFeed.safeParse(feed);
    expect(r.success).toBe(true);
    expect(parseHp(r.data?.items[0]?.hp).ok).toBe(false);
    // the stock-key walk is unaffected by the HP content's own keys
    expect(stockKeysIn({ hp: hp() })).toEqual([]);
  });
});

describe('HP link hosts', () => {
  it('reads the host of a plain https link only', () => {
    expect(httpsHost('https://Product-Images.www8-hp.com/a.png')).toBe(
      'product-images.www8-hp.com',
    );
    expect(httpsHost('http://x.com/a')).toBeNull();
    expect(httpsHost('https://user@x.com/a')).toBeNull();
    expect(httpsHost('https://x.com.evil.test@y.com/')).toBeNull();
  });

  it('drops a link on another host, keeps the rest, and drops an emptied list', () => {
    const parsed = parseHp(
      hp({
        image: 'https://evil.example.test/x.png',
        gallery: [{ url: IMG }, { url: 'https://evil.example.test/y.png' }],
        documents: [{ type: 'Data sheet', title: 'D', url: 'https://evil.example.test/d.pdf' }],
        videos: [{ category: 'c', url: 'https://product-images.www8-hp.com.evil.test/v.mp4' }],
      }),
    );
    if (!parsed.ok || parsed.hp === null) throw new Error('valid');
    const out: HpContent = restrictHpHosts(parsed.hp, HP_CONTENT_HOSTS_DEFAULT);
    expect(out.image).toBeUndefined();
    expect(out.gallery).toEqual([{ url: IMG }]);
    expect(out.documents).toBeUndefined();
    expect(out.videos).toBeUndefined();
    expect(out.overview).toBe('A reliable everyday laptop.');
  });
});

describe('facets fill, never override', () => {
  const facets = {
    processor: 'Intel Core i7',
    ramGb: 32,
    storageGb: 1000,
    screenInches: 14,
    graphics: 'Intel Iris Xe',
  };
  it('fills what the name did not give, keeps what it did', () => {
    const own = parseSpecs('Laptops', 'Laptop 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD)');
    const out = fillComputerSpecs(own, 'Laptops', facets);
    expect(out).toMatchObject({
      kind: 'computer',
      processor: 'Core 3',
      ram: '8 GB',
      storage: '512 GB',
    });
    const none = fillComputerSpecs(null, 'Laptops', facets);
    expect(none).toMatchObject({
      kind: 'computer',
      processor: 'Intel Core i7',
      ram: '32 GB',
      storage: '1 TB',
      screen: '14"',
      graphics: 'Intel Iris Xe',
    });
  });

  it('never touches a non-computer item or an item without facets', () => {
    expect(fillComputerSpecs(null, 'Refrigerators', facets)).toBeNull();
    expect(fillComputerSpecs(null, 'Laptops', undefined)).toBeNull();
  });
});

describe('product detail shape', () => {
  it('carries hp with companions as cards, never HP warranty text or a price field of its own', () => {
    const base = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'N',
      brand: 'HP',
      model: null,
      photo: null,
      isNew: false,
      offerCount: 0,
      partNo: null,
      warranty: null,
      category: 'IT',
      group: { slug: 'laptops', name: 'Laptops' },
      photos: [],
      offers: [],
    };
    const r = ProductResponse.parse({
      data: { ...base, hp: { sku: 'A', name: 'N', companions: [base] } },
      asOf: '2026-12-07T08:00:00.000Z',
    });
    expect(r.data.hp?.ksps).toEqual([]);
    expect(r.data.hp?.companions).toHaveLength(1);
    expect(JSON.stringify(r)).not.toMatch(/limited warranty/);
  });
});

describe('HP unit-of-measure rows', () => {
  const row = (name: string, value: string) => ({ name, value });
  it('folds "<name> uom" into the row before it and drops the unit row', () => {
    expect(
      mergeUomRows([
        row('Processor model', '100U'),
        row('Processor maximum frequency', '4.7'),
        row('Processor maximum frequency UOM', 'GHz'),
        row('Memory size', '8'),
        row('Memory size uom', 'GB'),
        row('Storage capacity', '512'),
        row('Storage capacity uom 01', 'GB'),
      ]),
    ).toEqual([
      row('Processor model', '100U'),
      row('Processor maximum frequency', '4.7 GHz'),
      row('Memory size', '8 GB'),
      row('Storage capacity', '512 GB'),
    ]);
  });

  it('finds a base row that comes after, keeps a lonely unit row, never doubles a unit', () => {
    expect(
      mergeUomRows([
        row('Display size (diagonal, metric) uom', 'cm'),
        row('Display size (diagonal) uom', '"'),
        row('Display size (diagonal)', '39.6 cm (15.6")'),
        row('Weight uom', 'kg'),
        row('Brightness', '250 nits'),
        row('Brightness uom', 'nits'),
      ]),
    ).toEqual([
      row('Display size (diagonal, metric) uom', 'cm'),
      row('Display size (diagonal)', '39.6 cm (15.6")'),
      row('Weight uom', 'kg'),
      row('Brightness', '250 nits'),
    ]);
  });

  it('parseHp applies it to the real HP rows, so a raw feed is fine', () => {
    const r = parseHp(
      hp({
        specs: [
          {
            group: 'Processor',
            items: [
              row('Processor maximum frequency', '4.7'),
              row('Processor maximum frequency uom', 'GHz'),
              row('Processor model', '100U'),
            ],
          },
        ],
      }),
    );
    expect(r.ok && r.hp?.specs?.[0]?.items).toEqual([
      row('Processor maximum frequency', '4.7 GHz'),
      row('Processor model', '100U'),
    ]);
  });

  it("accepts HP's real picture host in the default allow-list", () => {
    const u =
      'https://hp.widen.net/content/ntlzuxjlyk/png/ntlzuxjlyk.png?w=1659&h=1246&dpi=72&color=ffffff00';
    expect(HP_CONTENT_HOSTS_DEFAULT).toContain('hp.widen.net');
    const parsed = parseHp(hp({ gallery: [{ url: u, view: 'Left facing' }] }));
    expect(parsed.ok && restrictHpHosts(parsed.hp!, HP_CONTENT_HOSTS_DEFAULT).gallery).toEqual([
      { url: u, view: 'Left facing' },
    ]);
  });
});

describe('HP key selling points without a description', () => {
  it('a headline alone is fine and one empty description never drops the whole hp object', () => {
    const r = parseHp(
      hp({
        ksps: [
          { headline: 'Built to keep you connected to everyone' },
          { headline: 'Take on the day', description: '' },
        ],
      }),
    );
    expect(r.ok).toBe(true);
    expect(r.ok && r.hp?.ksps?.map((k) => k.headline)).toEqual([
      'Built to keep you connected to everyone',
      'Take on the day',
    ]);
    expect(parseHp(hp({ ksps: [{ description: 'no headline' }] })).ok).toBe(false);
  });
});
