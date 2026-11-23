import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BACK_SHARE,
  EDGE,
  SLIDE_MS,
  TAB_FADE_MS,
  canGoBack,
  claimOnMove,
  claimOnScroll,
  deepestBack,
  moveTouch,
  popRoute,
  pushRoute,
  shouldCompleteBack,
  stackChange,
  startsBackSwipe,
  swipeProgress,
  startTouch,
  tabFadeFor,
  transitionFor,
  type BackEntry,
  type EdgeTouch,
} from '../src/nav/stack';

const dir = join(import.meta.dirname, '../src');
const src = (f: string) => readFileSync(join(dir, f), 'utf8');

describe('the stack (Ruling 388)', () => {
  it('push and pop keep the order; Back is blocked on the root', () => {
    let st = ['shop'];
    st = pushRoute(st, 'products');
    st = pushRoute(st, 'product');
    expect(st).toEqual(['shop', 'products', 'product']);
    st = popRoute(st)!;
    expect(st).toEqual(['shop', 'products']);
    st = popRoute(st)!;
    expect(st).toEqual(['shop']);
    expect(popRoute(st)).toBeNull();
    expect(canGoBack(1)).toBe(false);
    expect(canGoBack(2)).toBe(true);
    expect(canGoBack(2, false)).toBe(false);
  });

  it('reads a push, a pop, a forward swap and a reset from the keys', () => {
    expect(stackChange(['a'], ['a', 'b'])).toBe('push');
    expect(stackChange(['a', 'b', 'c'], ['a', 'b'])).toBe('pop');
    expect(stackChange(['a', 'b', 'c'], ['a'])).toBe('pop');
    expect(stackChange(['a', 'b'], ['a', 'b'])).toBe('none');
    // Only the top changed (Documents to Outstanding, the review to "Order sent"): forward.
    expect(stackChange(['tab', 'review'], ['tab', 'sent'])).toBe('push');
    // A different stack (a tab reset to another root): swapped at once.
    expect(stackChange(['a', 'b'], ['x'])).toBe('replace');
    expect(stackChange(['a'], ['b'])).toBe('replace');
  });

  it('a swipe starts only in the left edge, and only sideways', () => {
    expect(EDGE).toBe(24);
    expect(startsBackSwipe(10, 30, 2)).toBe(true);
    expect(startsBackSwipe(24, 30, 2)).toBe(true);
    // A rail, chip row or photo gallery further in keeps its own drag.
    expect(startsBackSwipe(25, 30, 2)).toBe(false);
    expect(startsBackSwipe(120, 80, 0)).toBe(false);
    // A tap, a scroll down, a drag to the left.
    expect(startsBackSwipe(5, 4, 0)).toBe(false);
    expect(startsBackSwipe(5, 20, 40)).toBe(false);
    expect(startsBackSwipe(5, -30, 0)).toBe(false);
  });

  it('the threshold: past 35% of the width or a flick right goes back, else it snaps back', () => {
    const w = 400;
    expect(BACK_SHARE).toBe(0.35);
    expect(shouldCompleteBack(140, 0, w)).toBe(true);
    expect(shouldCompleteBack(139, 0, w)).toBe(false);
    expect(shouldCompleteBack(40, 0.8, w)).toBe(true);
    expect(shouldCompleteBack(300, -0.8, w)).toBe(false);
    expect(shouldCompleteBack(0, 2, w)).toBe(false);
    expect(shouldCompleteBack(-50, 0, w)).toBe(false);
    expect(shouldCompleteBack(200, 0, 0)).toBe(false);
    expect(swipeProgress(100, w)).toBe(0.25);
    expect(swipeProgress(-20, w)).toBe(0);
    expect(swipeProgress(900, w)).toBe(1);
  });

  it('Reduce Motion chooses no animation; otherwise a 280 ms (iOS) / 250 ms (Android) slide', () => {
    expect(transitionFor(true, 'ios')).toEqual({ kind: 'none', duration: 0, parallax: 0, dim: 0 });
    expect(transitionFor(true, 'android').kind).toBe('none');
    expect(transitionFor(false, 'ios')).toMatchObject({ kind: 'slide', duration: 280 });
    expect(transitionFor(false, 'android')).toMatchObject({ kind: 'slide', duration: 250 });
    expect(transitionFor(false, 'ios').parallax).toBe(0.3);
    expect(SLIDE_MS.android).toBeGreaterThanOrEqual(220);
    expect(SLIDE_MS.android).toBeLessThanOrEqual(280);
    expect(tabFadeFor(false)).toBe(TAB_FADE_MS);
    expect(TAB_FADE_MS).toBe(150);
    expect(tabFadeFor(true)).toBe(0);
  });

  it('Back goes to the deepest open stack that can go back (a document before its page)', () => {
    const entry = (can: boolean, children: BackEntry[] = []): BackEntry => ({
      canBack: () => can,
      back: vi.fn(),
      children: new Set(children),
    });
    const doc = entry(true);
    const ledger = entry(true, [doc]);
    const root = new Set([entry(false, [ledger])]);
    expect(deepestBack(root)).toBe(doc);
    const closed = entry(false);
    const page = entry(true, [closed]);
    expect(deepestBack(new Set([page]))).toBe(page);
    expect(deepestBack(new Set([entry(false)]))).toBeNull();
  });
});

/**
 * A model of React Native's responder negotiation for one finger on an iPhone, with a StackView
 * around a vertical ScrollView (a document's detail). The StackView asks first (capture phase);
 * the ScrollView takes the touch on its first scroll while touched and, once it has scrolled,
 * never gives it up (ScrollView.js `_handleResponderTerminationRequest`).
 */
type Ev = { kind: 'start' | 'move' | 'scroll'; x: number; y: number };
function negotiate(
  stack: {
    start?: (x: number, y: number) => void;
    move: (x: number, y: number) => boolean;
    scroll?: () => boolean;
  },
  events: Ev[],
): 'stack' | 'scroll' | null {
  let owner: 'stack' | 'scroll' | null = null;
  for (const e of events) {
    if (owner === 'stack') break;
    if (e.kind === 'start') stack.start?.(e.x, e.y);
    else if (e.kind === 'move' && stack.move(e.x, e.y) && owner !== 'scroll') owner = 'stack';
    else if (e.kind === 'scroll') {
      if (stack.scroll?.()) owner = 'stack';
      else owner = 'scroll';
    }
  }
  return owner;
}

/** StackView's rules as wired before the fix: PanResponder's x0 is 0 until a grant, no scroll. */
function before() {
  let x0 = 0;
  let y0 = 0;
  return {
    start: (x: number, y: number) => {
      x0 = x;
      y0 = y;
    },
    move: (x: number, y: number) => startsBackSwipe(0, x - x0, y - y0),
  };
}

/** StackView's rules now: the touch tracked from its start, and a scroll that is a back swipe. */
function now() {
  let t: EdgeTouch | null = null;
  return {
    start: (x: number, y: number) => {
      t = startTouch(1, x, y);
    },
    move: (x: number, y: number) => {
      t = moveTouch(t, x, y);
      return claimOnMove(t);
    },
    scroll: () => claimOnScroll(t),
  };
}

// A thumb from the left edge of an iPhone: a little down at first, so UIKit starts to scroll the
// document (a scroll event) before the drag is 10 pt sideways; then clearly to the right.
const edgeSwipe: Ev[] = [
  { kind: 'start', x: 6, y: 300 },
  { kind: 'move', x: 9, y: 302 },
  { kind: 'move', x: 12, y: 304 },
  { kind: 'scroll', x: 12, y: 304 },
  { kind: 'move', x: 30, y: 307 },
  { kind: 'move', x: 90, y: 310 },
  { kind: 'move', x: 200, y: 312 },
];

describe('the swipe back over a scrolling screen (owner 23-11-2026: a document did not go back)', () => {
  it('before: the document ScrollView took the edge swipe, so the swipe did nothing', () => {
    expect(negotiate(before(), edgeSwipe)).toBe('scroll');
  });

  it('now: the stack takes the edge swipe before the ScrollView keeps it', () => {
    expect(negotiate(now(), edgeSwipe)).toBe('stack');
  });

  it('a scroll down that starts at the edge stays a scroll', () => {
    const down: Ev[] = [
      { kind: 'start', x: 8, y: 300 },
      { kind: 'move', x: 9, y: 290 },
      { kind: 'scroll', x: 9, y: 290 },
      { kind: 'move', x: 12, y: 200 },
    ];
    expect(negotiate(now(), down)).toBe('scroll');
  });

  it('a drag that starts further in keeps its own (a rail, the photo gallery)', () => {
    const rail: Ev[] = [
      { kind: 'start', x: 120, y: 300 },
      { kind: 'move', x: 126, y: 300 },
      { kind: 'scroll', x: 126, y: 300 },
      { kind: 'move', x: 200, y: 301 },
    ];
    expect(negotiate(now(), rail)).toBe('scroll');
    // Before, PanResponder's x0 (0 until a grant) made every sideways drag a back swipe.
    const flat = rail.filter((e) => e.kind !== 'scroll');
    expect(negotiate(before(), flat)).toBe('stack');
    expect(negotiate(now(), flat)).toBeNull();
  });

  it('a second finger is never a back swipe', () => {
    expect(startTouch(2, 5, 100)).toBeNull();
    expect(claimOnMove(moveTouch(null, 40, 100))).toBe(false);
    expect(claimOnScroll(null)).toBe(false);
  });

  it('StackView reads the tracked touch, never PanResponder x0, and claims on a scroll too', () => {
    const view = src('nav/StackView.tsx');
    expect(view).not.toMatch(/g\.x0/);
    expect(view).toMatch(/onStartShouldSetPanResponderCapture/);
    expect(view).toMatch(/onScrollShouldSetResponderCapture/);
    expect(view).toMatch(/claimOnScroll\(/);
  });
});

describe('a related document opened inside a document (Ruling 351)', () => {
  it('is a layer of its own stack, so a swipe or Back returns to the previous document', () => {
    const dd = src('account/DocumentDetail.tsx');
    expect(dd).toMatch(/<StackView[\s\S]*?layers=\{stack\.map/);
    // The registry: the related-document stack is inside the open document, so it goes first.
    const inner = (can: boolean): BackEntry => ({
      canBack: () => can,
      back: vi.fn(),
      children: new Set(),
    });
    const related = inner(true);
    const docs: BackEntry = { canBack: () => true, back: vi.fn(), children: new Set([related]) };
    expect(deepestBack(new Set([docs]))).toBe(related);
    // One document open: the Documents stack closes it.
    const single: BackEntry = {
      canBack: () => true,
      back: vi.fn(),
      children: new Set([inner(false)]),
    };
    expect(deepestBack(new Set([single]))).toBe(single);
  });
});

describe('the screens on the stack (Ruling 388)', () => {
  it('Shop, the documents, the account pages, the notices and the orders use StackView', () => {
    expect(src('shop/ShopTab.tsx')).toMatch(/<StackView\s+onBack=\{back\}/);
    for (const f of ['account/OutstandingScreen.tsx', 'account/HomeScreen.tsx'])
      expect(src(f), f).toMatch(/<StackView\s+onBack=\{\(\) => setDoc\(null\)\}/);
    expect(src('account/DocumentsScreen.tsx')).toMatch(/<StackView\s+onBack=\{closeOpen\}/);
    const home = src('Home.tsx');
    expect(home).toMatch(/onBack=\{\(\) => setOrderStack\(popOrder\)\}/);
    expect(home).toMatch(/onBack=\{\(\) => setNotifying\(false\)\}\s+gestureEnabled=\{!picking\}/);
    expect(home).toMatch(/onBack=\{page !== null \? backToYou : \(\) => setReporting\(false\)\}/);
    // Tabs fade, never slide.
    expect(home).toMatch(/<TabFade tab=\{tab\}>/);
  });

  it('Android Back closes the picker, then pops the deepest stack (the same motion)', () => {
    const home = src('Home.tsx');
    expect(home).toMatch(
      /if \(picking\) \{\s+setPicking\(false\);\s+return true;\s+\}[\s\S]*?if \(nav\.back\(\)\) return true;/,
    );
  });

  it('the motion uses the native driver only, and no navigation or gesture library', () => {
    const view = src('nav/StackView.tsx');
    expect(view).not.toMatch(/useNativeDriver: false/);
    expect(view.match(/useNativeDriver: true/g)?.length).toBeGreaterThanOrEqual(4);
    const pkg = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
    expect(pkg).not.toMatch(/react-navigation|gesture-handler|reanimated|expo-router/);
  });

  it('no pull-to-refresh anywhere, like Amazon (owner 23-11-2026)', () => {
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
      });
    for (const f of files(dir))
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/RefreshControl|onRefresh/);
  });
});
