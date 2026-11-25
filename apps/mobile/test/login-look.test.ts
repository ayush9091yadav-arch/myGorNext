import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  codeDigitsFromPaste,
  LOGIN_BRANDS,
  LOGIN_HEADLINE,
  LOGIN_SCENE_ALT,
  LOGIN_VALUES,
} from '@mygronext/shared';
import { flatten, rnMock, walk } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  Animated: { View: 'Animated.View', Value: class {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  AccessibilityInfo: {},
  Easing: { bezier: () => () => 0, linear: () => 0 },
}));
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path', Circle: 'Circle' }));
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
const { ShowcaseMore, ShowcaseTop } = await import('../src/login/Showcase');

const IPHONE = { width: 390, height: 844, top: 47, bottom: 34, gutter: 20 };
/** iOS number pad with the QuickType bar and the home indicator: the tallest keyboard we use. */
const KEYS = 336;

describe('Ruling 434: the number step fits a 390 x 844 phone', () => {
  it('keyboard down: logo, a still scene of at most 164 pt, the headline, and the form high up', () => {
    const l = logic.loginLayout({ ...IPHONE, keyboard: 0 });
    expect(l.frame).toBe(164);
    expect(l.band).toBe(164 + logic.LOGIN_HEAD);
    expect(l.band).toBeLessThanOrEqual(844 * 0.4);
    expect(l.formTop).toBe(47 + logic.LOGIN_LOGO_ROW + l.band);
    // Fable's must-fix 4: "Get code" ends by about 560-580 pt (the form height is a safe bound).
    expect(l.formBottom).toBeLessThanOrEqual(580);
  });

  it('keyboard up: the scene and headline go and "Get code" stays above the keys', () => {
    const l = logic.loginLayout({ ...IPHONE, keyboard: KEYS });
    expect(l.frame).toBe(0);
    expect(l.band).toBe(0);
    expect(l.formBottom).toBeLessThanOrEqual(844 - KEYS);
  });

  it('small and large phones keep the form above the fold too; the scene keeps its ratio', () => {
    for (const p of [
      { width: 375, height: 667, top: 20, bottom: 0, gutter: 16 },
      { width: 360, height: 640, top: 24, bottom: 0, gutter: 16 },
      { width: 430, height: 932, top: 59, bottom: 34, gutter: 20 },
      { width: 412, height: 915, top: 24, bottom: 16, gutter: 20 },
    ]) {
      const l = logic.loginLayout({ ...p, keyboard: 0 });
      expect(l.band, JSON.stringify(p)).toBeLessThanOrEqual(p.height * 0.4);
      expect(l.formBottom, JSON.stringify(p)).toBeLessThanOrEqual(p.height - p.bottom);
      expect(l.frame).toBeLessThanOrEqual(Math.ceil(p.width / 2.258));
      expect(l.frame).toBeLessThanOrEqual(164);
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

describe('Ruling 434: the still showcase (no slider)', () => {
  const top = () =>
    walk(
      (ShowcaseTop as (p: object) => ReturnType<typeof createElement>)({ height: 164, side: 20 }),
    );
  const more = () => walk((ShowcaseMore as () => ReturnType<typeof createElement>)());
  const texts = (els: ReturnType<typeof walk>) =>
    els.filter((e) => e.type === 'Text').map((e) => e.props['children']);

  it('one picture, full width and 164 pt high, cropped at its empty sides, saying what it shows', () => {
    const els = top();
    const imgs = els.filter((e) => e.type === 'Image');
    expect(imgs).toHaveLength(1);
    const img = imgs[0];
    expect(img?.props['accessibilityLabel']).toBe(LOGIN_SCENE_ALT);
    expect(img?.props['resizeMode']).toBe('cover');
    const st = flatten(img?.props['style'] as never);
    expect(st['height']).toBe(164);
    expect(st['width']).toBe('100%');
    // No slider: nothing adjustable, no dots.
    expect(els.some((e) => e.props['accessibilityRole'] === 'adjustable')).toBe(false);
    expect(els.some((e) => /^Slide /.test(String(e.props['accessibilityLabel'])))).toBe(false);
  });

  it('the headline sits under the picture, as a header', () => {
    const head = top().find((e) => e.type === 'Text' && e.props['children'] === LOGIN_HEADLINE);
    expect(head).toBeDefined();
    expect(head?.props['accessibilityRole']).toBe('header');
  });

  it('three facts, then the brands A to Z as plain text', () => {
    const t = texts(more());
    expect(t.slice(0, 3)).toEqual([...LOGIN_VALUES]);
    expect(t[3]).toBe('Brands on myGroNext');
    expect(t.slice(4)).toEqual([...LOGIN_BRANDS]);
    expect(more().some((e) => e.type === 'Image')).toBe(false);
  });

  it('the sign-in no longer loads slides', () => {
    const screen = readFileSync(new URL('../src/login/LoginScreen.tsx', import.meta.url), 'utf8');
    expect(screen).not.toMatch(/Hero|slides|LOGIN_SLIDES_PATH/);
    expect(screen).toContain('<ShowcaseTop');
    expect(screen).toContain('<ShowcaseMore');
    const phone = readFileSync(new URL('../src/login/PhoneStep.tsx', import.meta.url), 'utf8');
    expect(phone).toContain('Enter your registered mobile number.');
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
