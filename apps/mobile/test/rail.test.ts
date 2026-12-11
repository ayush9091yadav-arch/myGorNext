import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { flatten, rnMock, walk } from './rn-shim';
import {
  CREASE_GAP,
  MEDIUM_FROM,
  RAIL_WIDTH,
  SHEET_MAX,
  barJustify,
  creaseRoom,
  hasRail,
  railTotal,
  railWidth,
  sheetActionMax,
} from '../src/ui/layout';

// Ruling 471: a window under 600 pt has no rail and nothing changes; from 600 pt a left rail.
const win = { width: 390, height: 844 };
vi.mock('react-native', () => ({
  ...rnMock(),
  useWindowDimensions: () => ({ ...win, scale: 3, fontScale: 1 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
}));
const inset = { top: 47, bottom: 34, left: 0, right: 0 };
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => inset }));

const { TabBar, pillSpace } = await import('../src/account/TabBar');

const phoneWidths = [320, 360, 375, 390, 412, 430, 480, 540, 599];

describe('navigation rail sizes (Ruling 471)', () => {
  it('no rail on any phone width; a rail from 600', () => {
    for (const w of phoneWidths) {
      expect(hasRail(w)).toBe(false);
      expect(railWidth(w)).toBe(0);
      expect(railTotal(w, 44)).toBe(0);
    }
    expect(hasRail(MEDIUM_FROM)).toBe(true);
    expect(railWidth(951)).toBe(RAIL_WIDTH);
    expect(RAIL_WIDTH).toBe(80);
  });

  it('the rail also covers the left safe area, never the right', () => {
    expect(railTotal(951, 0)).toBe(80);
    expect(railTotal(951, 44)).toBe(124);
  });
});

describe('crease-safe actions (Ruling 471)', () => {
  it('a bar spreads on a phone, groups at the right on a wide window', () => {
    for (const w of phoneWidths) expect(barJustify(w)).toBe('space-between');
    expect(barJustify(600)).toBe('flex-end');
    expect(barJustify(951)).toBe('flex-end');
  });

  it('a right-aligned group stays right of the window centre', () => {
    // open Duo, landscape: 951 wide, 84 pt on the right
    const room = creaseRoom(951, 84, 16);
    expect(room).toBe(Math.floor(951 / 2) - CREASE_GAP - 84 - 16);
    const left = 951 - 84 - 16 - room;
    expect(left).toBeGreaterThanOrEqual(951 / 2 + CREASE_GAP);
    // the Add to cart group (price about 130, 12, button 168) fits
    expect(130 + 12 + 168).toBeLessThanOrEqual(room);
    expect(creaseRoom(100, 200, 16)).toBe(0);
  });

  it('a centred sheet keeps its buttons in its right half', () => {
    const max = sheetActionMax(SHEET_MAX, 16);
    expect(max).toBe(296);
    // sheet right edge is (W + 640) / 2, its group starts max + 16 in from it
    for (const w of [700, 951, 1024, 1280]) {
      const right = (w + SHEET_MAX) / 2;
      expect(right - 16 - max).toBeGreaterThan(w / 2);
    }
  });
});

type Rn = ReturnType<typeof createElement>;
const bar = (current: 'home' | 'cart' = 'home') =>
  (TabBar as (p: object) => Rn)({
    tabs: ['home', 'shop', 'cart', 'account'],
    current,
    onPick: vi.fn(),
    cartUnits: 2,
  });
/** The element types of a tree, depth first: its shape without styles. */
const shape = (tree: unknown): string[] =>
  walk(tree).map((e) => `${String(e.type)}:${String(e.props['accessibilityRole'] ?? '')}`);

describe('the tab bar becomes a rail without changing its tree', () => {
  it('a phone: the floating pill bar (home hero redesign 11-12), the amber pill marker', async () => {
    win.width = 390;
    const els = walk(bar());
    const list = els.find((e) => e.props['accessibilityRole'] === 'tablist');
    const st = flatten(list?.props['style'] as never);
    // owner 11-12-2026: the pill floats over the screens, the wrapper passes touches through
    expect(st).toMatchObject({ position: 'absolute', bottom: 0, backgroundColor: 'transparent' });
    expect(list?.props['pointerEvents']).toBe('box-none');
    // the page scrollers keep the pill's room at their foot (the last item clears it)
    expect(pillSpace(34)).toBe(6 + 64 + 28 + 12);
    expect(pillSpace(0)).toBe(6 + 64 + 10 + 12);
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home).toContain(
      'setBottomInset(rail > 0 ? insets.bottom : pillFloat ? pillSpace(insets.bottom) : 0);',
    );
    const row = flatten((walk(list).at(1)?.props['style'] ?? {}) as never);
    expect(row).toMatchObject({ flexDirection: 'row', borderRadius: 32 });
    const m = flatten(els.find((e) => e.props['testID'] === 'tab-marker')?.props['style'] as never);
    expect(m).toMatchObject({ top: 6, borderRadius: 26 });
  });

  it('wide: a left rail, full height, with a 3 pt marker on the left edge', () => {
    win.width = 951;
    inset.left = 0;
    const els = walk(bar());
    const list = els.find((e) => e.props['accessibilityRole'] === 'tablist');
    const st = flatten(list?.props['style'] as never);
    expect(st).toMatchObject({
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      width: 80,
      flexDirection: 'column',
      paddingTop: 55,
      paddingBottom: 34,
    });
    const m = flatten(els.find((e) => e.props['testID'] === 'tab-marker')?.props['style'] as never);
    expect(m).toMatchObject({ left: 0, width: 3, backgroundColor: '#007185' });
    // the same four tabs, labels and badge as on a phone
    const tabs = els.filter((e) => e.props['accessibilityRole'] === 'tab');
    expect(tabs.map((x) => x.props['accessibilityLabel'])).toEqual([
      'Home',
      'Shop',
      'Cart, 2 items',
      'You',
    ]);
    expect(els.filter((e) => e.props['testID'] === 'tab-badge')).toHaveLength(1);
  });

  it('wide with a left safe area: the rail is that much wider and pads itself', () => {
    win.width = 951;
    inset.left = 44;
    const list = walk(bar()).find((e) => e.props['accessibilityRole'] === 'tablist');
    expect(flatten(list?.props['style'] as never)).toMatchObject({ width: 124, paddingLeft: 44 });
    inset.left = 0;
  });

  it('the same element types in the same places on a phone and on a wide window', () => {
    win.width = 390;
    const phone = shape(bar('cart'));
    win.width = 951;
    expect(shape(bar('cart'))).toEqual(phone);
    win.width = 390;
  });
});
