import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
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

const RN = await import('react-native');
const ps = await import('../src/shop/ProductScreen');

/** Ruling 426 on the phone: Share on the product page, the product only. */
const ID = '7c0a3b9e-1d2f-4a5b-8c6d-0e1f2a3b4c5d';
const p = {
  id: ID,
  name: 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd)',
  brand: 'Nimbus',
  model: '15-AB12',
  specLine: 'Core 3 · 8 GB · 512 GB · 15.6"',
  warranty: '1 Year',
  price: { amountInclGst: '64000.00', from: '2026-11-01' },
  offers: [{ id: 'o1', headline: 'Cashback ₹3,000' }],
  offerCount: 1,
};

describe('share a product (Ruling 426, phone)', () => {
  it('the button: 44 pt, labelled, opens the share sheet with the product only', async () => {
    const el = ps.ShareProductButton({ p }) as ReactElement<Record<string, unknown>>;
    expect(el.props['accessibilityLabel']).toBe(`Share ${p.name}`);
    expect(el.props['accessibilityRole']).toBe('button');
    const st = el.props['style'] as { width: number; height: number };
    expect(Math.min(st.width, st.height)).toBeGreaterThanOrEqual(44);
    const share = vi.mocked(RN.Share.share);
    share.mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await ps.shareProduct(p);
    const arg = share.mock.calls[0]?.[0] as { title: string; message: string };
    expect(arg.title).toBe(p.name);
    expect(arg.message.split('\n')).toEqual([
      p.name,
      'Nimbus',
      'Core 3 · 8 GB · 512 GB · 15.6"',
      'Warranty: 1 Year',
      `https://my.gronext.in/#product/${ID}`,
    ]);
    expect(arg.message).not.toMatch(/₹|64,?000|price|offer|cashback|stock|credit/i);
  });

  it('a sheet that does not open is no error', async () => {
    vi.mocked(RN.Share.share).mockRejectedValueOnce(new Error('no sheet'));
    await expect(ps.shareProduct(p)).resolves.toBeUndefined();
  });

  it('sits at the right of the Back row on the product screen', () => {
    const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    expect(src).toMatch(
      /<BackRow[^>]*\/>\s*<\/View>\s*\{\/\*[^*]*\*\/\}\s*\{p && <ShareProductButton p=\{p\} \/>\}/,
    );
  });
});
