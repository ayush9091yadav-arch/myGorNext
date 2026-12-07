import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Product, ProductCard } from '@mygronext/shared';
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

const ui = await import('../src/shop/ui');
const ps = await import('../src/shop/ProductScreen');
const hpParts = await import('../src/shop/HpParts');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([ui.Photo, ui.ClampedName, ui.SpecText, ui.ProductRail]);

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
  return parts.join('');
};
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);

/** HP product content on the phone (owner 07-12-2026): beside our own data, never instead. */
const id = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAME = 'Laptop Nova 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: id(n),
  name: `Nova Book ${n}`,
  brand: 'Nova',
  model: `NB-${n}`,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const IMG = 'https://product-images.www8-hp.com/a.png';
const DOC = 'https://h20195.www2.hp.com/v2/d.pdf';
const row = (n: number) => ({ name: `Spec ${n}`, value: `Value ${n}` });
const hp = (over: Partial<NonNullable<Product['hp']>> = {}): NonNullable<Product['hp']> => ({
  sku: '9A1B2EA',
  name: 'HP 250 G10 Notebook PC',
  overview: 'A reliable everyday laptop.',
  ksps: [{ headline: 'Everyday speed', description: 'Quick start-up.' }],
  keySpecs: [],
  specGroups: [
    { group: 'Display', items: Array.from({ length: 6 }, (_, i) => row(i + 1)) },
    { group: 'Memory', items: Array.from({ length: 6 }, (_, i) => row(i + 7)) },
  ],
  inTheBox: 'Laptop, adapter',
  pictures: [{ url: IMG }],
  documents: [{ type: 'Data sheet', title: 'Datasheet', url: DOC }],
  videos: [],
  companions: [card(2, { name: 'HP Wireless Mouse' })],
  ...over,
});
const product = (over: Partial<Product> = {}): Product => ({
  ...card(1, { price: { amountInclGst: '64000.00', from: '2026-11-01' } }),
  name: NAME,
  partNo: '',
  warranty: '1 year onsite',
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  ...over,
});

describe('product page on the phone with HP content', () => {
  it('shows the overview, selling points, details, documents and Goes well with', () => {
    const tree = render(ps.ProductView, {
      p: product({ hp: hp() }),
      role: 'owner',
      onOpen: vi.fn(),
    });
    const text = textOf(tree);
    for (const x of [
      'A reliable everyday laptop.',
      'Everyday speed',
      'Quick start-up.',
      'In the box: Laptop, adapter',
      'Technical details',
      'Datasheet',
      'Goes well with',
    ])
      expect(text).toContain(x);
    const rail = all(tree).find((e) => e.type === ui.ProductRail);
    expect((rail?.props['items'] as ProductCard[]).map((c) => c.name)).toEqual([
      'HP Wireless Mouse',
    ]);
    // folded after 8 rows, the toggle says how many there are
    expect(text).toContain('Spec 8');
    expect(text).not.toContain('Spec 9');
    expect(text).toContain('Show all 12 details');
  });

  it('open: every row shows', () => {
    const text = textOf(
      render(ps.ProductView, {
        p: product({ hp: hp() }),
        role: 'owner',
        onOpen: vi.fn(),
        hpSpecsOpen: true,
      }),
    );
    expect(text).toContain('Spec 12');
    expect(text).toContain('Show fewer');
  });

  it('a document opens outside the app; a companion opens its own product', async () => {
    const open = vi.fn();
    const tree = render(ps.ProductView, { p: product({ hp: hp() }), role: 'owner', onOpen: open });
    const link = all(tree).find(
      (e) =>
        e.props['accessibilityRole'] === 'link' &&
        String(e.props['accessibilityLabel']).includes('Datasheet'),
    );
    expect(String(link?.props['accessibilityLabel'])).toContain('opens outside the app');
    expect(typeof link?.props['onPress']).toBe('function');
    const rail = all(tree).find((e) => e.type === ui.ProductRail);
    (rail?.props['onOpen'] as (id: string) => void)(id(2));
    expect(open).toHaveBeenCalledWith({ name: 'product', id: id(2) });
  });

  it('keeps our own price, warranty and name; adds nothing for an item without hp', () => {
    const withHp = textOf(
      render(ps.ProductView, { p: product({ hp: hp() }), role: 'owner', onOpen: vi.fn() }),
    );
    expect(withHp).toContain('₹64,000');
    expect(withHp).toContain('1 year onsite');
    expect(withHp).not.toContain('HP 250 G10 Notebook PC');
    const plain = textOf(render(ps.ProductView, { p: product(), role: 'owner', onOpen: vi.fn() }));
    for (const x of ['Technical details', 'Documents', 'Goes well with'])
      expect(plain).not.toContain(x);
  });

  it('HP parts render nothing when HP sent nothing for them', () => {
    const empty = hp({
      overview: undefined,
      ksps: [],
      inTheBox: undefined,
      specGroups: [],
      documents: [],
      companions: [],
    });
    for (const C of [hpParts.HpAbout, hpParts.HpSpecs, hpParts.HpDocuments, hpParts.HpGoesWith])
      expect(render(C, { hp: empty, onOpen: vi.fn() })).toBeNull();
    expect(render(hpParts.HpAbout, { hp: undefined })).toBeNull();
  });
});
