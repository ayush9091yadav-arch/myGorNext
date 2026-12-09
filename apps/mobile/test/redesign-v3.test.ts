import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  Animated: { View: 'Animated.View', Value: class {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove() {} }),
  },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  PixelRatio: { get: () => 3 },
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
  Rect: 'Rect',
  Ellipse: 'Ellipse',
  Path: 'Path',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('../src/api/client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  ApiError: class extends Error {},
  PORTAL_ORIGIN: 'https://my.gronext.in',
  apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
}));

import { brandInitials } from '../src/home/Hero';
import { MOTION } from '../src/ui/motion';
import { rubberBand, sheetRelease } from '../src/ui/Sheet';

const src = (p: string) => readFileSync(join(__dirname, '../src', p), 'utf8');

describe('redesign v3 (proposed Ruling 553): sheets, motion values, small fixes', () => {
  it('a sheet closes past 40% or on a downward flick, else springs back', () => {
    expect(sheetRelease(161, 0, 400)).toBe('close');
    expect(sheetRelease(120, 0, 400)).toBe('back');
    expect(sheetRelease(30, 0.5, 400)).toBe('close');
    expect(sheetRelease(-30, 0.5, 400)).toBe('back');
    expect(sheetRelease(50, 0, 0)).toBe('back');
  });

  it('pulled past the top the sheet gives less and less', () => {
    const a = rubberBand(50, 400);
    const b = rubberBand(200, 400);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(50);
    expect(b - a).toBeLessThan(150);
  });

  it('motion stays short: nothing over 320 ms, the pop under 1.2', () => {
    for (const k of [
      'pressInMs',
      'pressOutMs',
      'tabMs',
      'foldMs',
      'sheetInMs',
      'sheetOutMs',
      'toastInMs',
      'toastOutMs',
      'staggerMs',
    ] as const)
      expect(MOTION[k]).toBeLessThanOrEqual(320);
    expect(MOTION.popScale).toBeLessThan(1.2);
    expect(MOTION.toastOutMs).toBeLessThan(MOTION.toastInMs);
    expect(MOTION.sheetOutMs).toBeLessThan(MOTION.sheetInMs);
  });

  it('a brand circle without a logo shows two initials, never a broken name', () => {
    expect(brandInitials('Elmstrad')).toBe('EL');
    expect(brandInitials('Blue Star')).toBe('BS');
    expect(brandInitials('  lg ')).toBe('LG');
  });

  it('the iPad product photo strip is one photo wide at every width', () => {
    expect(src('shop/ProductScreen.tsx')).toMatch(
      /centred \? \[\{ width: w \}, p_\.centred\] : \{ width: w \}/,
    );
  });

  it('the cart saving line keeps its room, so the lines never jump', () => {
    const s = src('ordering/CartScreen.tsx');
    expect(s).toMatch(/pending > 0 \? null : c\.quiet/);
    expect(s).toMatch(/quiet: \{ opacity: 0 \}/);
  });

  it('no sheet slides its dim layer: no Modal uses animationType="slide" any more', () => {
    for (const f of [
      'home/FirmSwitch.tsx',
      'home/AnnouncementBar.tsx',
      'shop/ShareCardSheet.tsx',
      'prompts/AppOpenPrompts.tsx',
      'shop/BrandStoreScreen.tsx',
      'ordering/AddedSheet.tsx',
    ])
      expect(src(f)).not.toMatch(/animationType="slide"/);
  });
});
