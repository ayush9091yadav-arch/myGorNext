import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { HeroCard, HomeBanner } from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';

// Ruling 419 on the phone: shortcuts, banners and the cards over their foot. Synthetic data only.
vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  Animated: { View: 'Animated.View', Value: class {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove() {} }),
  },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  PixelRatio: { get: () => 3 },
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
  Rect: 'Rect',
  Ellipse: 'Ellipse',
  Path: 'Path',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('../src/api/client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  ApiError: class extends Error {},
  PORTAL_ORIGIN: 'https://my.gronext.in',
  apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
}));

const hero = await import('../src/home/Hero');
const hh = await import('../src/home/HomeHero');
const shopUi = await import('../src/shop/ui');
const bl = await import('../src/shop/BrandLogo');
const { hero: tokens, t } = await import('@mygronext/ui');

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
const LEAVES = new Set<unknown>([
  shopUi.Photo,
  shopUi.ClampedName,
  shopUi.SpecText,
  bl.ArtPicture,
  hero.HeroArtImage,
]);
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
const links = (tree: unknown) => all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();

const PH = (n: number) => `9a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PID = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const banner = (n: number, over: Partial<HomeBanner> = {}): HomeBanner => ({
  id: n === 1 ? 'offer-nimbus' : 'new',
  source: 'auto',
  headline: n === 1 ? 'Nimbus customer offers' : 'New launches',
  sub: n === 1 ? '2 offers live · till 14 Dec' : null,
  brand: n === 1 ? 'Nimbus' : null,
  photo: { id: PH(n) },
  image: null,
  target: n === 1 ? { type: 'offers', brand: 'nimbus' } : { type: 'new' },
  ...over,
});

describe('rich Home on the phone (Ruling 419)', () => {
  it('shortcut row: round tiles with labels, a photo where one fits, 44 pt or more', () => {
    const onOpen = vi.fn();
    const tree = render(hero.ShortcutRowView, {
      tiles: [
        { key: 'offers', label: 'Customer offers', photo: PH(1) },
        { key: 'outstanding', label: 'Total Receivable', photo: null },
      ],
      onOpen,
    });
    const tiles = links(tree);
    expect(tiles.map((x) => x.props['accessibilityLabel'])).toEqual([
      'Customer offers',
      'Total Receivable',
    ]);
    for (const x of tiles)
      expect(flatten(x.props['style'] as never)['minHeight'] ?? 64).toBeGreaterThanOrEqual(44);
    press(tiles[1]);
    expect(onOpen).toHaveBeenCalledWith('outstanding');
    expect(render(hero.ShortcutRowView, { tiles: [], onOpen })).toBeNull();
  });

  it('owner 27-11 (second look): 48 pt circles, all one calm grey; labels on one line; then the brands on white', () => {
    const onBrand = vi.fn();
    const tree = render(hero.ShortcutRowView, {
      tiles: [
        { key: 'offers', label: 'Customer offers', photo: null },
        { key: 'orders', label: 'Orders', photo: null },
      ],
      onOpen: vi.fn(),
      brands: [{ slug: 'nimbus', name: 'Nimbus' }],
      onBrand,
    });
    const circles = all(tree).filter(
      (e) => e.type === 'View' && flatten(e.props['style'] as never)['borderRadius'] === 24,
    );
    expect(circles.map((c) => flatten(c.props['style'] as never)['backgroundColor'])).toEqual([
      '#F0F2F2',
      '#F0F2F2',
      t.cardBg,
    ]);
    expect(flatten(circles[0]!.props['style'] as never)['width']).toBe(48);
    const labels = all(tree).filter(
      (e) => e.type === 'Text' && flatten(e.props['style'] as never)['fontSize'] === 12,
    );
    expect(labels.map((e) => e.props['numberOfLines'])).toEqual([1, 1, 1]);
    press(links(tree).find((e) => e.props['accessibilityLabel'] === 'Nimbus store'));
    expect(onBrand).toHaveBeenCalledWith({ slug: 'nimbus', name: 'Nimbus' });
    // no brand circles without a way to open them
    expect(
      links(
        render(hero.ShortcutRowView, {
          tiles: [],
          onOpen: vi.fn(),
          brands: [{ slug: 'x', name: 'X' }],
        }),
      ),
    ).toHaveLength(0);
    // Ruling 433 (point 80): every shortcut is an icon, Buy again the repeat arrows (Home preview
    // 11-12-2026: the row is off Home; its places stay on Home's sections, Shop and You)
    expect('shortcutPhotos' in hh).toBe(false);
    expect(hero.SHORTCUT_ICON.bought).toBe('repeat');
  });

  it('banner: every slide a link in one row, the words, no dots; never a price', () => {
    const onOpen = vi.fn();
    const onDot = vi.fn();
    const tree = render(hero.BannerView, {
      banners: [banner(1), banner(2)],
      index: 0,
      width: 390,
      onOpen,
      onDot,
    });
    // both slides and the first again at the end (the wrap moves forward)
    const ls = links(tree);
    expect(ls).toHaveLength(3);
    expect(ls[0]?.props['accessibilityLabel']).toBe(
      'Nimbus customer offers. 2 offers live · till 14 Dec. Slide 1 of 2.',
    );
    expect(ls[2]?.props['importantForAccessibility']).toBe('no-hide-descendants');
    const text = textOf(tree);
    expect(text).not.toMatch(/₹|buy for/i);
    const dots = all(tree).filter(
      (e) => e.type === 'View' && flatten(e.props['style'] as never)['height'] === 6,
    );
    // owner 27-11-2026: no dots on the banner
    expect(dots).toHaveLength(0);
    // a screen reader steps with increment
    (ls[0]?.props['onAccessibilityAction'] as (e: object) => void)({
      nativeEvent: { actionName: 'increment' },
    });
    expect(onDot).toHaveBeenCalledWith(1);
    press(ls[0]);
    expect(onOpen).toHaveBeenCalledWith(banner(1));
  });

  it('Ruling 433 (option A): products stand on a light stage, scaled by width; quiet offers button', () => {
    const prod = (n: number, w: number, h: number) => ({
      id: PID(60 + n),
      code: `I${n}`,
      brand: 'Nimbus',
      name: `Synthetic product ${n}`,
      image: `/catalogue/hero-art/I${n}?v=00ff`,
      width: w,
      height: h,
    });
    const face = render(hero.BannerFace, {
      b: banner(2, {
        eyebrow: 'Just added',
        sub: '3 added in the last 60 days',
        stage: 'new',
        cta: 'See all 3',
        products: [
          prod(1, 1600, 1200),
          prod(2, 1600, 1100),
          prod(3, 1600, 1000),
          prod(4, 1600, 900),
        ],
      }),
      tone: 0,
      width: 430,
      height: 353,
    });
    // the stage: the shared colours, a highlight and the fade into the page
    const stops = all(face).filter((e) => e.type === 'Stop');
    expect(stops.map((e) => e.props['stopColor'])).toContain('#D6F1EA');
    expect(stops.map((e) => e.props['stopColor'])).toContain(t.pageBg);
    expect(textOf(face)).toContain('JUST ADDED');
    expect(textOf(face)).toContain('See all 3');
    // three products at most on a phone, as floors (ellipses) and cut-outs, scaled by 430 / 390
    expect(all(face).filter((e) => e.type === 'Ellipse')).toHaveLength(3);
    const imgs = all(face).filter((e) => e.type === hero.HeroArtImage);
    expect(imgs.map((e) => (e.props['p'] as { code: string }).code)).toEqual(['I1', 'I2', 'I3']);
    const head = all(face).find((e) => e.type === 'Text' && textOf(e) === 'New launches');
    expect(flatten(head?.props['style'] as never)['fontSize']).toBeCloseTo(24 * (430 / 390));
    expect(all(face).some((e) => e.type === shopUi.Photo)).toBe(false);
    // customer offers: the white button
    const offers = render(hero.BannerFace, {
      b: banner(1, { stage: 'offers', products: [prod(5, 1600, 1000), prod(6, 1600, 1000)] }),
      tone: 1,
      width: 390,
      height: 320,
    });
    const cta = all(offers).find(
      (e) => e.type === 'View' && flatten(e.props['style'] as never)['borderRadius'] === 999,
    );
    expect(flatten(cta?.props['style'] as never)['backgroundColor']).toBe(t.btnSecondary);
    // an older answer (no products): its one photo on a white plate
    const old = render(hero.BannerFace, { b: banner(2), tone: 2, width: 390, height: 320 });
    expect(all(old).some((e) => e.type === shopUi.Photo)).toBe(true);
  });

  it('cards: one per kind with data, in order; no offers card (review P0 point 4)', () => {
    const cards: HeroCard[] = [
      { key: 'deliveries', title: 'Deliveries', awaiting: 3, out: 0, lastDispatched: '2026-11-21' },
      { key: 'due', title: 'Amount due', dueThisWeek: '2000.00', overdue: '1200.00' },
      {
        key: 'wish',
        title: 'Wish List',
        count: 2,
        first: { id: PID(9), name: 'Nimbus Fan 9', photo: { id: PH(9) } },
      },
    ] as HeroCard[];
    const onOpen = vi.fn();
    const tree = render(hero.HeroCardsView, { cards, onOpen });
    expect(links(tree).map((x) => x.props['accessibilityLabel'])).toEqual([
      'Deliveries: 3 awaiting delivery',
      // H6 (UX review 09-12-2026): the figures the card shows
      'Amount due: ₹1,200 overdue, ₹800 due in 7 days',
      'Wish List: 2 products',
    ]);
    const text = textOf(tree);
    expect(text).toContain('21 NovLast dispatched');
    // Ruling 92: never a day goods will come.
    expect(text).not.toMatch(/expected|arriv|eta\b/i);
    expect(text).not.toContain('Offers for you');
    press(links(tree)[2]);
    expect(onOpen).toHaveBeenCalledWith(cards[2]);
    expect(render(hero.HeroCardsView, { cards: [], onOpen })).toBeNull();
  });

  it('owner 27-11: Buy again as one large photo and a teal name; Your orders with its items', () => {
    const p = (n: number) => ({
      id: PID(20 + n),
      name: `Nimbus Laptop ${n}`,
      brand: 'Nimbus',
      model: null,
      photo: { id: PH(20 + n) },
    });
    const four = [1, 2, 3, 4].map(p);
    const cards = [
      { key: 'buyAgain', title: 'Buy again', product: four[0], grid: four },
      { key: 'orders', title: 'Your orders', waiting: 1, photos: [{ id: PH(1) }, { id: PH(2) }] },
    ] as unknown as HeroCard[];
    const tree = render(hero.HeroCardsView, { cards, onOpen: vi.fn() });
    const photos = all(tree).filter((e) => e.type === shopUi.Photo);
    expect(photos.map((e) => e.props['id'])).toEqual([four[0]!.photo.id, PH(1), PH(2)]);
    expect(textOf(tree)).toContain('Nimbus Laptop 1');
    expect(textOf(tree)).not.toMatch(/₹/);
    const name = all(tree).find((e) => e.type === shopUi.ClampedName);
    expect(name?.props['lines']).toBe(2);
    expect(flatten(name?.props['style'] as never)['color']).toBe('#007185');
  });

  it('every banner target opens the right Shop screen', () => {
    const id = PID(5);
    expect(hh.bannerRoute({ type: 'offer', id })).toEqual({ name: 'offer', id });
    expect(hh.bannerRoute({ type: 'offers', brand: 'nimbus' })).toEqual({
      name: 'offers',
      filter: { brand: 'nimbus' },
    });
    expect(hh.bannerRoute({ type: 'brand', slug: 'nimbus' })).toEqual({
      name: 'products',
      query: { brand: 'nimbus' },
    });
    expect(hh.bannerRoute({ type: 'category', code: 'SDA' })).toEqual({
      name: 'products',
      query: { category: 'SDA' },
    });
    expect(hh.bannerRoute({ type: 'product', id })).toEqual({ name: 'product', id });
    expect(hh.bannerRoute({ type: 'bundles' })).toEqual({
      name: 'products',
      query: { has: 'bundle' },
    });
    expect(hh.bannerRoute({ type: 'new' })).toEqual({ name: 'products', query: { new: '1' } });
  });

  it('on Home first, before the rails; colours from tokens; the foot fades into the page', () => {
    const home = readFileSync(join(import.meta.dirname, '../src/account/HomeScreen.tsx'), 'utf8');
    expect(home.indexOf('<HomeHero')).toBeLessThan(home.indexOf('<CatalogueRails'));
    const src = readFileSync(join(import.meta.dirname, '../src/home/Hero.tsx'), 'utf8');
    expect(src).not.toMatch(/['"]#[0-9a-f]{3,8}['"]|rgba?\(/i);
    expect(tokens.fade).toBe(t.pageBg);
    const wrap = readFileSync(join(import.meta.dirname, '../src/home/HomeHero.tsx'), 'utf8');
    expect(wrap).toMatch(/recordUsage\('banner_view'/);
    expect(wrap).toMatch(/recordUsage\('banner_click'/);
  });
});

describe('the banner without cards over its foot (a brand login)', () => {
  it('is BANNER_BARE_CUT shorter at 390 pt, scaled with the art; with cards it is the shared ratio', () => {
    expect(hero.bannerHeight(390)).toBe(320);
    expect(hero.bannerHeight(390, true)).toBe(320 - hero.BANNER_BARE_CUT);
    expect(hero.bannerHeight(780, true)).toBe(640 - 2 * hero.BANNER_BARE_CUT);
    expect(hero.bannerCut(390)).toBe(0);
  });
});

describe('Home sections without tints, one product tile (owner 11-12-2026)', () => {
  const read = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
  it('no tinted section box anywhere: Sheet has no tint, the tokens have no tints', async () => {
    expect(read('account/ui.tsx')).not.toMatch(/tint\??:|sheetTint/);
    expect(read('shop/HomeRails.tsx')).not.toMatch(/RAIL_TINT|tints\./);
    const { homeHero } = await import('@mygronext/ui');
    expect(Object.keys(homeHero)).not.toContain('tints');
  });
  it('every Home product row is the one Home tile; Buy again keeps the existing one-unit add', () => {
    const rails = read('shop/HomeRails.tsx');
    expect(rails).not.toMatch(/LaunchRail|launchPhoto/);
    expect(rails).toMatch(/<ProductRail\s+home\s+addable=\{rail\.id === 'buy-again'\}/);
    const ui = read('shop/ui.tsx');
    // the photo straight on the white card, the row clipped at the card's own edge
    expect(ui).toMatch(
      /<PhotoOnWhite\.Provider value>[\s\S]{0,80}<WholePrice\.Provider value>\s*<CompactTile\.Provider value>\s*<ScrollView[\s\S]{0,120}style=\{row\.scroll\}/,
    );
    expect(ui).toMatch(/<QuickAdd productId=\{p\.id\}/);
    expect(read('shop/RecentRows.tsx')).toMatch(/<ProductRail\s+home/);
  });
});
