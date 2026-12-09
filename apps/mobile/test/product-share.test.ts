import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flatten, rnMock } from './rn-shim';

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

  it('sits on the photo (top right), not in the Back row; Back reads "Back to …"', () => {
    const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    expect(src).not.toMatch(/topRow/);
    expect(src).toMatch(
      /<Gallery p=\{p\} \/>\s*<View style=\{p_\.shareOn\}>\s*\{!brand && \(?\s*<ShareProductButton p=\{p\} onPress=\{\(\) => setSharing\(true\)\} \/>/,
    );
    expect(src).toMatch(/<BackRow label=\{nav\.backLabel\} onPress=\{nav\.back\} spelled \/>/);
  });
});
