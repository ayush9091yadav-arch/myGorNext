import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Cart, Product } from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';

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
  Defs: 'Defs',
  RadialGradient: 'RadialGradient',
  LinearGradient: 'LinearGradient',
  Stop: 'Stop',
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
// HP's logo file ships with the API; here it exists.
vi.mock('@mygronext/shared', async (orig) => {
  const real = await orig<typeof import('@mygronext/shared')>();
  return { ...real, BRAND_LOGOS: ['hp'], LOGO_FACTS: { hp: { aspect: 1, onDark: false } } };
});

/* Ruling 429 (Showroom Phase 3) on the phone: the category band, the product's store link and
   price card, the cart's pinned subtotal, the empty states. Synthetic products and figures. */

const ui = await import('../src/shop/ui');
const bl = await import('../src/shop/BrandLogo');
const cb = await import('../src/shop/CategoryBand');
const es = await import('../src/ui/EmptyState');
const ps = await import('../src/shop/ProductScreen');
const cs = await import('../src/ordering/CartScreen');
const oui = await import('../src/ordering/ui');

const LEAVES = new Set<unknown>([
  ui.Photo,
  ui.ClampedName,
  ui.SpecText,
  bl.ArtPicture,
  oui.Stepper,
  oui.Btn,
]);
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
const flat = (st: unknown) =>
  flatten((typeof st === 'function' ? st({ pressed: false }) : st) as never) as
    Record<string, unknown> | undefined;
const bg = (e: El | undefined) => flat(e?.props['style'])?.['backgroundColor'];

const ID = '7b000000-0000-4000-8000-000000000001';

describe('the category band (review P1 point 28)', () => {
  const band = (code: 'IT' | 'SDA') =>
    render(cb.CategoryBand, {
      code,
      name: code === 'IT' ? 'IT' : 'Small domestic appliances',
      counts: '56 products · 4 brands',
      seeAll: 'See all 56 products',
      onSeeAll: vi.fn(),
      width: 260,
    }) as El;

  it('one light band for every category: white, ink title at 22, the counts, a yellow See all', () => {
    for (const code of ['IT', 'SDA'] as const) {
      const t = band(code);
      expect(bg(t), code).toBe('#FFFFFF');
      expect(
        all(t).filter((e) => e.type === 'Stop'),
        code,
      ).toHaveLength(0);
      expect(textOf(t)).toContain('56 products · 4 brands');
      const go = all(t).find((e) => e.props['accessibilityLabel'] === 'See all 56 products');
      expect(bg(go)).toBe('#F49A0F');
      const title = all(t).find((e) => e.props['accessibilityRole'] === 'header');
      expect(flat(title?.props['style'])?.['color']).not.toBe('#FFFFFF');
      expect(flat(title?.props['style'])?.['fontSize']).toBe(22);
    }
  });
});

describe('empty states (Ruling 429)', () => {
  it('an icon in a tinted circle, the headline, one line, one yellow button', () => {
    const go = vi.fn();
    const t = render(es.EmptyState, { kind: 'wishlist', onGo: go });
    expect(textOf(t)).toContain('Your Wish List is empty.');
    expect(textOf(t)).toContain('Tap the heart on a product to keep it here for later.');
    const circle = all(t).find((e) => flat(e.props['style'])?.['width'] === 96);
    expect(bg(circle)).toBe('#FFF4CC');
    const btn = all(t).find((e) => e.props['accessibilityRole'] === 'button')!;
    expect(textOf(btn)).toBe('Go to Shop');
    (btn.props['onPress'] as () => void)();
    expect(go).toHaveBeenCalled();
  });

  it('no place to go: no button', () => {
    const t = render(es.EmptyState, { kind: 'cart' });
    expect(all(t).some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
  });
});

const product = (over: Partial<Product> = {}): Product =>
  ({
    id: ID,
    name: 'HP 15-FD0001TU (Core i3/8Gb/512Gb Ssd/15.6")',
    brand: 'HP',
    brandSlug: 'hp',
    model: '15-FD0001TU',
    photo: null,
    isNew: false,
    isBestseller: false,
    offerCount: 0,
    specLine: null,
    price: { amountInclGst: '54990.00', from: '2026-11-01' },
    partNo: '',
    warranty: '',
    category: 'IT',
    group: { slug: 'laptop', name: 'Laptop' },
    photos: [],
    offers: [],
    ...over,
  }) as Product;

describe('the product page (Ruling 429)', () => {
  // product page redesign (owner 11-12-2026): a small ink link over the title, no logo or block
  it('Visit the HP store: a plain small ink link over the title', () => {
    const t = render(ps.ProductView, { p: product(), role: 'owner', onOpen: vi.fn() });
    const link = all(t).find(
      (e) => e.props['accessibilityLabel'] === 'Visit the GroNext HP store',
    )!;
    expect(flat(link.props['style'])?.['borderLeftWidth']).toBeUndefined();
    expect(all(link).some((e) => e.type === bl.ArtPicture)).toBe(false);
  });

  it('a brand without a kit: no block, no logo chip', () => {
    const t = render(ps.ProductView, {
      p: product({ brand: 'Nova', brandSlug: 'nova' }),
      role: 'owner',
      onOpen: vi.fn(),
    });
    const link = all(t).find(
      (e) => e.props['accessibilityLabel'] === 'Visit the GroNext Nova store',
    )!;
    expect(flat(link.props['style'])?.['borderLeftWidth']).toBeUndefined();
    expect(all(link).some((e) => e.type === bl.ArtPicture)).toBe(false);
  });

  it('the price sits on a floating white card', () => {
    const t = render(ps.ProductView, { p: product(), role: 'owner', onOpen: vi.fn() });
    const price = all(t).find((e) => e.props['accessibilityLabel'] === 'Price')!;
    const card = all(t).find(
      (e) => all(e).includes(price) && flat(e.props['style'])?.['shadowOpacity'] !== undefined,
    );
    expect(bg(card)).toBe('#FFFFFF');
  });
});

const cart = (over: Partial<Cart> = {}): Cart =>
  ({
    lines: [
      {
        id: '1b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
        product: {
          id: ID,
          name: 'Nova Book 14',
          brand: 'Nova',
          model: 'NB14',
          category: 'IT',
          photo: null,
        },
        units: 2,
        unitPriceInclGst: '54990.00',
        lineTotalInclGst: '109980.00',
        priceWas: null,
        bundle: null,
        problem: null,
      },
    ],
    units: 2,
    totalInclGst: '109980.00',
    ready: true,
    saved: [],
    ...over,
  }) as Cart;

describe('the cart (Ruling 429)', () => {
  const base = {
    busy: false,
    error: '',
    onUnits: vi.fn(),
    onRemove: vi.fn(),
    onReview: vi.fn(),
    onOrders: vi.fn(),
    onSave: vi.fn(),
  };

  // cart redesign (owner 11-12-2026): one plain summary section (no floating card); the screen
  // draws "Place order" in its fixed bar over the tab bar
  it('the subtotal is one plain section (no shadow); its place is still known', () => {
    const { blocks, sticky } = cs.cartBlocks({ ...base, cart: cart(), barOutside: true });
    expect(sticky).toBe(1);
    const sub = expand(blocks[1]) as El;
    expect(textOf(sub)).toContain('Subtotal (2 items)');
    expect(textOf(sub)).not.toContain('Place order');
    const card = all(sub).find((e) => e.props['accessibilityLabel'] === 'Cart total');
    expect(flat(card?.props['style'])?.['shadowOpacity']).toBeUndefined();
  });

  it('the fixed bar: the total incl. GST with the units, and Place order', () => {
    const onPress = vi.fn();
    const bar = render(cs.PlaceOrderBarView, {
      units: 3,
      total: '106490.00',
      disabled: false,
      onPress,
      under: 80,
    });
    expect(textOf(bar)).toContain('incl. GST · 3 units');
    expect(all(bar).some((e) => e.type === oui.Btn && e.props['label'] === 'Place order')).toBe(
      true,
    );
    expect(flat((bar as El).props['style'])?.['paddingBottom']).toBe(88);
  });

  it('Save for later and Delete are quiet 13 pt ink links with a 44 pt target; the photo is 76 (owner 12-12-2026: a shorter cart line)', () => {
    const t = render(cs.CartView, { ...base, cart: cart() });
    const del = all(t).find((e) => e.props['accessibilityLabel'] === 'Delete Nova Book 14')!;
    const label = all(del).find((e) => e.type === 'Text')!;
    expect(flat(label.props['style'])?.['fontSize']).toBe(13);
    const style = del.props['style'] as (s: { pressed: boolean }) => unknown;
    const st = flat(style({ pressed: false }));
    expect(st?.['borderWidth']).toBeUndefined();
    expect(st?.['minHeight']).toBe(44);
    expect(st?.['flex']).toBeUndefined();
    const plate = all(t).find((e) => flat(e.props['style'])?.['width'] === 76);
    expect(flat(plate?.props['style'])?.['height']).toBe(76);
  });

  it('an empty cart: the empty state, its Go to Shop, nothing pinned', () => {
    const go = vi.fn();
    const { blocks, sticky } = cs.cartBlocks({
      ...base,
      cart: cart({ lines: [], units: 0 }),
      onShop: go,
    });
    expect(sticky).toBeNull();
    const t = expand(blocks);
    expect(textOf(t)).toContain('Your myGroNext Cart is empty');
    const btn = all(t).find((e) => textOf(e) === 'Go to Shop' && e.props['onPress']);
    (btn?.props['onPress'] as () => void)();
    expect(go).toHaveBeenCalled();
  });
});

describe('a shorter cart line (owner 12-12-2026: "The cart size is very big")', () => {
  it('the controls are one row under the photo and text; the model shows only when the name lacks it', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'ordering', 'CartScreen.tsx'), 'utf8');
    expect(src).toMatch(/lineTop: \{ flexDirection: 'row', gap: 12 \}/);
    expect(src).toMatch(/!l\.product\.name\.toLowerCase\(\)\.includes\(model\.toLowerCase\(\)\)/);
  });
});
