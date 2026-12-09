import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPLASH } from '../app.config';

const src = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');

describe('start-up screen (owner 07-12-2026: the first loading screen on an old Android phone)', () => {
  it('App shows the BootScreen while fonts load or the session is read, not a bare spinner', () => {
    const app = src('App.tsx');
    // Ruling 542: also while the start-up update check runs (at most START_UPDATE_WAIT_MS)
    expect(app).toMatch(
      /!fontsLoaded \|\| !updateChecked \|\| state\.status === 'loading'\) return <BootScreen \/>/,
    );
    expect(app).not.toContain('ActivityIndicator');
  });
  it('BootScreen: the mark centred on white, no text (fonts not loaded), spinner only when slow', () => {
    const boot = src('security/BootScreen.tsx');
    expect(boot).toContain('assets/brand/splash-icon.png');
    expect(boot).toContain('backgroundColor: ink.white');
    expect(boot).toMatch(/justifyContent: 'center'/);
    expect(boot).not.toMatch(/<Text/);
    expect(boot).toMatch(/BOOT_SPINNER_DELAY_MS = 700/);
    expect(boot).toMatch(/slow && <ActivityIndicator/);
    expect(boot).toContain('accessibilityLabel="Opening myGroNext"');
  });
});

describe('native start-up screen -> BootScreen -> app reads as one (1.1.0)', () => {
  it('BootScreen shows the same art at the same size as the native screen, and the spinner does not move it', () => {
    const boot = src('security/BootScreen.tsx');
    expect(Number(/BOOT_MARK_SIZE = (\d+);/.exec(boot)?.[1])).toBe(SPLASH.imageWidth);
    expect(SPLASH.image).toBe('./assets/brand/splash-icon.png');
    expect(SPLASH.backgroundColor).toBe('#FFFFFF');
    // out of the layout: the mark stays in the middle when the spinner appears
    expect(boot).toMatch(/spinner: \{\s*position: 'absolute'/);
    expect(boot).not.toMatch(/padding: 24/);
  });

  it('index.ts holds the native screen before the first render', () => {
    const index = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
    expect(index).toMatch(/holdSplash\(\);\s*registerRootComponent\(App\);/);
  });

  it('App releases it once the fonts are loaded and the session is read, and for the update screen', () => {
    const app = src('App.tsx');
    expect(app).toMatch(
      /const ready = fontsLoaded && updateChecked && state\.status !== 'loading';/,
    );
    expect(app).toMatch(
      /useEffect\(\(\) => \{\s*if \(ready\) releaseSplash\(\);\s*\}, \[ready\]\);/,
    );
    expect(app).toMatch(/releaseSplash\(\);\s*setUpgrade\(true\);/);
  });
});

describe('splash.ts: hold, release, and never hang', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('expo-splash-screen');
  });
  const load = async (impl: { prevent?: () => Promise<boolean>; hide?: () => void } = {}) => {
    vi.doMock('expo-splash-screen', () => ({
      preventAutoHideAsync:
        impl.prevent ??
        (() => {
          calls.push('prevent');
          return Promise.resolve(true);
        }),
      hide: impl.hide ?? (() => void calls.push('hide')),
    }));
    return import('../src/security/splash');
  };

  it('holdSplash keeps the native screen; releaseSplash hides it once', async () => {
    const m = await load();
    m.holdSplash();
    expect(calls).toEqual(['prevent']);
    m.releaseSplash();
    m.releaseSplash();
    expect(calls).toEqual(['prevent', 'hide']);
    // the safety timer finds it already released
    await vi.advanceTimersByTimeAsync(m.SPLASH_MAX_MS + 10);
    expect(calls).toEqual(['prevent', 'hide']);
  });

  it('a start that never becomes ready still loses the native screen after SPLASH_MAX_MS', async () => {
    const m = await load();
    m.holdSplash();
    expect(m.SPLASH_MAX_MS).toBe(4_000);
    await vi.advanceTimersByTimeAsync(m.SPLASH_MAX_MS - 1);
    expect(calls).toEqual(['prevent']);
    await vi.advanceTimersByTimeAsync(2);
    expect(calls).toEqual(['prevent', 'hide']);
  });

  it('a binary without the native module (1.0.1) or a failing call never throws', async () => {
    const m = await load({
      prevent: () => Promise.reject(new Error('no native module')),
      hide: () => {
        throw new Error('no native module');
      },
    });
    expect(() => m.holdSplash()).not.toThrow();
    expect(() => m.releaseSplash()).not.toThrow();
    await vi.advanceTimersByTimeAsync(m.SPLASH_MAX_MS + 10);
    const sync = await (vi.resetModules(),
    load({
      prevent: () => {
        throw new Error('sync failure');
      },
    }));
    expect(() => sync.holdSplash()).not.toThrow();
  });
});
