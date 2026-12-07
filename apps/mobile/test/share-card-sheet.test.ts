import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  Modal: 'Modal',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  G: 'G',
  Path: 'Path',
  Rect: 'Rect',
  Image: 'SvgImage',
  Text: 'SvgText',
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
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));

const sc = await import('../src/shop/ShareCardSheet');

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}

const p = {
  id: '7c0a3b9e-1d2f-4a5b-8c6d-0e1f2a3b4c5d',
  name: 'Toshiba 338 L Frost Free Double Door Refrigerator',
  brand: 'Toshiba',
  brandSlug: 'toshiba',
  model: 'GR-RT338WE-PMI(49)',
  warranty: '1 Year + 10 Years',
  photo: null,
} as never;
const firm = { name: 'Shree Traders', phone: '', city: 'Surat' };

describe('the customer card on the phone', () => {
  it('keeps the Share button above the Android navigation bar (owner 07-12)', () => {
    expect(sc.footPadBottom('android', 0)).toBe(14); // gesture bar hidden: the usual gap
    expect(sc.footPadBottom('android', 48)).toBe(58); // three-button bar on an older Samsung
    expect(sc.footPadBottom('ios', 0)).toBe(28);
    expect(sc.footPadBottom('ios', 34)).toBe(44);
  });

  it('reads a JPEG and a PNG size from the first bytes', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    png.set([0, 0, 3, 0x20], 16); // 800
    png.set([0, 0, 2, 0x58], 20); // 600
    expect(sc.imageSize(png)).toEqual({ w: 800, h: 600 });
    const jpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 1, 0x2c, 1, 0x90, 3, 1,
    ]);
    expect(sc.imageSize(jpg)).toEqual({ w: 400, h: 300 });
    const webp = new Uint8Array(30);
    webp.set(
      [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20],
      0,
    );
    webp.set([0x20, 0x03, 0x58, 0x02], 26); // 800 x 600
    expect(sc.imageSize(webp)).toEqual({ w: 800, h: 600 });
    expect(sc.imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('draws the firm, the phone and the city, with no price or GroNext name', () => {
    const pics = { photo: { href: 'data:image/jpeg;base64,AAAA', w: 800, h: 1000 }, logo: null };
    const layout = sc.shareCardLayout(p, firm, '9825000000', pics);
    const tree = createElement(sc.ShareCardSvg, { layout, pics });
    const el = (tree.type as (x: object) => unknown)(tree.props);
    const texts = all(el)
      .filter((e) => e.type === 'SvgText')
      .map((e) => String(e.props.children));
    expect(texts).toEqual(
      expect.arrayContaining([
        'Shree Traders',
        '+91 98250 00000',
        'Surat',
        'For more details contact',
      ]),
    );
    expect(texts.join(' ')).not.toMatch(/₹|price|GroNext/i);
    expect(all(el).filter((e) => e.type === 'SvgImage')).toHaveLength(1);
  });
});
