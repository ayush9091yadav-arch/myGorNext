import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

// Android review (owner 11-12-2026): shape ripple, quick links, compact Home tiles, the sheet.
vi.mock('react-native', () => ({ ...rnMock(), processColor: (c: unknown) => c }));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
}));

const read = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

describe('press feedback keeps the control shape', () => {
  it('a rounded control gets its corners, a square one none', async () => {
    const { rippleCorners } = await import('../src/ui/Press');
    expect(rippleCorners({ borderRadius: 999, padding: 4 })).toEqual({ borderRadius: 999 });
    expect(rippleCorners([{ borderTopLeftRadius: 16 }, { borderTopRightRadius: 16 }])).toEqual({
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
    });
    expect(rippleCorners(({ pressed }) => ({ borderRadius: pressed ? 8 : 8 }))).toEqual({
      borderRadius: 8,
    });
    expect(rippleCorners({ padding: 4 })).toBeNull();
    expect(rippleCorners(undefined)).toBeNull();
  });

  it('never sends a null number to the native ripple (a null rippleRadius crashed the app)', async () => {
    const { rippleNative } = await import('../src/ui/Press');
    const plain = rippleNative({ color: '#00000014' });
    expect(plain).not.toHaveProperty('rippleRadius');
    expect(plain).not.toHaveProperty('alpha');
    expect(Object.values(plain)).not.toContain(null);
    expect(plain['type']).toBe('RippleAndroid');
    expect(plain['borderless']).toBe(false);
    expect(rippleNative({ color: '#00000014', radius: 20 })['rippleRadius']).toBe(20);
  });
  it('the Android tab bar is Material 3: 64 dp tab (the iOS pill height), 56 x 28 indicator that grows, ripple in the pill', () => {
    const src = read('account/TabBar.tsx');
    expect(src).toMatch(/tabM3: \{ flex: 1, height: 64/);
    expect(src).toMatch(
      /mIndicator: \{ width: 56, height: 28, borderRadius: 14, overflow: 'hidden' \}/,
    );
    expect(src).toMatch(/scaleX: sel\.interpolate/);
    expect(src).toMatch(/android_ripple=\{NO_RIPPLE\}/);
  });
});

describe('Home', () => {
  it('quick links: Buy again, Orders, Total Receivable, Letters, New launches, by permission', async () => {
    const { quickLinks } = await import('../src/home/QuickRow');
    const all = quickLinks({
      catalogue: true,
      order: true,
      orders: true,
      receivable: true,
      letters: true,
    });
    expect(all.map((l) => l.label)).toEqual([
      'Buy again',
      'Orders',
      'Total Receivable',
      'Letters',
      'New launches',
    ]);
    expect(all.some((l) => /Outstanding/.test(l.label))).toBe(false);
    const viewer = quickLinks({
      catalogue: true,
      order: false,
      orders: false,
      receivable: true,
      letters: false,
    });
    expect(viewer.map((l) => l.label)).toEqual([
      'Bought before',
      'Total Receivable',
      'New launches',
    ]);
  });
  it('Home product rows use the compact tile, about 2.5 across', () => {
    expect(read('shop/ui.tsx')).toMatch(/useCardRow\(2, 4, home \? 'half' : undefined\)/);
    expect(read('account/ui.tsx')).toMatch(/\(full \+ 0\.5\)/);
  });
});

describe('Added to cart sheet', () => {
  it('its head sits above the scroller and drags; prices in whole rupees', () => {
    const src = read('ordering/AddedSheet.tsx');
    expect(src).toMatch(
      /<AddedSheetView part="head" \{\.\.\.view\} \/>[\s\S]{0,40}<\/View>\s*<ScrollView/,
    );
    expect(src).toMatch(/dragArea=\{headH\}/);
    expect(src).toMatch(/<WholePrice\.Provider value>/);
  });
});
