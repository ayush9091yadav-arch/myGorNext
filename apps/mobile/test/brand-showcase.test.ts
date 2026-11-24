import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  BrandStore,
  FeaturedCard,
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

/* Ruling 423: the phone's rich brand store. Synthetic products and figures; HP's real kit. */

const shared = await import('@mygronext/shared');
const ui = await import('../src/shop/ui');
const ord = await import('../src/ordering/ui');
const bs = await import('../src/shop/BrandStoreScreen');
const sc = await import('../src/shop/BrandShowcase');
const bl = await import('../src/shop/BrandLogo');

const LEAVES = new Set<unknown>([
  ui.Photo,
  ui.ClampedName, // review P1 point 43: the offer card's word clamps (hooks)
  ui.ProductRail,
  ui.UpdatedLine,
  ui.BackRow,
  ord.QuickAdd,
  sc.HeroCarousel,
  bl.ArtPicture,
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
const feat = (n: number, over: Partial<FeaturedCard> = {}): FeaturedCard => ({
  id: `7b000000-0000-4000-8000-00000000001${n}`,
  name: `Laptop HP 15-FD06${n}TU (I3-1315U/8Gb/512Gb Ssd/15.6" FHD/W11/Silver)`,
  title: `HP 15-FD06${n}TU`,
  specLine: 'Core i3 · 8 GB · 512 GB SSD · 15.6"',
  brand: 'HP',
  model: null,
  photo: PHOTO,
  price: { amountInclGst: '41990.00', from: null },
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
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
  products: [feat(1), feat(2), feat(3)],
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
  products: [feat(4)],
  total: 5,
  target: { type: 'line', query: 'victus' },
};
const aio: ShowcaseSection = {
  ...laptops,
  key: 'cat-aio',
  title: 'All-in-ones',
  image: null,
  groups: ['aio'],
  products: [feat(5)],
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
    addable?: boolean;
    about?: boolean;
    offers?: boolean;
  } = {},
) {
  const nav = { open: vi.fn(), back: vi.fn(), backLabel: 'Shop' };
  const mark = vi.fn();
  const onAbout = vi.fn();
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
      about: opts.about ?? true,
      offers: opts.offers ?? false,
      onAbout,
      onOffers: vi.fn(),
      addable: opts.addable ?? true,
      all: (total: number) => createElement('AllProducts', { total }),
    }) as ReactElement,
  );
  return { tree, nav, mark, onAbout };
}
const pressLabel = (tree: unknown, label: string) => {
  const el = all(tree).find((e) => e.props['onPress'] && e.props['accessibilityLabel'] === label);
  if (!el) throw new Error(`no ${label}`);
  (el.props['onPress'] as () => void)();
};

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

describe('the "Welcome to HP" header (Ruling 423)', () => {
  it('the logo, the big title, the count line and the brand-colour shape', () => {
    const { tree } = view();
    const text = textOf(tree);
    expect(text).toContain('Welcome to HP');
    expect(text).toContain('32 products · 2 categories');
    const logo = all(tree).find((e) => e.type === bl.ArtPicture && e.props['label'] === 'HP logo');
    expect(logo?.props['uri']).toBe('/catalogue/brand-art/logo-hp.png');
    // optical size: inside the 72 x 44 box
    const st = logo?.props['style'] as { width: number; height: number };
    expect(st.width).toBeLessThanOrEqual(72);
    expect(st.height).toBeLessThanOrEqual(44);
    // Ruling 433 (review point 36): the header is the lit stage only: no lifestyle photo
    const ids = all(tree)
      .filter((e) => e.type === 'LinearGradient' || e.type === 'RadialGradient')
      .map((e) => e.props['id']);
    expect(ids).toContain('bsw-glow');
    expect(ids).not.toContain('bsw-scrim');
    expect(src('shop/BrandShowcase.tsx')).not.toMatch(/stg\.art/);
    // the store bar: a 3 px rule in HP blue under the tabs
    const rule = all(tree).find(
      (e) => e.type === 'View' && flat(e.props['style'])?.['borderBottomColor'] === '#024AD8',
    );
    expect(flat(rule?.props['style'])?.['borderBottomWidth']).toBe(3);
    // the old wordmark panel is gone
    expect(text).not.toMatch(/^\s*HP\s+34 products/);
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

  it('a kit without a logo file keeps its wordmark tile; no kit keeps the old panel', () => {
    const midea = view({
      brand: { slug: 'midea', name: 'Midea', code: 'B0100' },
      showcase: showcase({ kit: 'midea', slides: [], sections: [] }),
    });
    expect(textOf(midea.tree)).toContain('Welcome to Midea');
    // no logo file: no logo picture (the stage's key visual is not one)
    expect(
      all(midea.tree).some(
        (e) => e.type === bl.ArtPicture && String(e.props['label']).includes('logo'),
      ),
    ).toBe(false);
    const nova = view({
      brand: { slug: 'nova', name: 'Nova', code: 'NOV' },
      showcase: showcase({ kit: null, slides: [], sections: [] }),
    });
    expect(textOf(nova.tree)).not.toContain('Welcome to');
    expect(textOf(nova.tree)).toContain('Nova');
  });
});

describe('the store with its showcase', () => {
  const kidsOf = (tree: unknown) => {
    const scroll = all(tree).find((e) => e.type === 'ScrollView' && e.props['stickyHeaderIndices']);
    return (scroll?.props.children as unknown[]).flat().filter(Boolean) as El[];
  };

  it('review P1 point 34: header, bar, the grid, then "About HP\'s range" (closed by default)', () => {
    const shut = view({}, { about: false });
    const kids = kidsOf(shut.tree);
    expect(textOf(kids[2])).toContain('Laptop'); // the pinned bar is still child 2
    expect(kids[3]?.type).toBe('AllProducts');
    const about = all(shut.tree).find(
      (e) => e.props['onPress'] && e.props['accessibilityLabel'] === "About HP's range",
    );
    expect(about?.props['accessibilityState']).toEqual({ expanded: false });
    expect(all(shut.tree).some((e) => e.type === sc.HeroCarousel)).toBe(false);
    expect(textOf(shut.tree)).not.toContain('Shop now');
    // the offers are on their tab only (review P1 point 35)
    expect(textOf(shut.tree)).not.toContain('Festive card offer');
    pressLabel(shut.tree, "About HP's range");
    expect(shut.onAbout).toHaveBeenCalled();
    expect(shut.mark).toHaveBeenCalledWith('showcase');
    // open: the bands under the grid; Ruling 433 (point 36): no carousel (no second picture)
    const open = kidsOf(view().tree);
    const grid = open.findIndex((k) => k.type === 'AllProducts');
    const band = open.findIndex((k) => textOf(k).includes('Shop now'));
    expect(open.some((k) => k.type === sc.HeroCarousel)).toBe(false);
    expect(grid < band).toBe(true);
    expect(textOf(view().tree)).not.toContain('Shop by category');
  });

  it('a picked group hides the slides and the bands of other groups', () => {
    const { tree } = view({}, { group: 'aio' });
    expect(all(tree).some((e) => e.type === sc.HeroCarousel)).toBe(false);
    const text = textOf(tree);
    expect(text).toContain('All-in-ones');
    expect(text).not.toContain('Laptops');
  });

  it('review P1 point 33: a band only for 4+ models; a store under 8 products has no range', () => {
    const few = { ...aio, key: 'cat-few', title: 'Monitors', total: 3, groups: ['laptop'] };
    const { tree } = view({ showcase: showcase({ sections: [laptops, few] }) });
    expect(textOf(tree)).not.toContain('Monitors');
    const small = view({
      total: 6,
      groups: [{ slug: 'laptop', name: 'Laptop', count: 6, photo: null }],
    });
    expect(all(small.tree).some((e) => e.props['accessibilityLabel'] === "About HP's range")).toBe(
      false,
    );
    expect(textOf(small.tree)).not.toContain('Shop now');
  });

  it('review P1 point 32: a band on white, the brand colour only as a 4 px left edge', () => {
    const { tree, nav, mark } = view();
    const title = all(tree).find((e) => e.type === 'Text' && e.props.children === 'Laptops');
    expect((flat(title?.props['style']) as { color: string }).color).toBe('#0F1111');
    const banners = all(tree).filter(
      (e) =>
        e.type === 'View' &&
        (flat(e.props['style']) as { borderLeftWidth?: number }).borderLeftWidth === 4,
    );
    expect(banners.length).toBe(3);
    for (const b of banners) {
      const st = flat(b.props['style']) as { backgroundColor?: string; borderLeftColor?: string };
      expect(st.backgroundColor).toBe('#FFFFFF');
    }
    expect((flat(banners[0]?.props['style']) as { borderLeftColor: string }).borderLeftColor).toBe(
      '#024AD8',
    );
    // no colour anywhere else: no view in the brand's colour, no gradient
    const coloured = all(tree).filter((e) => {
      const st = flat(e.props['style']) as { backgroundColor?: string } | undefined;
      return st?.backgroundColor === '#024AD8' || st?.backgroundColor === '#101010';
    });
    expect(coloured).toHaveLength(0);
    expect(textOf(tree)).toContain('21 models · 8 to 24 GB RAM');
    pressLabel(tree, 'Shop now: Laptops');
    expect(nav.open).toHaveBeenLastCalledWith({
      name: 'products',
      query: { brand: 'hp', group: 'laptop' },
    });
    expect(mark).toHaveBeenCalledWith('showcase');
    // two featured cards on a phone, then See all
    expect(textOf(tree)).toContain('HP 15-FD061TU');
    expect(textOf(tree)).toContain('HP 15-FD062TU');
    expect(textOf(tree)).not.toContain('HP 15-FD063TU');
    pressLabel(tree, 'See all 21: Laptops');
    expect(nav.open).toHaveBeenCalledTimes(2);
  });

  it('a line band (HP Victus) is the same white band and opens the line', () => {
    const { tree, nav } = view();
    const victusTitle = all(tree).find(
      (e) => e.type === 'Text' && e.props.children === 'HP Victus',
    );
    expect((flat(victusTitle?.props['style']) as { color: string }).color).toBe('#0F1111');
    pressLabel(tree, 'Shop now: HP Victus');
    expect(nav.open).toHaveBeenLastCalledWith({
      name: 'products',
      query: { brand: 'hp', q: 'victus' },
    });
  });

  it('a featured card: big name, spec line, price incl. GST, Add to cart; opens the product', () => {
    const { tree, nav } = view();
    const text = textOf(tree);
    expect(text).toContain('Core i3 · 8 GB · 512 GB SSD · 15.6"');
    expect(text).toContain('incl. GST');
    expect(text).not.toMatch(/Buy for|★|rating|Follow|Share/);
    const adds = all(tree).filter((e) => e.type === ord.QuickAdd);
    expect(adds.length).toBe(4); // 2 laptops, 1 Victus, 1 AIO: each card with a price
    pressLabel(tree, feat(1).name);
    expect(nav.open).toHaveBeenLastCalledWith({ name: 'product', id: feat(1).id });
  });

  it('a viewer (no price) or ordering off: no Add to cart', () => {
    const { tree } = view(
      {
        showcase: showcase({
          sections: [{ ...laptops, products: [feat(1, { price: undefined })] }],
        }),
      },
      { role: 'viewer' },
    );
    expect(all(tree).some((e) => e.type === ord.QuickAdd)).toBe(false);
    const off = view({}, { addable: false });
    expect(all(off.tree).some((e) => e.type === ord.QuickAdd)).toBe(false);
  });

  it('a designed band (no art) shows one big real product photo on the light grey, never tinted', () => {
    const { tree } = view({}, { group: 'aio' });
    expect(all(tree).filter((e) => e.type === ui.Photo).length).toBeGreaterThan(0);
    const greys = all(tree).filter(
      (e) =>
        (flat(e.props['style']) as { backgroundColor?: string } | undefined)?.backgroundColor ===
        '#F7F7F7',
    );
    expect(greys.length).toBeGreaterThan(0);
  });
});

describe('the hero slides', () => {
  const kit = shared.kitByKey('hp');
  const draw = (slides: ShowcaseSlide[], index = 0) => {
    const onOpen = vi.fn();
    const onIndex = vi.fn();
    const tree = expand(
      createElement(sc.HeroCarouselView, { slides, kit, width: 390, index, onOpen, onIndex }),
    );
    return { tree, onOpen, onIndex };
  };

  it('art without words: our headline over a scrim and a See products pill; tap opens it', () => {
    const { tree, onOpen } = draw([slide(), slide({ id: 'art-2', headline: 'HP gaming' })], 1);
    const text = textOf(tree);
    expect(text).toContain('HP laptops');
    expect(text).toContain('See products');
    const pic = all(tree).find((e) => e.type === bl.ArtPicture);
    expect(pic?.props['uri']).toBe(art.narrow);
    expect(pic?.props['label']).toBe(art.alt);
    const dots = all(tree).filter(
      (e) => e.type === 'View' && (flat(e.props['style']) as { width?: number }).width === 20,
    );
    expect(dots).toHaveLength(1);
    pressLabel(tree, 'HP gaming. See products');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'art-2' }));
  });

  it("art with the brand's own words: none of ours over it, the pill on the other side", () => {
    const { tree } = draw([
      slide({ image: { ...art, hasText: true, textSide: 'left' }, headline: 'HP laptops' }),
    ]);
    const texts = all(tree)
      .filter((e) => e.type === 'Text')
      .map((e) => textOf(e));
    expect(texts).toEqual(['See products']);
    const pill = all(tree).findLast((e) => e.type === 'View' && textOf(e) === 'See products');
    expect((flat(pill?.props['style']) as { right?: number }).right).toBe(16);
  });

  it('review P1 point 32: a designed slide: real product photos on the light grey, ink words', () => {
    const { tree } = draw([slide({ image: null, photos: [PHOTO] })]);
    expect(all(tree).filter((e) => e.type === 'Stop')).toHaveLength(0);
    const head = all(tree).find((e) => e.type === 'Text' && e.props.children === 'HP laptops');
    expect((flat(head?.props['style']) as { color: string }).color).toBe('#0F1111');
    expect(all(tree).filter((e) => e.type === ui.Photo)).toHaveLength(1);
    expect(
      all(tree).some(
        (e) => e.type === 'View' && (flat(e.props['style']) as { width?: number }).width === 20,
      ),
    ).toBe(false);
  });

  it('no slides: nothing', () => {
    expect(draw([]).tree).toBeNull();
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
