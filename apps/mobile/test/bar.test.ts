import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { flatten, rnMock, walk } from './rn-shim';

vi.mock('react-native', () => rnMock());
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path' }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 12, right: 8 }),
}));

const { Bar } = await import('../src/login/Bar');
const { Linking } = await import('react-native');

describe('white bar', () => {
  const tree = () =>
    (Bar as (p: object) => ReturnType<typeof createElement>)({ back: 'Back', onBack: vi.fn() });

  it('applies the top inset (and the side insets) from useSafeAreaInsets', () => {
    const style = flatten((tree().props as Record<string, unknown>)['style'] as never);
    expect(style['paddingTop']).toBe(47);
    expect(style['minHeight']).toBe(60 + 47);
    expect(style['paddingLeft']).toBe(8 + 12);
    expect(style['paddingRight']).toBe(8 + 8);
  });

  it('no number known: no Help link (never a dead button)', () => {
    globalThis.__testContactPhone = null;
    try {
      const els = walk(tree());
      expect(
        els.find((e) => e.props['accessibilityLabel'] === 'Help, call GroNext'),
      ).toBeUndefined();
    } finally {
      globalThis.__testContactPhone = undefined;
    }
  });

  it('has a 44pt back button with the given label and a Help call link', () => {
    const els = walk(tree());
    const back = els.find((e) => e.props['accessibilityLabel'] === 'Back');
    expect(back).toBeDefined();
    const s = flatten(back?.props['style'] as never);
    expect(s['minWidth']).toBeGreaterThanOrEqual(44);
    expect(s['minHeight']).toBeGreaterThanOrEqual(44);
    const help = els.find((e) => e.props['accessibilityLabel'] === 'Help, call GroNext');
    (help?.props['onPress'] as () => void)();
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+917926000000');
  });

  it('shows the myGroNext lockup (logo option A)', () => {
    const logo = walk(tree()).find((e) => e.type === 'Image');
    expect(logo?.props['accessibilityLabel']).toBe('myGroNext');
    expect(String(logo?.props['source'])).toMatch(/mygronext-lockup-light/);
  });

  it('hides the back button when there is nowhere to go back to', () => {
    const t = (Bar as (p: object) => ReturnType<typeof createElement>)({});
    expect(walk(t).some((e) => e.props['accessibilityLabel'] === 'Back')).toBe(false);
  });
});
