import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  BrandStore,
  OfferCard,
  ShowcaseSection,
  ShowcaseSlide,
  StoreShowcase,
} from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Modal: 'Modal',
  Share: { share: vi.fn(async () => ({ action: 'sharedAction' })) },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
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
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));
// The logo files ship with the API (apps/api/brand-art); here HP's and its Victus line's exist.
vi.mock('@mygronext/shared', async (orig) => {
  const real = await orig<typeof import('@mygronext/shared')>();
  return {
    ...real,
    BRAND_LOGOS: ['hp', 'hp-victus'],
    LOGO_FACTS: { hp: { aspect: 1, onDark: false }, 'hp-victus': { aspect: 4.2, onDark: true } },
  };
});

/* Ruling 440: the phone's brand store header and its pictures (catalogue photos and the official
   logo only). Synthetic products and figures; HP's real kit. The API still sends the brand art
   (slides and bands) for older apps; this app shows none of it. */

const ui = await import('../src/shop/ui');
const ord = await import('../src/ordering/ui');
const bs = await import('../src/shop/BrandStoreScreen');
const bl = await import('../src/shop/BrandLogo');

const LEAVES = new Set<unknown>([
  ui.Photo,
  ui.ClampedName, // review P1 point 43: the offer card's word clamps (hooks)
  ui.ProductRail,
  ui.UpdatedLine,
  ui.BackRow,
  ord.QuickAdd,
  bl.ArtPicture,
  bs.ArtOr,
  ui.ProductGrid,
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
  return parts.join(' ');
};
const flat = (st: unknown) => flatten(st as never);

const PHOTO = { id: '7b000000-0000-4000-8000-0000000000aa' };
const art = {
  wide: '/catalogue/brand-art/hp-laptop-1-1600.webp',
  narrow: '/catalogue/brand-art/hp-laptop-1-800.webp',
  wideJpg: '/catalogue/brand-art/hp-laptop-1-1600.jpg',
  narrowJpg: '/catalogue/brand-art/hp-laptop-1-800.jpg',
  w: 1600,
  h: 900,
  focal: 'center' as const,
  hasText: false,
  textSide: null,
  alt: 'A woman working on a silver HP laptop on a bench',
};
const laptops: ShowcaseSection = {
  key: 'cat-laptop',
  kind: 'category',
  title: 'Laptops',
  tagline: '21 models · 8 to 24 GB RAM',
  line: null,
  color: '#024AD8',
  image: art,
  photos: [PHOTO],
  groups: ['laptop'],
  products: [],
  total: 21,
  target: { type: 'groups', slugs: ['laptop'] },
};
const victus: ShowcaseSection = {
  key: 'line-hp-victus',
  kind: 'line',
  title: 'HP Victus',
  tagline: '5 models · 12 to 24 GB RAM',
  line: 'hp-victus',
  color: '#101010',
  image: null,
  photos: [PHOTO],
  groups: ['laptop'],
  products: [],
  total: 5,
  target: { type: 'line', query: 'victus' },
};
const aio: ShowcaseSection = {
  ...laptops,
  key: 'cat-aio',
  title: 'All-in-ones',
  image: null,
  groups: ['aio'],
  products: [],
  total: 5,
  target: { type: 'groups', slugs: ['aio'] },
};
const slide = (over: Partial<ShowcaseSlide> = {}): ShowcaseSlide => ({
  id: 'art-hp-hero-1',
  headline: 'HP laptops',
  sub: '21 models · 8 to 24 GB RAM',
  image: art,
  photos: [],
  target: { type: 'groups', slugs: ['laptop'] },
  ...over,
});
const showcase = (over: Partial<StoreShowcase> = {}): StoreShowcase => ({
  kit: 'hp',
  logo: null,
  slides: [slide()],
  sections: [laptops, victus, aio],
  ...over,
});
const offer: OfferCard = {
  id: '0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
  brand: { slug: 'hp', name: 'HP' },
  category: 'IT',
  title: 'Festive card offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: '₹2,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
};
const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'hp', name: 'HP', code: 'B0028' },
  categories: ['IT'],
  total: 34,
  groups: [
    { slug: 'laptop', name: 'Laptop', count: 27, photo: null },
    { slug: 'aio', name: 'AIO', count: 5, photo: null },
  ],
  banner: { photo: null },
  showcase: showcase(),
  offers: [offer],
  bestsellers: [],
  newLaunches: [],
  bundles: [],
  ...over,
});

function view(
  over: Partial<BrandStore> = {},
  opts: {
    role?: 'owner' | 'viewer';
    group?: string;
    offers?: boolean;
  } = {},
) {
  const nav = { open: vi.fn(), back: vi.fn(), backLabel: 'Shop' };
  const mark = vi.fn();
  const tree = expand(
    createElement(bs.BrandStoreView, {
      d: store(over),
      role: opts.role ?? 'owner',
      nav,
      group: opts.group,
      onGroup: vi.fn(),
      letters: null,
      mark,
      search: { open: false, words: '', setOpen: vi.fn(), setWords: vi.fn() },
      offers: opts.offers ?? false,
      onOffers: vi.fn(),
      all: (total: number) => createElement('AllProducts', { total }),
    }) as ReactElement,
  );
  return { tree, nav, mark };
}
describe("the store header, as Amazon's (Ruling 440)", () => {
  // owner 27-11-2026 (photo of Amazon's HP store): "Welcome to HP" with the logo in a round slot
  it('white: the official logo in its round slot, "Welcome to HP" and the count line; no glow', () => {
    const { tree } = view();
    const text = textOf(tree);
    expect(text).toContain('Welcome to HP');
    expect(text).toContain('32 products · 2 categories');
    const logo = all(tree).find((e) => e.type === bl.ArtPicture && e.props['label'] === 'HP logo');
    expect(logo?.props['uri']).toBe('/catalogue/brand-art/logo-hp.png');
    const st = logo?.props['style'] as { width: number; height: number };
    expect(st.width).toBeLessThanOrEqual(84);
    expect(st.height).toBeLessThanOrEqual(44);
    // no gradient stage or glow anywhere but the tabs' scroll fade
    const grads = all(tree)
      .filter((e) => e.type === 'LinearGradient' || e.type === 'RadialGradient')
      .map((e) => e.props['id']);
    expect(grads.filter((id) => id !== 'bs-tabs-fade')).toEqual([]);
    // no brand-colour stripe under the tabs
    expect(
      all(tree).some(
        (e) => e.type === 'View' && flat(e.props['style'])?.['borderBottomColor'] === '#024AD8',
      ),
    ).toBe(false);
  });

  it("GroNext's override logo comes first; a viewer still sees the no-price line", () => {
    const { tree } = view(
      { showcase: showcase({ logo: 'https://cdn.gronext.in/hp.png' }) },
      { role: 'viewer' },
    );
    const logo = all(tree).find((e) => e.type === bl.ArtPicture && e.props['label'] === 'HP logo');
    expect(logo?.props['uri']).toBe('https://cdn.gronext.in/hp.png');
    expect(textOf(tree)).toContain('Prices are not shown on this login');
  });

  it('a brand without a logo file keeps its wordmark tile (text, never a picture)', () => {
    const midea = view({
      brand: { slug: 'midea', name: 'Midea', code: 'B0100' },
      showcase: showcase({ kit: 'midea', slides: [], sections: [] }),
    });
    expect(textOf(midea.tree)).toContain('Midea');
    expect(all(midea.tree).some((e) => e.type === bl.ArtPicture)).toBe(false);
  });

  it('without the demo pictures: the art slide as the hero, no "About" range; ranges as colour blocks', () => {
    const { tree } = view();
    const text = textOf(tree);
    for (const gone of ["About HP's range", 'Follow']) expect(text).not.toContain(gone);
    // the hero is the real product photos, with "See products"
    expect(text).toContain('See products');
    // owner 27-11: the ranges show as banners with real counts, lines first, each "Shop Now"
    const banners = all(tree)
      .filter((e) => String(e.props['accessibilityLabel'] ?? '').endsWith('. Shop now'))
      .map((e) => String(e.props['accessibilityLabel']));
    expect(banners.findIndex((x) => x.startsWith('HP Victus'))).toBeLessThan(
      banners.findIndex((x) => x.startsWith('Laptops')),
    );
    // v3 (owner 27-11, "like amazon"): the brand's bundled art slide (Ruling 423) is the hero's
    // picture when the demo has none of its own; nothing else is art
    const pics = all(tree).filter((e) => e.type === bl.ArtPicture || e.type === bl.FocalArt);
    expect(pics.map((e) => e.props['label'])).toEqual([
      'HP logo',
      'A woman working on a silver HP laptop on a bench',
    ]);
    expect(text).not.toContain('Festive card offer');
  });
});

describe('logos on brand tiles and offer cards', () => {
  it('a brand tile with a logo shows it on white; one without keeps its photo square', () => {
    const tiles = [
      { key: 'b-hp', label: 'HP', photo: null, open: { brand: 'hp' }, logo: 'hp' },
      { key: 'b-nova', label: 'Nova', photo: null, open: { brand: 'nova' } },
    ];
    const tree = expand(createElement(ui.TileGrid, { tiles, onOpen: vi.fn() }));
    const logos = all(tree).filter((e) => e.type === bl.ArtPicture);
    expect(logos.map((e) => e.props['label'])).toEqual(['HP logo']);
    expect(all(tree).filter((e) => e.type === ui.Photo)).toHaveLength(1);
    expect(textOf(tree)).toContain('HP');
  });

  it("an offer card shows the brand's logo in place of its name (the label still reads it)", () => {
    const tree = expand(createElement(ui.OfferTile, { o: offer, onOpen: vi.fn() }));
    expect(all(tree).some((e) => e.type === bl.ArtPicture && e.props['label'] === 'HP logo')).toBe(
      true,
    );
    const card = all(tree).find((e) => e.props['accessibilityRole'] === 'link');
    expect(String(card?.props['accessibilityLabel'])).toMatch(/^HP: /);
    expect(textOf(tree)).not.toMatch(/Buy for|net price/i);
    const other = expand(
      createElement(ui.OfferTile, {
        o: { ...offer, brand: { slug: 'nova', name: 'Nova' } },
        onOpen: vi.fn(),
      }),
    );
    expect(textOf(other)).toContain('Nova');
  });
});
