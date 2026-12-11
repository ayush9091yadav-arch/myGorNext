import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rn = vi.hoisted(() => ({
  Platform: { OS: 'android' as string },
  Vibration: { vibrate: vi.fn() },
}));
vi.mock('react-native', () => rn);

const h = await import('../src/haptics');
const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

beforeEach(() => {
  rn.Platform.OS = 'android';
  rn.Vibration.vibrate.mockReset();
});

describe('haptics (Ruling 406, phone only, no new dependency)', () => {
  it('Android: a 10 ms tap, a short double for success, a firmer double for a warning', () => {
    expect(h.hapticPattern('tap', 'android')).toBe(10);
    expect(h.hapticPattern('success', 'android')).toEqual([0, 12, 60, 18]);
    expect(h.hapticPattern('warning', 'android')).toEqual([0, 30, 50, 30]);
  });

  it('iOS and web: nothing (RN Vibration on iOS is a fixed ~400 ms buzz, not a tap)', () => {
    for (const k of ['tap', 'success', 'warning'] as const) {
      expect(h.hapticPattern(k, 'ios')).toBeNull();
      expect(h.hapticPattern(k, 'web')).toBeNull();
    }
    rn.Platform.OS = 'ios';
    h.tap();
    h.success();
    h.warning();
    expect(rn.Vibration.vibrate).not.toHaveBeenCalled();
  });

  it('plays the pattern on Android', () => {
    h.tap();
    h.success();
    h.warning();
    expect(rn.Vibration.vibrate.mock.calls).toEqual([[10], [[0, 12, 60, 18]], [[0, 30, 50, 30]]]);
  });

  it('never throws into a handler (no VIBRATE permission, no vibrator)', () => {
    rn.Vibration.vibrate.mockImplementation(() => {
      throw new Error('Permission denial: requires android.permission.VIBRATE');
    });
    expect(() => h.tap()).not.toThrow();
    expect(() => h.success()).not.toThrow();
    expect(() => h.warning()).not.toThrow();
  });

  it('is wired into Add to cart, the steppers, Buy again and sending an order', () => {
    const ui = src('ordering/ui.tsx');
    // the stepper (cart, product page and a card's line): both buttons give the selection tick
    // (native feel wave 2: `select`, the Taptic selection / Android segment tick)
    expect(ui.match(/select\(\);\s*onUnits\([^;]*clampUnits\(units [-+] 1\)\)/g)).toHaveLength(2);
    // Add to cart (product page), the one-unit add and a card's stepper (review P1 point 9): a
    // warning on a problem
    // (deep review F2: an add kept on the phone is not a problem, so no warning for it)
    expect(ui.match(/if \(problem !== null(?: && !kept)?\) warning\(\);/g)).toHaveLength(3);
    const review = src('ordering/ReviewScreen.tsx');
    expect(review).toMatch(/INVALIDATES\.orderPlaced\);[^;]*;?\s*success\(\);\s*onSent\(sent\)/);
    expect(review.match(/warning\(\);\s*setError\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(src('ordering/CartScreen.tsx')).toMatch(/warning\(\);\s*setError\(errorText\(err\)\)/);
    expect(src('ordering/BuyAgain.tsx')).toMatch(/tap\(\);[\s\S]*warning\(\);/);
    expect(src('account/DocumentDetail.tsx')).toMatch(
      /tap\(\);[\s\S]*if \(problem !== null(?: && !kept)?\) warning\(\);/,
    );
  });

  it('native feel wave 2: expo-haptics is an optional native module, never imported directly', () => {
    const pkg = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
    expect(pkg).toMatch(/"expo-haptics"/);
    const own = readFileSync(join(import.meta.dirname, '../src/haptics.ts'), 'utf8');
    expect(own).not.toMatch(/from 'expo-haptics'/);
    expect(own).toMatch(/hapticEngine<HapticEngine>\(\)/);
  });
});
