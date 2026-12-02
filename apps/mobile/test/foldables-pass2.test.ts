import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

// Ruling 484-486: the wide-only changes of the second foldables pass; a phone is as before.
let width = 390;
vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Modal: 'Modal',
  Share: { share: vi.fn() },
  useWindowDimensions: () => ({ width, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const bs = await import('../src/shop/BrandStoreScreen');
const { useReadable } = await import('../src/ui/Readable');
const { READABLE_MAX } = await import('../src/ui/layout');

interface El {
  type: unknown;
  props: { children?: unknown; style?: unknown };
}

describe('brand store offer tiles', () => {
  beforeEach(() => {
    width = 390;
  });
  const tiles = [createElement('Text', { key: 'a' }), createElement('Text', { key: 'b' })];
  it('a phone keeps the one-column list: children directly in the list View', () => {
    const out = bs.OfferGrid({ children: tiles }) as unknown as El;
    expect(out.props.children).toBe(tiles);
  });
  it('a wide window wraps each tile in a cell, two to a row', () => {
    width = 951;
    const out = bs.OfferGrid({ children: tiles }) as unknown as El;
    const cells = out.props.children as El[];
    expect(cells).toHaveLength(2);
    expect(cells[0]?.props.children).toBe(tiles[0]);
  });
});

describe('readable column of the checkout screens', () => {
  it('review and sent scrolls: unchanged on a phone and an open Duo, held to READABLE_MAX when wider', () => {
    const base = { gap: 8 };
    width = 390;
    expect(useReadable()(base)).toBe(base);
    // Ruling 491: the open Duo (669 / 871 pt of content) spans the content, no narrow bands
    width = 669;
    expect(useReadable()(base)).toBe(base);
    width = 871;
    expect(useReadable()(base)).toBe(base);
    width = 1114;
    const wide = useReadable()(base) as unknown as Record<string, unknown>[];
    expect(wide[0]).toBe(base);
    expect(wide[1]?.maxWidth).toBe(READABLE_MAX);
  });
});
