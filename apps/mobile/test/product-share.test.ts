import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flatten, rnMock } from './rn-shim';
import type { Product } from '@mygronext/shared';

const os = { OS: 'ios' as 'ios' | 'android' };
vi.mock('react-native', () => ({
  ...rnMock(),
  Platform: {
    get OS() {
      return os.OS;
    },
    select: <T>(o: { ios?: T; android?: T; default?: T }) =>
      (os.OS === 'ios' ? o.ios : o.android) ?? o.default,
  },
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Share: { share: vi.fn() },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
  Image: 'SvgImage',
  Text: 'SvgText',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));
const cached = {
  uri: 'file:///cache/pdf/Nimbus-Laptop-15-AB12.jpg' as string | null,
  asked: [] as string[],
};
vi.mock('../src/account/pdf', () => ({
  cachePhoto: vi.fn(async (path: string, name: string) => {
    cached.asked.push(`${path}|${name}`);
    return cached.uri;
  }),
}));

const RN = await import('react-native');
const ps = await import('../src/shop/ProductScreen');

/** Ruling 450 on the phone: Share sends the product's details and photo, never a link or price. */
const ID = '7c0a3b9e-1d2f-4a5b-8c6d-0e1f2a3b4c5d';
const p = {
  id: ID,
  name: 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd)',
  brand: 'Nimbus',
  model: '15-AB12',
  partNo: null,
  specLine: 'Core 3 · 8 GB · 512 GB · 15.6"',
  specs: [
    { label: 'Processor', value: 'Core 3' },
    { label: 'RAM', value: '8 GB' },
  ],
  warranty: '1 Year',
  photo: { id: 'ph-1' },
  photos: [{ id: 'ph-1' }],
  price: { amountInclGst: '64000.00', from: '2026-11-01' },
  offers: [{ id: 'o1', headline: 'Cashback ₹3,000' }],
  offerCount: 1,
};
const TITLE = 'Nimbus Laptop 15-AB12';
const TEXT = [
  `*${TITLE}*`,
  'Brand: Nimbus',
  'Model: 15-AB12',
  '• Processor: Core 3',
  '• RAM: 8 GB',
  'Warranty: 1 Year',
].join('\n');
const NO_PRICE = /₹|64,?000|price|offer|cashback|stock|credit|https?:|#product/i;

beforeEach(() => {
  vi.mocked(RN.Share.share).mockReset();
  vi.mocked(RN.Share.share).mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  cached.uri = 'file:///cache/pdf/Nimbus-Laptop-15-AB12.jpg';
  cached.asked = [];
  os.OS = 'ios';
});

describe('share a product: details and photo (Ruling 450, phone)', () => {
  it('iOS: one share sheet with the catalogue photo file and the details text', async () => {
    await ps.shareProduct(p);
    expect(cached.asked).toEqual(['/catalogue/photos/ph-1?size=full|Nimbus-Laptop-15-AB12.jpg']);
    const [content, opts] = vi.mocked(RN.Share.share).mock.calls[0]! as [
      { url?: string; message: string; title?: string },
      { subject?: string },
    ];
    expect(content).toEqual({
      url: 'file:///cache/pdf/Nimbus-Laptop-15-AB12.jpg',
      message: TEXT,
      title: TITLE,
    });
    expect(opts).toEqual({ subject: TITLE });
    expect(content.message).not.toMatch(NO_PRICE);
  });

  it('iOS, the photo cannot be fetched: the text alone', async () => {
    cached.uri = null;
    await ps.shareProduct(p);
    const [content] = vi.mocked(RN.Share.share).mock.calls[0]! as [
      { url?: string; message: string },
    ];
    expect(content.url).toBeUndefined();
    expect(content.message).toBe(TEXT);
  });

  it('Android: the text (React Native cannot attach a file there); no photo is fetched', async () => {
    os.OS = 'android';
    await ps.shareProduct(p);
    expect(cached.asked).toEqual([]);
    const [content] = vi.mocked(RN.Share.share).mock.calls[0]! as [
      { url?: string; message: string; title?: string },
    ];
    expect(content).toEqual({ message: TEXT, title: TITLE });
  });

  it('a sheet that does not open is no error', async () => {
    vi.mocked(RN.Share.share).mockRejectedValueOnce(new Error('no sheet'));
    await expect(ps.shareProduct(p)).resolves.toBeUndefined();
  });

  it('the button: 44 pt, labelled, the platform glyph, on a white disc', () => {
    const el = ps.ShareProductButton({ p }) as ReactElement<Record<string, unknown>>;
    expect(el.props['accessibilityLabel']).toBe(`Share ${TITLE}`);
    expect(el.props['accessibilityRole']).toBe('button');
    expect(el.props['accessibilityHint']).toBe('Shares the product details and photo, no price');
    const st = flatten(el.props['style'] as never) as {
      width: number;
      height: number;
      backgroundColor: string;
    };
    expect(Math.min(st.width, st.height)).toBeGreaterThanOrEqual(44);
    expect(st.backgroundColor).toBe('#fff');
    const icon = el.props['children'] as ReactElement<{ name: string }>;
    expect(icon.props.name).toBe('share');
    os.OS = 'android';
    const el2 = ps.ShareProductButton({ p }) as ReactElement<Record<string, unknown>>;
    expect((el2.props['children'] as ReactElement<{ name: string }>).props.name).toBe(
      'share-android',
    );
  });

  // product page redesign (owner 11-12-2026): one native top bar carries Back, search, share,
  // the heart and the cart; Back reads as the platform's
  it('sits in the product top bar, with Back, search, the heart and the cart', () => {
    const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    expect(src).toMatch(/<ProductTopBar\s+label=\{nav\.backLabel\}\s+onBack=\{nav\.back\}/);
    expect(src).toContain('onShare={p && !brand ? () => setSharing(true) : undefined}');
    const bars = readFileSync(join(__dirname, '../src/ordering/ProductBars.tsx'), 'utf8');
    expect(bars).toMatch(/shareIcon\(\)/);
    expect(bars).toMatch(/<WishButton productId=\{productId\} icon/);
  });
});

// Product page and search redesign (owner 11-12-2026): the pure helpers
describe('product page and search redesign helpers (owner 11-12-2026)', () => {
  const base = {
    ...p,
    group: { slug: 'laptops', name: 'Laptops' },
    specs: [],
    warranty: '',
    hp: undefined,
  } as unknown as Product;

  it('key specs: HP first, else the specs read, else the product type; then the warranty; at most 6', () => {
    expect(ps.keySpecRows({ ...base, warranty: '1 year onsite' })).toEqual([
      ['Product type', base.group.name],
      ['Warranty', '1 year onsite'],
    ]);
    const many = Array.from({ length: 9 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }));
    const rows = ps.keySpecRows({ ...base, specs: many } as unknown as Product);
    expect(rows).toHaveLength(ps.KEY_SPECS_MAX);
    expect(rows[0]).toEqual(['L0', 'V0']);
  });

  it('one grey "Model X · Part Y" line, no chips; nothing when neither is known', () => {
    expect(ps.modelPartLine({ model: 'AU-LA298A', partNo: 'AU-LA298A-1742' })).toBe(
      'Model AU-LA298A · Part AU-LA298A-1742',
    );
    expect(ps.modelPartLine({ model: '', partNo: '' })).toBeNull();
  });

  it('zoom: double tap to 2.5x and back; the pan never leaves the photo', async () => {
    const g = await import('../src/shop/ProductGallery');
    expect(g.panLimit(400, 1)).toBe(0);
    expect(g.panLimit(400, 2)).toBe(200);
    const z = g.doubleTapTarget(1, { x: 100, y: 0 }, { w: 400, h: 400 });
    expect(z.scale).toBe(g.ZOOM.doubleTap);
    expect(Math.abs(z.x)).toBeLessThanOrEqual(g.panLimit(400, z.scale));
    expect(g.doubleTapTarget(2.5, { x: 0, y: 0 }, { w: 400, h: 400 })).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });
  });

  it('the compact scheme line', async () => {
    const h = await import('../src/schemes/Hints');
    expect(h.schemeShortText({ chipText: 'Special support ₹1,000 / unit', daysLeft: 18 })).toBe(
      'Scheme: Special support ₹1,000 / unit · 18 days left',
    );
  });

  it('typing: the typed words marked at a word start, the rest plain', async () => {
    const sh = await import('../src/shop/SearchHistory');
    expect(sh.typedParts('Laptop i5 8GB', 'lapt')).toEqual([
      { text: 'Lapt', typed: true },
      { text: 'op i5 8GB', typed: false },
    ]);
    // inside a word is not a match ("top" in "Laptop")
    expect(sh.typedParts('Laptop', 'top')).toEqual([{ text: 'Laptop', typed: false }]);
    expect(sh.typedParts('Laptop', '')).toEqual([{ text: 'Laptop', typed: false }]);
  });

  it('product suggestions use the suggest read (never a recorded search), from 2 letters', async () => {
    const shared = await import('@mygronext/shared');
    expect(shared.suggestProductsPath('l')).toBeNull();
    expect(shared.suggestProductsPath(' lap  top ')).toBe(
      '/catalogue/products?q=lap%20top&suggest=1',
    );
    expect(
      shared.typedGroups('lap', [
        { slug: 'laptops', name: 'Laptops', n: 4 },
        { slug: 'monitors', name: 'Monitors', n: 2 },
      ]),
    ).toEqual([{ slug: 'laptops', label: 'Laptops' }]);
  });
});
