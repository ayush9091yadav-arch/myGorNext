import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BACK_SHARE,
  EDGE,
  SLIDE_MS,
  TAB_FADE_MS,
  canGoBack,
  deepestBack,
  popRoute,
  pushRoute,
  shouldCompleteBack,
  stackChange,
  startsBackSwipe,
  swipeProgress,
  tabFadeFor,
  transitionFor,
  type BackEntry,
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
    // Only the top changed (Ledger to Outstanding, the review to "Order sent"): forward.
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

describe('the screens on the stack (Ruling 388)', () => {
  it('Shop, the documents, the account pages, the notices and the orders use StackView', () => {
    expect(src('shop/ShopTab.tsx')).toMatch(/<StackView\s+onBack=\{back\}/);
    for (const f of [
      'account/LedgerScreen.tsx',
      'account/OutstandingScreen.tsx',
      'account/HomeScreen.tsx',
    ])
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
