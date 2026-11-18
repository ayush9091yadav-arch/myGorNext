// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

type Hooks = { onInteractive?: () => void; onInteractiveDone?: () => void };
const token = vi.fn<(slot: HTMLElement, hooks?: Hooks) => Promise<string>>();
vi.mock('../src/login/turnstile', () => ({
  getTurnstileToken: (slot: HTMLElement, hooks?: Hooks) => token(slot, hooks),
}));

afterEach(() => {
  vi.resetModules();
  token.mockReset();
  delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
});

const run = async () => {
  const { runTurnstilePage } = await import('../src/turnstile-page');
  await runTurnstilePage();
};

describe('the app token page (turnstile.html)', () => {
  it('posts one token to the app', async () => {
    const postMessage = vi.fn();
    (window as { ReactNativeWebView?: unknown }).ReactNativeWebView = { postMessage };
    token.mockResolvedValue('tok-9');
    await run();
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(postMessage.mock.calls[0]?.[0] as string)).toEqual({
      type: 'turnstile',
      token: 'tok-9',
    });
  });

  it('posts an error, never a token, when the check fails', async () => {
    const postMessage = vi.fn();
    (window as { ReactNativeWebView?: unknown }).ReactNativeWebView = { postMessage };
    token.mockRejectedValue(new Error('turnstile'));
    await run();
    expect(JSON.parse(postMessage.mock.calls[0]?.[0] as string)).toEqual({
      type: 'turnstile-error',
    });
  });

  it('renders the check in the page slot, and a check that times out posts an error', async () => {
    document.body.innerHTML = '<div id="ts"></div>';
    const postMessage = vi.fn();
    (window as { ReactNativeWebView?: unknown }).ReactNativeWebView = { postMessage };
    token.mockRejectedValue(new Error('turnstile timeout'));
    await run();
    expect(token.mock.calls[0]?.[0]).toBe(document.getElementById('ts'));
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(postMessage.mock.calls[0]?.[0] as string)).toEqual({
      type: 'turnstile-error',
    });
  });

  it('tells the app to show the page while Cloudflare needs the partner', async () => {
    const postMessage = vi.fn();
    (window as { ReactNativeWebView?: unknown }).ReactNativeWebView = { postMessage };
    token.mockImplementation((_slot, hooks) => {
      hooks?.onInteractive?.();
      hooks?.onInteractiveDone?.();
      return Promise.resolve('tok-3');
    });
    await run();
    expect(postMessage.mock.calls.map((c) => JSON.parse(c[0] as string))).toEqual([
      { type: 'turnstile-interactive' },
      { type: 'turnstile-interactive-done' },
      { type: 'turnstile', token: 'tok-3' },
    ]);
  });

  it('does nothing outside the app', async () => {
    token.mockResolvedValue('tok-9');
    await run();
    expect(token).not.toHaveBeenCalled();
  });
});
