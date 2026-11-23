import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BUNDLED_SLIDE_ALTS, codeDigitsFromPaste, SLIDE_AUTO_MS } from '@mygronext/shared';
import { flatten, rnMock, walk } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  Animated: { View: 'Animated.View', Value: class {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  AccessibilityInfo: {},
  Easing: { bezier: () => () => 0, linear: () => 0 },
}));
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path' }));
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

const logic = await import('../src/login/logic');
const { HeroView } = await import('../src/login/Hero');
const { BUNDLED_SLIDES } = await import('../src/login/slides');

const IPHONE = { width: 390, height: 844, top: 47, bottom: 34, gutter: 20 };
/** iOS number pad with the QuickType bar and the home indicator: the tallest keyboard we use. */
const KEYS = 336;

describe('Ruling 392: the number step fits a 390 x 844 phone', () => {
  it('keyboard down: logo, a visual of at most 40%, and the whole form above the fold', () => {
    const l = logic.loginLayout({ ...IPHONE, keyboard: 0 });
    expect(l.frame).toBeGreaterThan(200);
    expect(l.band).toBeLessThanOrEqual(844 * 0.4);
    expect(l.formTop).toBe(47 + logic.LOGIN_LOGO_ROW + l.band);
    expect(l.formBottom).toBeLessThanOrEqual(844 - 34);
    // The picture box keeps the pictures' ratio and fits the width inside the gutters.
    expect(Math.round(l.frame * 1.2)).toBeLessThanOrEqual(390 - 2 * 20);
  });

  it('keyboard up: the visual goes and "Get code" stays above the keys', () => {
    const l = logic.loginLayout({ ...IPHONE, keyboard: KEYS });
    expect(l.frame).toBe(0);
    expect(l.band).toBe(0);
    expect(l.formBottom).toBeLessThanOrEqual(844 - KEYS);
  });

  it('small and large phones keep the form above the fold too', () => {
    for (const p of [
      { width: 375, height: 667, top: 20, bottom: 0, gutter: 16 },
      { width: 360, height: 640, top: 24, bottom: 0, gutter: 16 },
      { width: 430, height: 932, top: 59, bottom: 34, gutter: 20 },
      { width: 412, height: 915, top: 24, bottom: 16, gutter: 20 },
    ]) {
      const l = logic.loginLayout({ ...p, keyboard: 0 });
      expect(l.band, JSON.stringify(p)).toBeLessThanOrEqual(p.height * 0.4);
      expect(l.formBottom, JSON.stringify(p)).toBeLessThanOrEqual(p.height - p.bottom);
      expect(Math.round(l.frame * 1.2)).toBeLessThanOrEqual(p.width - 2 * p.gutter);
    }
  });

  it('a screen too short for a useful picture shows none, never a sliver', () => {
    const l = logic.loginLayout({
      width: 320,
      height: 480,
      top: 20,
      bottom: 0,
      gutter: 16,
      keyboard: 0,
    });
    expect(l.frame).toBe(0);
    expect(l.formBottom).toBeLessThanOrEqual(480);
  });
});

describe('Ruling 392: the carousel', () => {
  it('moves on every 4 s, never with Reduce Motion, under a finger, in the background', () => {
    const on = { count: 5, reduced: false, paused: false };
    expect(logic.slideAutoDelay(on)).toBe(SLIDE_AUTO_MS);
    expect(SLIDE_AUTO_MS).toBe(4000);
    expect(logic.slideAutoDelay({ ...on, reduced: true })).toBeNull();
    expect(logic.slideAutoDelay({ ...on, paused: true })).toBeNull();
    expect(logic.slideAutoDelay({ ...on, hidden: true })).toBeNull();
    expect(logic.slideAutoDelay({ ...on, count: 1 })).toBeNull();
  });

  it('the bundled slides carry the new headlines, in order', () => {
    expect(BUNDLED_SLIDES.map((s) => s.alt)).toEqual([...BUNDLED_SLIDE_ALTS]);
    expect(BUNDLED_SLIDE_ALTS[0]).toBe('All your brands in one place');
  });

  const view = (index = 2) =>
    (HeroView as (p: object) => ReturnType<typeof createElement>)({
      slide: BUNDLED_SLIDES[index],
      index,
      count: 5,
      frame: 273,
      onDot: vi.fn(),
    });

  it('a fixed picture box of the 1.2 ratio, so nothing jumps while a picture loads', () => {
    const els = walk(view());
    const box = els.find((e) => e.props['accessibilityRole'] === 'adjustable');
    const st = flatten(box?.props['style'] as never);
    expect(st['height']).toBe(273);
    expect(st['width']).toBe(Math.round(273 * 1.2));
    expect(box?.props['accessibilityLabel']).toBe('Find any product in a few taps');
    const img = els.find((e) => e.type === 'Image');
    expect(img?.props['resizeMode']).toBe('contain');
  });

  it('the headline is real text under the picture, hidden from screen readers (no double read)', () => {
    const head = walk(view()).find(
      (e) => e.type === 'Text' && e.props['children'] === 'Find any product in a few taps',
    );
    expect(head).toBeDefined();
    expect(head?.props['accessibilityElementsHidden']).toBe(true);
    expect(flatten(head?.props['style'] as never)['fontSize']).toBe(17);
  });

  it('five dots with 44 pt targets; the current one is selected; a tap goes there', () => {
    const onDot = vi.fn();
    const tree = (HeroView as (p: object) => ReturnType<typeof createElement>)({
      slide: BUNDLED_SLIDES[0],
      index: 0,
      count: 5,
      frame: 273,
      onDot,
    });
    const dots = walk(tree).filter((e) =>
      /^Slide \d of 5$/.test(String(e.props['accessibilityLabel'])),
    );
    expect(dots).toHaveLength(5);
    expect(dots[0]?.props['accessibilityState']).toEqual({ selected: true });
    for (const d of dots) expect(flatten(d.props['style'] as never)['width']).toBe(44);
    (dots[3]?.props['onPress'] as () => void)();
    expect(onDot).toHaveBeenCalledWith(3);
  });
});

describe('Ruling 392: the code boxes take autofill and paste', () => {
  const src = readFileSync(new URL('../src/login/CodeStep.tsx', import.meta.url), 'utf8');
  it("one field with the platforms' one-time-code autofill", () => {
    expect(src).toContain('textContentType="oneTimeCode"');
    expect(src).toContain('autoComplete="sms-otp"');
    expect(src).toContain('keyboardType="number-pad"');
    // The field takes a whole pasted message (more than 8 characters) and keeps the digits.
    expect(src).toMatch(/maxLength=\{OTP_LENGTH \+ 8\}/);
    expect(src).toContain('codeDigitsFromPaste(v)');
    expect(src).toContain('contextMenuHidden={false}');
  });
  it('a pasted message keeps only its first 8 digits', () => {
    expect(codeDigitsFromPaste('Your myGroNext code is 1234 5678.').join('')).toBe('12345678');
    expect(codeDigitsFromPaste('1234-5678-99').join('')).toBe('12345678');
  });
});
