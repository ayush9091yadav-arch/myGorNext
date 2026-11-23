import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { BrandStore, LetterCard, OfferCard, ProductCard } from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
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

/* Ruling 418: the phone's brand store. Synthetic brands, products and figures. */

// The PDF control (expo-file-system, expo-sharing) is tested in pdf.test.ts; here it is a plain
// host element, so the Letters row this screen uses loads in node.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const ui = await import('../src/shop/ui');
const bs = await import('../src/shop/BrandStoreScreen');
const sm = await import('../src/shop/model');
const { persistableOffline: isCacheable } = await import('@mygronext/shared');

const LEAVES = new Set<unknown>([ui.Photo, ui.ProductRail, ui.UpdatedLine, ui.BackRow]);

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function' && !LEAVES.has(el.type))
    return expand((el.type as (p: object) => unknown)(el.props));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join(' ');
};

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: `7b000000-0000-4000-8000-00000000000${n}`,
  name: `Nova Book ${n}`,
  brand: 'Nova',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const offer: OfferCard = {
  id: '0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
  brand: { slug: 'nova', name: 'Nova' },
  category: 'IT',
  title: 'Festive card offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: '₹2,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
};
const letter = (n: number): LetterCard => ({
  id: `6d000000-0000-4000-8000-00000000000${n}`,
  kind: 'price_change',
  brand: 'Nova',
  brandCode: 'NOV',
  title: `Nova letter ${n}`,
  letterDate: '2026-11-20',
  validTill: null,
  older: false,
  unread: false,
});
const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'nova', name: 'Nova', code: 'NOV' },
  categories: ['IT', 'SDA'],
  total: 12,
  groups: [
    { slug: 'laptops', name: 'Laptops', count: 9, photo: null },
    { slug: 'monitors', name: 'Monitors', count: 3, photo: null },
  ],
  banner: { photo: null },
  offers: [offer],
  bestsellers: [card(1, { isBestseller: true })],
  newLaunches: [card(2, { isNew: true })],
  bundles: [card(3)],
  ...over,
});

function view(
  over: Partial<BrandStore> = {},
  opts: {
    role?: 'owner' | 'viewer';
    letters?: LetterCard[] | null;
    group?: string;
  } = {},
) {
  const nav = {
    open: vi.fn(),
    back: vi.fn(),
    backLabel: 'Shop',
    openLetter: vi.fn(),
    openLetters: vi.fn(),
  };
  const onGroup = vi.fn();
  const mark = vi.fn();
  const tree = expand(
    createElement(bs.BrandStoreView, {
      d: store(over),
      role: opts.role ?? 'owner',
      nav,
      group: opts.group,
      onGroup,
      letters: opts.letters === undefined ? null : opts.letters,
      mark,
      all: (total: number) => createElement('AllProducts', { total }),
    }) as ReactElement,
  );
  return { tree, nav, onGroup, mark };
}
const press = (tree: unknown, label: string) => {
  const el = all(tree).find(
    (e) =>
      e.props['onPress'] &&
      (e.props['accessibilityLabel'] === label ||
        // a letter row is read as "<title>, <kind>, <brand>, <date>"
        String(e.props['accessibilityLabel'] ?? '').startsWith(`${label}, `) ||
        textOf(e).trim() === label),
  );
  if (!el) throw new Error(`no ${label}`);
  (el.props['onPress'] as () => void)();
};

describe('the brand store on the phone (Ruling 418)', () => {
  it('the band, the chips and every section in order', () => {
    const { tree } = view({}, { letters: [letter(1), letter(2), letter(3), letter(4)] });
    const text = textOf(tree);
    expect(text).toContain('Brand store');
    expect(text).toContain('Nova');
    expect(text).toContain('Authorised GroNext partner brand · IT / SDA');
    const order = ['Brand offers', 'Bestsellers', 'New launches', 'Bundles', 'Letters'].map((t) =>
      text.indexOf(t),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(all(tree).filter((e) => e.type === 'AllProducts')).toHaveLength(1);
    // the latest three letters only
    expect(text).toContain('Nova letter 3');
    expect(text).not.toContain('Nova letter 4');
  });

  it('empty sections hide; a viewer sees the no-price line; letters unknown hide', () => {
    const { tree } = view(
      { offers: [], newLaunches: [], bundles: [], groups: [], total: 3 },
      { role: 'viewer' },
    );
    const text = textOf(tree);
    for (const gone of ['Brand offers', 'New launches', 'Bundles', 'Letters'])
      expect(text).not.toContain(gone);
    expect(text).toContain('Prices are not shown on this login');
    expect(text).not.toMatch(/Buy for/);
  });

  it('chips narrow the store and record the section; See all opens the brand list', () => {
    const { tree, onGroup, mark, nav } = view();
    press(tree, 'Monitors, 3');
    expect(onGroup).toHaveBeenCalledWith('monitors');
    expect(mark).toHaveBeenCalledWith('groups');
    const seeAll = all(tree).filter((e) => textOf(e).trim() === 'See all' && e.props['onPress']);
    // Offers, Bestsellers, New launches, Bundles
    (seeAll[1]?.props['onPress'] as () => void)();
    expect(nav.open).toHaveBeenLastCalledWith({
      name: 'products',
      query: { brand: 'nova', best: '1' },
    });
    (seeAll[0]?.props['onPress'] as () => void)();
    expect(nav.open).toHaveBeenLastCalledWith({ name: 'offers', filter: { brand: 'nova' } });
    expect(mark).toHaveBeenCalledWith('bestsellers');
    expect(mark).toHaveBeenCalledWith('offers');
  });

  it('letters: a row opens the letter, See all the list on the brand', () => {
    const { tree, nav } = view({}, { letters: [letter(1)] });
    press(tree, 'Nova letter 1');
    expect(nav.openLetter).toHaveBeenCalledWith(letter(1).id);
    const seeAll = all(tree).filter((e) => textOf(e).trim() === 'See all' && e.props['onPress']);
    (seeAll.at(-1)?.props['onPress'] as () => void)();
    expect(nav.openLetters).toHaveBeenCalledWith('NOV');
  });

  it('the route, the Back label, the store read offline', () => {
    expect(sm.backLabel({ name: 'brand', slug: 'nova', title: 'Nova' }, 'shop')).toBe('Nova store');
    expect(sm.backLabel({ name: 'brand', slug: 'dell-commercial' }, 'shop')).toBe(
      'Dell commercial store',
    );
    expect(sm.push([sm.SHOP_ROOT], { name: 'brand', slug: 'nova' })).toHaveLength(2);
    expect(bs.brandStoreQueryPath('nova')).toBe('/catalogue/brands/nova');
    expect(bs.brandStoreQueryPath('nova', 'monitors')).toBe(
      '/catalogue/brands/nova?group=monitors',
    );
    expect(isCacheable('/catalogue/brands/nova')).toBe(true);
    expect(isCacheable('/catalogue/brands/nova?group=monitors')).toBe(true);
  });
});
