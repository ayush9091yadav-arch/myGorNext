import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

/** The effects the hook registers, with their dependency lists (React re-runs one on a change). */
const effects: { fn: () => void | (() => void); deps: unknown[] }[] = [];
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useEffect: (fn: () => void | (() => void), deps: unknown[]) => void effects.push({ fn, deps }),
}));
vi.mock('react-native', () => ({ ...rnMock(), Platform: { OS: 'android' } }));
const cap = {
  addScreenshotListener: vi.fn(() => ({ remove: vi.fn() })),
  allowScreenCaptureAsync: vi.fn(() => Promise.resolve()),
  preventScreenCaptureAsync: vi.fn(() => Promise.resolve()),
  enableAppSwitcherProtectionAsync: vi.fn(() => Promise.resolve()),
  disableAppSwitcherProtectionAsync: vi.fn(() => Promise.resolve()),
};
vi.mock('expo-screen-capture', () => cap);
vi.mock('../src/api/client', () => ({ apiPost: vi.fn(() => Promise.resolve(undefined)) }));

const { useProtectedScreen } = await import('../src/security/protect');

describe('useProtectedScreen (Ruling 220)', () => {
  it('L2: audit=false blocks capture but registers no screenshot report', () => {
    effects.length = 0;
    cap.addScreenshotListener.mockClear();
    cap.preventScreenCaptureAsync.mockClear();
    useProtectedScreen('home', false);
    const [block, listen] = effects;
    block!.fn();
    listen!.fn();
    expect(cap.preventScreenCaptureAsync).toHaveBeenCalledTimes(1);
    expect(cap.addScreenshotListener).not.toHaveBeenCalled();
    effects.length = 0;
    cap.preventScreenCaptureAsync.mockClear();
  });

  it('keeps the block on between two protected screens; only the listener follows the name', () => {
    useProtectedScreen('home');
    useProtectedScreen('shop');
    const [blockHome, listenHome, blockShop, listenShop] = effects;
    // The block's dependencies do not change from Home to Shop, so React never lifts it between.
    expect(blockHome!.deps).toEqual(blockShop!.deps);
    expect(listenHome!.deps).not.toEqual(listenShop!.deps);

    const lift = blockHome!.fn();
    expect(cap.preventScreenCaptureAsync).toHaveBeenCalledTimes(1);
    expect(cap.addScreenshotListener).not.toHaveBeenCalled();
    listenHome!.fn();
    expect(cap.addScreenshotListener).toHaveBeenCalledTimes(1);
    expect(cap.allowScreenCaptureAsync).not.toHaveBeenCalled();
    if (typeof lift === 'function') lift();
    expect(cap.allowScreenCaptureAsync).toHaveBeenCalledTimes(1);
  });

  it('does nothing on an unprotected screen', () => {
    effects.length = 0;
    vi.clearAllMocks();
    useProtectedScreen(null);
    for (const e of effects) e.fn();
    expect(cap.preventScreenCaptureAsync).not.toHaveBeenCalled();
    expect(cap.addScreenshotListener).not.toHaveBeenCalled();
  });
});
