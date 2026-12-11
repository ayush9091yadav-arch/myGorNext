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
import { SheetPresence, dimAt, inDragZone, rubberBand, sheetRelease } from '../src/ui/Sheet';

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
    // product page redesign (owner 11-12-2026): the gallery pages one photo of its own width
    expect(src('shop/ProductScreen.tsx')).toMatch(
      /const galleryW = pageWin\.wide \? galleryWidth\(pageWin\.width, pageWin\.height\) : width;/,
    );
    expect(src('shop/ProductGallery.tsx')).toMatch(/style=\{\[g\.wrap, \{ width \}\]\}/);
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

  it("review B3: the drag zone is the top 64 pt of where the panel really is, and a flick is Vaul's", () => {
    // the panel lifted by a keyboard: its top is at 300, not at the window height minus its height
    expect(inDragZone(310, 300, 64)).toBe(true);
    expect(inDragZone(364, 300, 64)).toBe(true);
    expect(inDragZone(420, 300, 64)).toBe(false);
    expect(inDragZone(200, 300, 64)).toBe(false);
    // not measured yet: never a drag
    expect(inDragZone(310, null, 64)).toBe(false);
    expect(MOTION.sheetFlick).toBeGreaterThanOrEqual(0.4);
    expect(MOTION.sheetFlick).toBeLessThanOrEqual(0.5);
    expect(sheetRelease(30, 0.2, 400)).toBe('back');
  });

  it('review S8: the dim follows the sheet: full at rest, half at half way, gone below', () => {
    expect(dimAt(0, 400)).toBe(1);
    expect(dimAt(200, 400)).toBe(0.5);
    expect(dimAt(400, 400)).toBe(0);
    expect(dimAt(-30, 400)).toBe(1);
    expect(dimAt(900, 400)).toBe(0);
  });

  it('review B2: every sheet is kept by a presence, so every close (its buttons too) plays the exit', () => {
    expect(src('Home.tsx')).toContain('<SheetPresence show={picking}>');
    expect(src('home/AnnouncementBar.tsx')).toContain(
      '<SheetPresence show={full && item !== null}>',
    );
    expect(src('shop/ProductScreen.tsx')).toContain('<SheetPresence show={!!p && sharing}>');
    expect(src('shop/BrandStoreScreen.tsx')).toContain('<SheetPresence show={menu}>');
    expect(src('prompts/AppOpenPrompts.tsx')).toContain('<SheetPresence show={popup !== null}>');
    expect(src('ordering/AddedSheet.tsx')).toContain('<SheetPresence show={added !== null}>');
    // without a renderer it is its children while shown, nothing once hidden
    expect(SheetPresence({ show: false, children: 'x' })).toBeNull();
    expect(SheetPresence({ show: true, children: 'x' })).not.toBeNull();
  });

  it('review S7: a close runs once, and the sheet takes no touch once it leaves', () => {
    const s = src('ui/Sheet.tsx');
    expect(s).toMatch(/if \(r\.current\.closing\) return;/);
    expect(s).toMatch(/pointerEvents=\{ctx\.closing \? 'none' : 'auto'\}/);
    expect(MOTION.sheetOutMs).toBeLessThanOrEqual(200);
  });

  it('review S6: no toast flash before quick suggestions, one announcement, at most about 3 s', () => {
    const s = src('ordering/AddedSheet.tsx');
    expect(s).toMatch(/const TOAST_GRACE_MS = 300;/);
    expect(s).toMatch(/announceForAccessibility\?\.\('Added to cart'\)/);
    expect(s).not.toMatch(/accessibilityLiveRegion/);
  });
});
