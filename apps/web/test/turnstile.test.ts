// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Opts = {
  callback: (t: string) => void;
  sitekey: string;
  action: string;
  size?: string;
  theme?: string;
  appearance?: string;
  'before-interactive-callback'?: () => void;
  'after-interactive-callback'?: () => void;
};
let rendered: { el: HTMLElement; opts: Opts }[] = [];
const remove = vi.fn();

beforeEach(() => {
  rendered = [];
  remove.mockReset();
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
  window.turnstile = {
    render: (el: HTMLElement, opts: Opts) => {
      rendered.push({ el, opts });
      return 'w1';
    },
    remove,
  } as never;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete window.turnstile;
  document.body.innerHTML = '';
  vi.resetModules();
});

const load = () => import('../src/login/turnstile');

describe('widthFor', () => {
  it('compact only on a measured line narrower than 300 px; the hidden 1 px token page and 0 are flexible', async () => {
    const { widthFor } = await load();
    expect(widthFor(272)).toBe('compact');
    expect(widthFor(299)).toBe('compact');
    expect(widthFor(300)).toBe('flexible');
    expect(widthFor(1)).toBe('flexible');
    expect(widthFor(0)).toBe('flexible');
  });
});

describe('getTurnstileToken', () => {
  it('asks for the light theme, interaction-only, and a size that fits the form', async () => {
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const p = getTurnstileToken(slot);
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    expect(rendered[0]?.opts.theme).toBe('light');
    expect(rendered[0]?.opts.appearance).toBe('interaction-only');
    expect(rendered[0]?.opts.size).toBe('flexible'); // jsdom measures 0: not narrow
    rendered[0]?.opts.callback('tok');
    await p;
  });

  it('renders the widget inside the given slot, so a challenge is visible in the form', async () => {
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const p = getTurnstileToken(slot);
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    expect(slot.contains(rendered[0]?.el as HTMLElement)).toBe(true);
    expect(rendered[0]?.opts.action).toBe('otp_request');
    rendered[0]?.opts.callback('tok-7');
    await expect(p).resolves.toBe('tok-7');
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith('w1'));
    expect(slot.childElementCount).toBe(0);
  });

  it('gives up after 30 s: rejects and removes the widget', async () => {
    vi.useFakeTimers();
    const { getTurnstileToken, TURNSTILE_TIMEOUT_MS } = await load();
    expect(TURNSTILE_TIMEOUT_MS).toBe(30_000);
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const p = getTurnstileToken(slot);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(remove).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await caught).toBeInstanceOf(Error);
    expect(remove).toHaveBeenCalledWith('w1');
    expect(slot.childElementCount).toBe(0);
  });

  it('also gives up when the Cloudflare script never loads', async () => {
    vi.useFakeTimers();
    delete window.turnstile;
    const { getTurnstileToken } = await load();
    const caught = getTurnstileToken(document.body).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await caught).toBeInstanceOf(Error);
  });

  it('a script that loads after the timeout never renders into the removed slot', async () => {
    vi.useFakeTimers();
    const api = window.turnstile;
    delete window.turnstile;
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const caught = getTurnstileToken(slot).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await caught).toBeInstanceOf(Error);
    // Now the slow script arrives.
    window.turnstile = api;
    document.head
      .querySelector('script[src*="challenges.cloudflare.com"]')
      ?.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(rendered).toHaveLength(0);
    expect(slot.childElementCount).toBe(0);
  });

  it('tells the caller when Cloudflare asks for interaction, and when that is over', async () => {
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const onInteractive = vi.fn();
    const onInteractiveDone = vi.fn();
    const p = getTurnstileToken(slot, { onInteractive, onInteractiveDone });
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    rendered[0]?.opts['before-interactive-callback']?.();
    expect(onInteractive).toHaveBeenCalledTimes(1);
    rendered[0]?.opts['after-interactive-callback']?.();
    expect(onInteractiveDone).toHaveBeenCalledTimes(1);
    rendered[0]?.opts.callback('tok-8');
    await expect(p).resolves.toBe('tok-8');
  });

  it('warm-up: a background check that needs interaction is dropped, not shown before the tap', async () => {
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const onInteractive = vi.fn();
    const p = getTurnstileToken(slot, { wanted: () => false, onInteractive });
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    rendered[0]?.opts['before-interactive-callback']?.();
    await expect(p).rejects.toThrow('turnstile needs interaction');
    expect(onInteractive).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('w1');
    expect(slot.childElementCount).toBe(0);
  });

  it('a check someone waits for still shows its challenge', async () => {
    const { getTurnstileToken } = await load();
    const onInteractive = vi.fn();
    const p = getTurnstileToken(document.body, { wanted: () => true, onInteractive });
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    rendered[0]?.opts['before-interactive-callback']?.();
    expect(onInteractive).toHaveBeenCalledTimes(1);
    rendered[0]?.opts.callback('tok-9');
    await expect(p).resolves.toBe('tok-9');
  });

  it('a check the warmer drops (Retry, step closed) rejects and removes its widget', async () => {
    const { getTurnstileToken } = await load();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    let cancel: () => void = () => undefined;
    const p = getTurnstileToken(slot, { onCancel: (fn) => (cancel = fn) });
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    cancel();
    await expect(p).rejects.toThrow('turnstile cancelled');
    expect(remove).toHaveBeenCalledWith('w1');
    expect(slot.childElementCount).toBe(0);
  });
});
