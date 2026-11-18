// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const token = vi.fn<() => Promise<string>>();
vi.mock('../src/login/turnstile', () => ({ getTurnstileToken: () => token() }));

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

  it('does nothing outside the app', async () => {
    token.mockResolvedValue('tok-9');
    await run();
    expect(token).not.toHaveBeenCalled();
  });
});
