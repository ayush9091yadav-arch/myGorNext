/**
 * Ruling 547: the app's small motions. Press, tab, fold and badge decisions; Reduce Motion
 * followed live (off: motion, on: none); the cart's Undo (same units back, only the latest,
 * offline through the waiting changes).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rnMock, walk } from './rn-shim';

const a11y = vi.hoisted(() => ({
  reduce: false,
  listener: null as ((v: boolean) => void) | null,
  configureNext: vi.fn(),
}));
vi.mock('react-native', () => ({
  ...rnMock(),
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(a11y.reduce),
    addEventListener: (_: string, fn: (v: boolean) => void) => {
      a11y.listener = fn;
      return { remove: () => undefined };
    },
  },
  LayoutAnimation: { configureNext: a11y.configureNext },
  Animated: { View: 'Animated.View', Value: class {} },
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
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
const api = vi.hoisted(() => ({
  add: vi.fn(),
  setUnits: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../src/ordering/api', () => ({
  orderingApi: api,
  errorText: (e: unknown) => String(e),
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  }
  return { ApiError, apiGet: vi.fn(), apiPost: vi.fn() };
});

const motion = await import('../src/ui/motion');
const undo = await import('../src/ordering/cart-undo');
const store = await import('../src/ordering/cart-store');
const { queryCache } = await import('../src/offline/cache');
const { PENDING_KEY } = await import('../src/ordering/offline-cart');
const { ApiError } = await import('../src/api/client');
const { TabBar } = await import('../src/account/TabBar');
const { UndoBarView } = await import('../src/ordering/UndoBar');
const { PressScale } = await import('../src/ui/PressScale');

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const cartWith = (n: number) => ({
  lines: [],
  units: n,
  totalInclGst: '0.00',
  ready: false,
  saved: [],
});
const R = { lineId: 'L1', productId: 'P1', units: 7, name: 'Nova Book 14 i5 16GB 512GB SSD Grey' };

describe('motion decisions (Ruling 547)', () => {
  it('a press sinks to the given scale and comes back; nothing with reduced motion', () => {
    expect(motion.pressTarget(true, 0.97, false)).toBe(0.97);
    expect(motion.pressTarget(false, 0.97, false)).toBe(1);
    expect(motion.pressTarget(true, 0.97, true)).toBeNull();
    expect(motion.MOTION).toMatchObject({ pressScale: 0.97, pressInMs: 100, pressOutMs: 150 });
  });

  it('the tab bar slides from the old tab, by whole tabs; none first, same tab or reduced', () => {
    expect(motion.tabSlideFrom(0, 2, 97.5, false)).toBe(-195);
    expect(motion.tabSlideFrom(3, 1, 64, false)).toBe(128);
    expect(motion.tabSlideFrom(null, 1, 64, false)).toBeNull();
    expect(motion.tabSlideFrom(1, 1, 64, false)).toBeNull();
    expect(motion.tabSlideFrom(0, 2, 97.5, true)).toBeNull();
    expect(motion.MOTION.tabMs).toBe(200);
  });

  it('the badge pops when its number changes while showing, not on first show or going away', () => {
    expect(motion.badgePops('2', '3', false)).toBe(true);
    expect(motion.badgePops(null, '1', false)).toBe(true);
    expect(motion.badgePops(undefined, '3', false)).toBe(false); // the app opening
    expect(motion.badgePops('3', '3', false)).toBe(false);
    expect(motion.badgePops('1', null, false)).toBe(false);
    expect(motion.badgePops('2', '3', true)).toBe(false);
  });

  it('a fold animates its height for 200 ms; nothing with reduced motion', () => {
    expect(motion.foldConfig(false)).toMatchObject({ duration: 200 });
    expect(motion.foldConfig(true)).toBeNull();
  });
});

describe('Reduce Motion followed live', () => {
  beforeEach(() => {
    motion.resetMotionForTest();
    a11y.listener = null;
    a11y.configureNext.mockClear();
  });

  it('off: folds animate; turned on in Settings: they stop at once; off again: back', async () => {
    a11y.reduce = false;
    motion.foldNext();
    await tick();
    expect(motion.reduceMotionNow()).toBe(false);
    expect(a11y.configureNext).toHaveBeenCalledTimes(1);
    a11y.listener?.(true);
    expect(motion.reduceMotionNow()).toBe(true);
    motion.foldNext();
    expect(a11y.configureNext).toHaveBeenCalledTimes(1);
    a11y.listener?.(false);
    motion.foldNext();
    expect(a11y.configureNext).toHaveBeenCalledTimes(2);
  });

  it('on when the app opens: read from the system', async () => {
    a11y.reduce = true;
    motion.reduceMotionNow();
    await tick();
    expect(motion.reduceMotionNow()).toBe(true);
    motion.foldNext();
    expect(a11y.configureNext).not.toHaveBeenCalled();
    a11y.reduce = false;
  });

  it('the Undo bar shows with reduced motion too (it only loses its rise)', () => {
    const tree = UndoBarView({ removed: R, onUndo: () => undefined, bottom: 12, rise: null });
    expect(tree.props['testID']).toBe('undo-bar');
    expect(tree.type).toBe('View');
  });
});

describe('the cart count badge and the tab bar (no renderer: the plain tree)', () => {
  it('the badge and the marker keep their look and ids', () => {
    const els = walk(
      TabBar({
        tabs: ['home', 'shop', 'cart', 'account'],
        current: 'cart',
        onPick: vi.fn(),
        cartUnits: 3,
      }),
    );
    expect(els.filter((e) => e.props['testID'] === 'tab-badge')).toHaveLength(1);
    expect(els.filter((e) => e.props['testID'] === 'tab-marker')).toHaveLength(1);
  });

  it('no money figure is ever animated: no Animated in the price and total parts', () => {
    for (const f of ['shop/ui.tsx', 'ordering/gst.tsx', 'ordering/ReviewScreen.tsx'])
      expect(src(f)).not.toMatch(/Animated\./);
    expect(src('ordering/CartScreen.tsx')).not.toMatch(/Animated\./);
  });

  it('PressScale is the plain Pressable with the same props without a renderer', () => {
    const onPress = vi.fn();
    const el = PressScale({ accessibilityRole: 'button', onPress, scale: 0.97 });
    expect(el.type).toBe('Pressable');
    expect(el.props).toMatchObject({ accessibilityRole: 'button', onPress });
    expect(el.props).not.toHaveProperty('scale');
    createElement('View');
  });
});

describe('cart Undo (Ruling 547)', () => {
  beforeEach(() => {
    api.add.mockReset();
    api.remove.mockReset();
    api.setUnits.mockReset();
    queryCache.remove(PENDING_KEY);
    queryCache.setOffline(false);
  });

  it('the bar says "Removed" and a short name', () => {
    expect(undo.undoText(R)).toBe('Removed Nova Book 14 i5 16GB 512GB…');
    expect(undo.shortName('HP 15 Laptop')).toBe('HP 15 Laptop');
  });

  it('only the latest removal can be undone, and only once', () => {
    const seen: unknown[] = [];
    const slot = undo.createUndoSlot(
      (r) => seen.push(r),
      5000,
      () => 1,
      () => undefined,
    );
    slot.offer({ ...R, lineId: 'A' });
    slot.offer({ ...R, lineId: 'B' });
    expect(slot.take()?.lineId).toBe('B');
    expect(slot.take()).toBeNull();
  });

  it('the bar goes after 5 s, and when the cart is left', () => {
    let fire: (() => void) | null = null;
    const slot = undo.createUndoSlot(
      () => undefined,
      5000,
      (fn, ms) => {
        expect(ms).toBe(5000);
        fire = fn;
        return 1;
      },
      () => undefined,
    );
    slot.offer(R);
    expect(slot.current).not.toBeNull();
    (fire as unknown as () => void)();
    expect(slot.current).toBeNull();
    slot.offer(R);
    slot.clear();
    expect(slot.take()).toBeNull();
  });

  it('online: the product goes back with the same units through the cart API', async () => {
    api.add.mockResolvedValue(cartWith(7));
    const r = await store.undoRemove(R);
    // F4: the add carries its own id (opId)
    expect(api.add).toHaveBeenCalledWith('P1', 7, expect.any(String));
    expect(r.note).toBeNull();
  });

  it('offline, the removal still waiting: it is taken back and the units set again', async () => {
    queryCache.setOffline(true);
    queryCache.set(PENDING_KEY, {
      data: [
        { kind: 'add', productId: 'P9', units: 1 },
        { kind: 'remove', lineId: 'L1' },
      ],
    });
    await store.undoRemove(R);
    expect(queryCache.peek(PENDING_KEY)?.data).toEqual([
      { kind: 'add', productId: 'P9', units: 1 },
      { kind: 'set', lineId: 'L1', units: 7 },
    ]);
    expect(api.add).not.toHaveBeenCalled();
  });

  it('offline, the removal already sent: the add with the same units waits in the queue', async () => {
    api.add.mockRejectedValue(new ApiError('network', 0));
    queryCache.setOffline(true);
    const r = await store.undoRemove(R);
    expect(queryCache.peek(PENDING_KEY)?.data).toEqual([
      { kind: 'add', productId: 'P1', units: 7 },
    ]);
    expect(r.note).not.toBeNull();
    expect(api.add).not.toHaveBeenCalled();
  });

  it('the plan: a waiting removal is undone in the queue, else an add', () => {
    expect(undo.undoPlan([], R)).toEqual({
      kind: 'change',
      op: { kind: 'add', productId: 'P1', units: 7 },
    });
    expect(undo.undoPlan([{ kind: 'remove', lineId: 'L1' }], R)).toEqual({
      kind: 'queue',
      ops: [{ kind: 'set', lineId: 'L1', units: 7 }],
    });
  });

  it('the cart offers Undo after a removal and puts the line back through undoRemove', () => {
    const s = src('ordering/CartScreen.tsx');
    expect(s).toContain('undo.offer(');
    expect(s).toContain('await undoRemove(r)');
    expect(s).toContain('<UndoBar');
  });
});
