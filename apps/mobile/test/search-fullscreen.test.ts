import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { rnMock, flatten, walk } from './rn-shim';

// Ruling 439 (owner 25-11-2026): "full screen like amazon can we do search????" The search opens
// as its own screen: back arrow, the box (focused) and clear on top; the panel fills the screen,
// white, nothing of Home behind it and no tab bar.
vi.mock('react-native', () => ({
  ...rnMock(),
  Modal: 'Modal',
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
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
vi.mock('../src/api/client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  request: vi.fn(),
  ApiError: class extends Error {},
  PORTAL_ORIGIN: 'https://my.gronext.in',
  apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
}));

const ss = await import('../src/shop/SearchScreen');
const sh = await import('../src/shop/SearchHistory');
const { t } = await import('../src/theme');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const tree = (props: Partial<Parameters<typeof ss.SearchScreen>[0]> = {}) => {
  const calls = { back: 0, clear: 0, submit: 0, change: [] as string[] };
  const el = ss.SearchScreen({
    value: '',
    onChange: (v) => calls.change.push(v),
    onSubmit: () => (calls.submit += 1),
    onBack: () => (calls.back += 1),
    onClear: () => (calls.clear += 1),
    insets: { top: 47, bottom: 34, left: 0, right: 0 },
    children: createElement('Panel'),
    ...props,
  }) as ReactElement;
  return { all: walk(el) as El[], calls };
};
const byLabel = (all: El[], l: string) => all.find((e) => e.props['accessibilityLabel'] === l);

describe('Ruling 439: the search screen (phone app)', () => {
  it('is a full-screen Modal: Android Back closes it, white, the status bar inset kept', () => {
    const { all, calls } = tree();
    const modal = all.find((e) => e.type === 'Modal');
    expect(modal).toBeDefined();
    expect(modal?.props['visible']).toBe(true);
    expect(modal?.props['transparent']).toBeFalsy();
    expect(modal?.props['presentationStyle']).toBe('fullScreen');
    (modal?.props['onRequestClose'] as () => void)();
    expect(calls.back).toBe(1);
    // Ruling 460: the screen sits inside the WideFrame (two plain flex Views on a phone)
    const screen = flatten(
      all.find(
        (e) =>
          e.props['style'] !== undefined && flatten(e.props['style'] as never)['paddingTop'] === 47,
      )?.props['style'] as never,
    );
    expect(screen['flex']).toBe(1);
    expect(screen['backgroundColor']).toBe(t.surface);
    expect(screen['paddingTop']).toBe(47);
  });

  it('top bar: back arrow, the box focused (keyboard up) and searching on Enter', () => {
    const { all, calls } = tree({ value: 'hp' });
    const back = byLabel(all, 'Back');
    expect(back?.props['accessibilityRole']).toBe('button');
    (back?.props['onPress'] as () => void)();
    expect(calls.back).toBe(1);
    const box = all.find((e) => e.type === 'TextInput');
    expect(box?.props['autoFocus']).toBe(true);
    expect(box?.props['value']).toBe('hp');
    expect(box?.props['returnKeyType']).toBe('search');
    expect(box?.props['accessibilityLabel']).toBe('Search products');
    (box?.props['onSubmitEditing'] as () => void)();
    expect(calls.submit).toBe(1);
    (box?.props['onChangeText'] as (v: string) => void)('hp l');
    expect(calls.change).toEqual(['hp l']);
    // the back arrow comes before the box, clear after it
    const order = all.map((e) =>
      e.type === 'TextInput' ? 'box' : (e.props['accessibilityLabel'] as string | undefined),
    );
    expect(order.indexOf('Back')).toBeLessThan(order.indexOf('box'));
    expect(order.indexOf('box')).toBeLessThan(order.indexOf('Clear search'));
  });

  it('clear (×) only with text; it empties the box', () => {
    expect(byLabel(tree().all, 'Clear search')).toBeUndefined();
    const { all, calls } = tree({ value: 'hp' });
    (byLabel(all, 'Clear search')?.props['onPress'] as () => void)();
    expect(calls.clear).toBe(1);
  });

  it('the panel fills the screen under the bar', () => {
    const { all } = tree();
    expect(all.some((e) => e.type === 'Panel')).toBe(true);
    const panel = sh.SearchHistoryPanel({
      history: { recent: ['tv 43'], trending: [], brands: [], phrases: [], groups: [] },
      onPick: () => undefined,
      onRemove: () => undefined,
      onClear: () => undefined,
    }) as ReactElement<{ style: never }>;
    const s = flatten(panel.props.style);
    expect(s['flex']).toBe(1);
    expect(s['maxHeight']).toBeUndefined();
    expect(s['backgroundColor']).toBe(t.surface);
  });

  it('wiring: Home taps open the screen; the panel lives only in it; back, a search or a pick close it', () => {
    const s = src('shop/ShopScreens.tsx');
    // the band's box only opens the screen (no dropdown under it any more)
    expect(s).toMatch(/onOpen=\{\(\) => setOpen\(true\)\}/);
    expect(s).toMatch(/\{open && \(\s*<SearchScreen/);
    expect(s).toMatch(/<SearchScreen[\s\S]*?<SearchHistoryRows\s+typed=\{text\}/);
    expect(s).not.toMatch(/setFocused/);
    // App shortcuts' Search opens it too
    expect(s).toMatch(/if \(focusKey && focusKey > 0\) setOpen\(true\);/);
    expect(s).toMatch(/onBack=\{close\}/);
    expect(s).toMatch(/onSubmit=\{\(\) => search\(text\)\}/);
    expect(s).toMatch(/const search = \(raw: string\) => \{[\s\S]*?close\(\);[\s\S]*?nav\.open/);
    const ui = src('shop/ui.tsx');
    expect(ui).toMatch(/onOpen\?: \(\) => void/);
    expect(ui).toMatch(/editable=\{!onOpen\}/);
  });
});
