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
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
  Rect: 'Rect',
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
const LEAVES = new Set<unknown>([shopUi.Photo, shopUi.ClampedName, shopUi.SpecText, bl.ArtPicture]);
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
const product = (n: number, price = true) => ({
  id: PID(n),
  name: `Nimbus Pad ${n}`,
  brand: 'Nimbus',
  model: `NP-${n}`,
  photo: { id: PH(n) },
  ...(price && { price: { amountInclGst: '24990.00', from: '2026-11-01' } }),
  isNew: false,
  isBestseller: false,
  isBack: false,
  bundle: null,
  offerCount: 1,
});

describe('rich Home on the phone (Ruling 419)', () => {
  it('shortcut row: round tiles with labels, a photo where one fits, 44 pt or more', () => {
    const onOpen = vi.fn();
    const tree = render(hero.ShortcutRowView, {
      tiles: [
        { key: 'offers', label: 'Brand offers', photo: PH(1) },
        { key: 'outstanding', label: 'Outstanding', photo: null },
      ],
      onOpen,
    });
    const tiles = links(tree);
    expect(tiles.map((x) => x.props['accessibilityLabel'])).toEqual([
      'Brand offers',
      'Outstanding',
    ]);
    for (const x of tiles)
      expect(flatten(x.props['style'] as never)['minHeight'] ?? 64).toBeGreaterThanOrEqual(44);
    press(tiles[1]);
    expect(onOpen).toHaveBeenCalledWith('outstanding');
    expect(render(hero.ShortcutRowView, { tiles: [], onOpen })).toBeNull();
  });

  it('Ruling 424: one neutral circle; dark icons; brand logos for Shop by brand; own photos only', () => {
    const tree = render(hero.ShortcutRowView, {
      tiles: [
        { key: 'offers', label: 'Brand offers', photo: null },
        { key: 'brands', label: 'Brands', photo: null },
      ],
      onOpen: vi.fn(),
    });
    const circles = all(tree).filter(
      (e) => e.type === 'View' && flatten(e.props['style'] as never)['borderRadius'] === 32,
    );
    expect(circles.map((c) => flatten(c.props['style'] as never)['backgroundColor'])).toEqual([
      t.photoBg,
      t.photoBg,
    ]);
    expect(JSON.stringify(Object.keys(hh.shortcutPhotos(undefined, null)).sort())).toBe(
      '["bought","wishlist"]',
    );
  });

  it('banner: headline, sub-line and brand name; dots; never a price', () => {
    const onOpen = vi.fn();
    const onDot = vi.fn();
    const tree = render(hero.BannerView, {
      banners: [banner(1), banner(2)],
      index: 0,
      width: 390,
      onOpen,
      onDot,
    });
    const [link] = links(tree);
    expect(link?.props['accessibilityLabel']).toBe(
      'Nimbus customer offers. 2 offers live · till 14 Dec',
    );
    const text = textOf(tree);
    expect(text).toContain('Nimbus');
    expect(text).not.toMatch(/₹|buy for/i);
    const dots = all(tree).filter((e) =>
      /^Banner \d of 2$/.test(String(e.props['accessibilityLabel'])),
    );
    expect(dots).toHaveLength(2);
    press(dots[1]);
    expect(onDot).toHaveBeenCalledWith(1);
    press(link);
    expect(onOpen).toHaveBeenCalledWith(banner(1));
  });

  it('Ruling 427: a key-visual stage (art on its focus point, logo chip, eyebrow) and a lit stage', () => {
    const art = {
      wide: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-1600.webp',
      narrow: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-800.webp',
      wideJpg: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-1600.jpg',
      narrowJpg: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-800.jpg',
      w: 1600,
      h: 1054,
      focal: 'center' as const,
      fx: 40,
      fy: 45,
      hasText: false,
      textSide: null,
      alt: 'ASUS TUF A16',
    };
    const kv = render(hero.BannerFace, {
      b: banner(1, { kit: 'asus', line: 'asus-tuf', art, eyebrow: 'TUF Gaming' }),
      tone: 0,
      width: 390,
      height: 320,
    });
    const pics = all(kv).filter((e) => e.type === bl.ArtPicture);
    // the key visual (cropped on its focus point: absolutely placed) and the logo on its chip
    expect(pics.map((p) => p.props['label'])).toEqual(['ASUS TUF A16', 'ASUS logo']);
    expect((pics[0]?.props['style'] as { position: string }).position).toBe('absolute');
    expect(textOf(kv)).toContain('TUF GAMING');
    expect(textOf(kv)).toContain('Shop now');
    expect(all(kv).some((e) => e.type === shopUi.Photo)).toBe(false);
    const lit = render(hero.BannerFace, {
      b: banner(2, { eyebrow: 'Just added' }),
      tone: 1,
      width: 390,
      height: 320,
    });
    expect(all(lit).some((e) => e.type === shopUi.Photo)).toBe(true);
    expect(all(lit).some((e) => e.type === bl.ArtPicture)).toBe(false);
    expect(all(lit).some((e) => e.type === 'RadialGradient')).toBe(true);
    expect(textOf(lit)).toContain('JUST ADDED');
    expect(textOf(kv) + textOf(lit)).not.toMatch(/₹|buy for|%/i);
  });

  it('cards: one per kind with data, in order; a price only when the API sent one', () => {
    const cards: HeroCard[] = [
      { key: 'offers', title: 'Offers for you', product: product(7) },
      { key: 'deliveries', title: 'Deliveries', awaiting: 3, out: 0, lastDispatched: '2026-11-21' },
      { key: 'due', title: 'Outstanding due', dueThisWeek: '2000.00', overdue: '1200.00' },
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
      'Offers for you: Nimbus Pad 7',
      'Deliveries: 3 awaiting delivery',
      'Outstanding due: ₹2,000.00 due this week',
      'Wish List: 2 products',
    ]);
    const text = textOf(tree);
    expect(text).toContain('21 NovLast dispatched');
    // Ruling 92: never a day goods will come.
    expect(text).not.toMatch(/expected|arriv|eta\b/i);
    press(links(tree)[2]);
    expect(onOpen).toHaveBeenCalledWith(cards[2]);
    const plain = render(hero.HeroCardsView, {
      cards: [{ key: 'offers', title: 'Offers for you', product: product(7, false) }],
      onOpen,
    });
    expect(textOf(plain)).not.toContain('₹');
    expect(render(hero.HeroCardsView, { cards: [], onOpen })).toBeNull();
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
