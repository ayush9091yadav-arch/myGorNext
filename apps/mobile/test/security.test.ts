import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { rnMock, walk } from './rn-shim';

const posts: unknown[][] = [];
vi.mock('react-native', () => ({ ...rnMock(), Platform: { OS: 'android' } }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '0.1.0', android: { package: 'in.gronext.my' }, extra: {} } },
}));
vi.mock('expo-screen-capture', () => ({
  addScreenshotListener: vi.fn(() => ({ remove: vi.fn() })),
  allowScreenCaptureAsync: vi.fn(() => Promise.resolve()),
  preventScreenCaptureAsync: vi.fn(() => Promise.resolve()),
  enableAppSwitcherProtectionAsync: vi.fn(() => Promise.resolve()),
  disableAppSwitcherProtectionAsync: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/api/client', () => ({
  apiPost: vi.fn((...a: unknown[]) => {
    posts.push(a);
    return Promise.resolve(undefined);
  }),
}));
vi.mock('../assets/brand/mygronext-lockup-light.png', () => ({ default: 1 }));

const { reportScreenshot, resetScreenshotReports } = await import('../src/security/protect');
const { UPGRADE_TEXT, UPGRADE_TITLE, UpgradeScreen, storeLink } =
  await import('../src/security/UpgradeScreen');

const texts = (node: unknown): string[] =>
  walk(node)
    .filter((e) => e.type === 'Text')
    .flatMap((e) => [e.props.children].flat())
    .filter((c): c is string => typeof c === 'string');

describe('screenshot audit (Ruling 221)', () => {
  it('posts the screen and platform only, at most once every 5 seconds', async () => {
    resetScreenshotReports();
    posts.length = 0;
    expect(await reportScreenshot('outstanding', 100_000)).toBe(true);
    expect(await reportScreenshot('outstanding', 102_000)).toBe(false);
    expect(await reportScreenshot('documents', 106_000)).toBe(true);
    expect(posts.map((p) => [p[0], p[1]])).toEqual([
      ['/me/screen-capture', { screen: 'outstanding', platform: 'android' }],
      ['/me/screen-capture', { screen: 'documents', platform: 'android' }],
    ]);
  });
});

describe('upgrade screen (Ruling 226)', () => {
  it('links to the store page the build knows', () => {
    expect(storeLink('android', 'in.gronext.my', undefined)).toEqual({
      label: 'Open Play Store',
      url: 'market://details?id=in.gronext.my',
    });
    expect(storeLink('ios', 'in.gronext.my', undefined)).toBeNull();
    expect(storeLink('ios', undefined, '123456789')?.url).toBe(
      'itms-apps://apps.apple.com/app/id123456789',
    );
    expect(storeLink('ios', undefined, 'x')).toBeNull();
    expect(storeLink('web', 'in.gronext.my', '123456789')).toBeNull();
  });

  it('says what to do and offers the store and a call, nothing else', () => {
    const t = texts(UpgradeScreen());
    expect(t).toEqual([UPGRADE_TITLE, UPGRADE_TEXT, 'Open Play Store', 'Call GroNext']);
  });
});

describe('protected screens (Ruling 220)', async () => {
  const { protectedScreenFor } = await import('../src/security/screens');
  it('protects every screen with amounts or prices, and nothing else', () => {
    expect(protectedScreenFor('home', null, undefined)).toBe('home');
    expect(protectedScreenFor('home', 'notifications', undefined)).toBe('home'); // L2
    expect(protectedScreenFor('account', 'report', undefined)).toBeNull();
    expect(protectedScreenFor('shop', null, 'shop')).toBe('shop');
    expect(protectedScreenFor('shop', null, 'products')).toBe('shop');
    expect(protectedScreenFor('shop', null, 'bought')).toBe('shop');
    expect(protectedScreenFor('shop', null, 'product')).toBe('product');
    expect(protectedScreenFor('shop', null, 'offer')).toBe('offers');
    // Ruling 233: Account shows the outstanding total and cheques in hand (Ruling 399: no ledger).
    for (const t of ['outstanding', 'documents', 'account'] as const)
      expect(protectedScreenFor(t, null, undefined)).toBe(t);
    expect(protectedScreenFor('account', 'report', undefined)).toBeNull();
  });

  it('Home wires the block and the version header, and no watermark (Ruling 339)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/Home.tsx', import.meta.url).pathname, 'utf8');
    expect(src).toMatch(/useProtectedScreen\(shielded\)/);
    expect(src).not.toMatch(/Watermark/);
    expect(src).toMatch(/authorization: `Bearer \$\{sid\}`, \.\.\.appHeaders\(\)/);
  });
});

describe('review P0 63: /me refused as busy', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
  it('a 429 is the busy screen (logo, countdown, Try again), never "check your connection"', () => {
    expect(src('session.tsx')).toMatch(/rate_limited'\s*\?\s*\{ status: 'busy'/);
    expect(src('App.tsx')).toMatch(/status === 'busy'[\s\S]{0,80}<BusyScreen/);
    const busy = src('security/BusyScreen.tsx');
    expect(busy).toContain('busyCountdown(left)');
    expect(busy).toContain('Try again');
    expect(busy).toContain('accessibilityLabel="myGroNext"');
    // review P1: the standard main button (the login's Button, the standard yellow)
    expect(busy).toMatch(/<Button label="Try again" onPress=\{onRetry\}/);
    expect(src('login/ui.tsx')).toMatch(/backgroundColor: tokens\.btnPrimary/);
    expect(busy).not.toMatch(/connection/i);
  });
});
