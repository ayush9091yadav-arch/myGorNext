import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BACK_SHARE,
  EDGE,
  SCROLL_LATCH,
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
  swipeIntent,
  tabFadeFor,
  transitionFor,
  type BackEntry,
  type EdgeTouch,
  type SwipeIntent,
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
    expect(TAB_FADE_MS).toBe(120); // Ruling 553 (was 150)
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

/** Ruling 412's rules: the touch tracked from its start; a scroll claimed only if going right. */
function r412() {
  let t: EdgeTouch | null = null;
  return {
    start: (x: number, y: number) => {
      t = startTouch(1, x, y);
    },
    move: (x: number, y: number) => {
      t = moveTouch(t, x, y);
      return claimOnMove(t);
    },
    scroll: () => {
      if (t === null || t.x0 > EDGE) return false;
      const dx = t.x - t.x0;
      return dx > 0 && dx >= Math.abs(t.y - t.y0);
    },
  };
}

/** StackView's rules now (Ruling 449): an edge touch is held from its first scroll. */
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
    touch: () => t,
  };
}

/**
 * What the screen does with a touch the stack holds (StackView's `intent`): it starts following
 * the finger once `swipeIntent` says back, and a scroll latched first never becomes a back.
 */
function screenMoves(events: Ev[]): boolean {
  const m = now();
  let held = false;
  let intent: SwipeIntent = 'pending';
  for (const e of events) {
    if (e.kind === 'start') m.start(e.x, e.y);
    else if (e.kind === 'move') {
      if (m.move(e.x, e.y)) held = true;
    } else if (m.scroll()) held = true;
    if (held && intent === 'pending') intent = swipeIntent(m.touch());
  }
  return intent === 'back';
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

// Owner 26-11-2026 ("back not working via gestures when I am in invoice, GR"): the thumb curves
// up first (more up than right when UIKit's first scroll comes), then sweeps right.
const curvedSwipe: Ev[] = [
  { kind: 'start', x: 5, y: 420 },
  { kind: 'move', x: 7, y: 414 },
  { kind: 'scroll', x: 7, y: 414 },
  { kind: 'move', x: 14, y: 410 },
  { kind: 'move', x: 40, y: 405 },
  { kind: 'move', x: 120, y: 400 },
  { kind: 'move', x: 220, y: 398 },
];

describe('the swipe back over a scrolling screen (owner 23-11 and 26-11-2026: a document did not go back)', () => {
  it('before 412: the document ScrollView took the edge swipe, so the swipe did nothing', () => {
    expect(negotiate(before(), edgeSwipe)).toBe('scroll');
  });

  it('412 and now: the stack takes the edge swipe before the ScrollView keeps it', () => {
    expect(negotiate(r412(), edgeSwipe)).toBe('stack');
    expect(negotiate(now(), edgeSwipe)).toBe('stack');
    expect(screenMoves(edgeSwipe)).toBe(true);
  });

  it('449: a thumb that curves up or down first still goes back (412 lost it to the ScrollView)', () => {
    expect(negotiate(r412(), curvedSwipe)).toBe('scroll');
    expect(negotiate(now(), curvedSwipe)).toBe('stack');
    expect(screenMoves(curvedSwipe)).toBe(true);
    const down = curvedSwipe.map((e) => ({ ...e, y: 840 - e.y }));
    expect(negotiate(now(), down)).toBe('stack');
    expect(screenMoves(down)).toBe(true);
  });

  it('449: a flick still gliding when the edge swipe starts goes back too', () => {
    // The ScrollView is the responder from the touch (it was moving); the stack asks first on
    // the scroll that follows, before the ScrollView has seen a scroll of its own.
    const glide: Ev[] = [
      { kind: 'start', x: 8, y: 500 },
      { kind: 'scroll', x: 8, y: 500 },
      { kind: 'move', x: 20, y: 501 },
      { kind: 'move', x: 160, y: 505 },
    ];
    expect(negotiate(now(), glide)).toBe('stack');
    expect(screenMoves(glide)).toBe(true);
  });

  it('a scroll down that starts at the edge stays a scroll: the screen never moves', () => {
    const down: Ev[] = [
      { kind: 'start', x: 8, y: 300 },
      { kind: 'move', x: 9, y: 290 },
      { kind: 'scroll', x: 9, y: 290 },
      { kind: 'move', x: 12, y: 200 },
      { kind: 'move', x: 60, y: 150 },
      { kind: 'move', x: 200, y: 140 },
    ];
    // The stack holds the touch (the native scroll goes on), but it is latched as a scroll.
    expect(negotiate(now(), down)).toBe('stack');
    expect(screenMoves(down)).toBe(false);
  });

  it('the intent: back once clearly right; a scroll once clearly up, down or left; else not yet', () => {
    const t = (x: number, y: number): EdgeTouch => ({ x0: 6, y0: 300, x, y });
    expect(swipeIntent(t(30, 304))).toBe('back');
    expect(swipeIntent(t(8, 296))).toBe('pending');
    expect(swipeIntent(t(20, 290))).toBe('pending');
    expect(swipeIntent(t(10, 300 - SCROLL_LATCH - 1))).toBe('scroll');
    expect(swipeIntent(t(10, 300 + SCROLL_LATCH + 1))).toBe('scroll');
    expect(swipeIntent(t(-6, 300))).toBe('scroll');
    expect(swipeIntent({ x0: 120, y0: 300, x: 200, y: 300 })).toBe('scroll');
    expect(swipeIntent(null)).toBe('scroll');
  });

  it('a drag that starts further in keeps its own (a rail, the photo gallery)', () => {
    const rail: Ev[] = [
      { kind: 'start', x: 120, y: 300 },
      { kind: 'move', x: 126, y: 300 },
      { kind: 'scroll', x: 126, y: 300 },
      { kind: 'move', x: 200, y: 301 },
    ];
    expect(negotiate(now(), rail)).toBe('scroll');
    expect(screenMoves(rail)).toBe(false);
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
    // Only one finger, and only while touched (a glide after the finger lifted is not claimed).
    expect(view).toMatch(/numberActiveTouches === 1 && mayClaim\(\) && claimOnScroll/);
  });

  it('449: the screen moves only for a back swipe; a held scroll is let go untouched', () => {
    const view = src('nav/StackView.tsx');
    expect(view).toMatch(/intent\.current = swipeIntent\(touch\.current\)/);
    expect(view).toMatch(/if \(intent\.current === 'back'\) progress\.setValue\(swipeProgress/);
    expect(view).toMatch(/if \(was !== 'back'\) return;/);
    // The gesture (and the screen under it) starts in `decide`, never at the grant itself.
    const grant = view.slice(
      view.indexOf('onPanResponderGrant'),
      view.indexOf('onPanResponderMove'),
    );
    expect(grant).not.toMatch(/setGesture\(true\)/);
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

  it('449: Report a problem (in a document) and a letter (in Letters) are screens on a stack', () => {
    const dd = src('account/DocumentDetail.tsx');
    expect(dd).not.toMatch(/if \(reporting\)\s+return/);
    expect(dd).toMatch(/<StackView\s+onBack=\{\(\) => setReporting\(false\)\}/);
    expect(dd).toMatch(/key: 'report'/);
    const letters = src('account/LettersScreen.tsx');
    expect(letters).not.toMatch(/if \(open !== null\)\s+return/);
    expect(letters).toMatch(/<StackView\s+onBack=\{closeLetter\}/);
    // A letter opened from a notice has no list under it: its Back (and a swipe) close Letters.
    expect(letters).toMatch(/\.\.\.\(alone \? \[\] : \[\{ key: 'list', node: list \}\]\)/);
  });

  it('449: no screen inside the app swaps itself for another screen in place (it would skip Back)', () => {
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
      });
    const inPlace = /if \([^)]*\)\s*return \(?\s*<[A-Z]\w*Screen\b/;
    const found = files(dir)
      // Signed out, busy and sign-in are not inside the app's stacks.
      .filter((f) => !f.includes('/login/') && !f.endsWith('/App.tsx'))
      .filter((f) => inPlace.test(readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });

  it('449: no Android Back listener swallows Back except Home (the stacks) and the sign-in check', () => {
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : [];
      });
    const users = files(dir)
      .filter((f) => /hardwareBackPress/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(dir.length + 1))
      .sort();
    // Owner 08-12-2026: the brand login's Home pops its stack the same way.
    expect(users).toEqual(['Home.tsx', 'brand/BrandHome.tsx', 'login/TurnstileToken.tsx']);
    expect(src('brand/BrandHome.tsx')).toMatch(/if \(tab === 'home'\) return false;/);
    // The sign-in check listens only while its sheet shows.
    expect(src('login/TurnstileToken.tsx')).toMatch(
      /if \(!interactive\) return;\s+const sub = BackHandler\.addEventListener/,
    );
    // Home lets Back leave the app from the Home tab's root.
    expect(src('Home.tsx')).toMatch(/setTab\('home'\);\s+return true;\s+\}\s+return false;/);
  });

  it('449: every StackView keeps the swipe on, except while the business partner picker is open', () => {
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
      });
    for (const f of files(dir)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/gestureEnabled=\{([^}]*)\}/g))
        expect(m[1], f).toBe('!picking');
    }
    // No React Native Modal holds a screen one can go back from without a way out.
    for (const f of ['shop/SearchScreen.tsx', 'shop/Filters.tsx', 'home/FirmSwitch.tsx'])
      expect(src(f), f).toMatch(/onRequestClose=\{/);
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
    // Push/pop, the tab fade and the swipe's settle (one helper since Ruling 449).
    expect(view.match(/useNativeDriver: true/g)?.length).toBeGreaterThanOrEqual(3);
    const pkg = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
    expect(pkg).not.toMatch(/react-navigation|expo-router/);
    // native feel wave 2 (owner 11-12-2026): gesture-handler and reanimated are optional native
    // modules, loaded only through native/optional.ts, never imported by the stack
    expect(view).not.toMatch(/gesture-handler|reanimated/);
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
