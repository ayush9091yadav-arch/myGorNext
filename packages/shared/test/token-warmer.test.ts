import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SECURITY_CHECK_RETRY_AFTER_MS,
  TokenWarmer,
  WARM_MAX_IDLE_REFRESHES,
  WARM_RETRY_DELAY_MS,
  WARM_TOKEN_FRESH_MS,
  type WarmRun,
} from '../src/token-warmer.js';

/** A fake check: each run waits until the test settles it. */
function checks() {
  const runs: {
    ctx: WarmRun;
    resolve: (t: string) => void;
    reject: (e: Error) => void;
    cancelled: boolean;
  }[] = [];
  const run = (ctx: WarmRun) =>
    new Promise<string>((resolve, reject) => {
      const r = { ctx, resolve, reject, cancelled: false };
      ctx.onCancel(() => {
        r.cancelled = true;
      });
      runs.push(r);
    });
  return { runs, run };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('TokenWarmer', () => {
  it('defaults: a token is kept 4 min (valid ~5), Retry after 10 s', () => {
    expect(WARM_TOKEN_FRESH_MS).toBe(240_000);
    expect(WARM_TOKEN_FRESH_MS).toBeLessThan(300_000);
    expect(SECURITY_CHECK_RETRY_AFTER_MS).toBe(10_000);
    expect(WARM_MAX_IDLE_REFRESHES).toBe(5);
  });

  it('warm() starts one check in the background; take() then gets the ready token at once', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    w.warm();
    expect(c.runs).toHaveLength(1);
    expect(c.runs[0]?.ctx.wanted()).toBe(false);
    c.runs[0]?.resolve('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(w.ready).toBe(true);
    await expect(w.take()).resolves.toBe('t1');
    // Single use: the token is gone and a fresh check runs for the next request.
    expect(w.ready).toBe(false);
    expect(c.runs).toHaveLength(2);
  });

  it('a token is never handed out twice', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    c.runs[0]?.resolve('t1');
    await vi.advanceTimersByTimeAsync(0);
    const a = w.take();
    const b = w.take();
    await expect(a).resolves.toBe('t1');
    c.runs[1]?.resolve('t2');
    await expect(b).resolves.toBe('t2');
  });

  it('with no token ready, take() waits for the check in progress (and marks it wanted)', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    const p = w.take();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.runs).toHaveLength(1);
    expect(c.runs[0]?.ctx.wanted()).toBe(true);
    c.runs[0]?.resolve('t1');
    await expect(p).resolves.toBe('t1');
  });

  it('take() without warm() starts a check, as before', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    const p = w.take();
    expect(c.runs).toHaveLength(1);
    c.runs[0]?.resolve('t1');
    await expect(p).resolves.toBe('t1');
  });

  it('a failed check rejects the waiting take(); the next take() starts a new check', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    const p = w.take();
    c.runs[0]?.reject(new Error('turnstile timeout'));
    await expect(p).rejects.toThrow('turnstile timeout');
    const q = w.take();
    expect(c.runs).toHaveLength(2);
    c.runs[1]?.resolve('t2');
    await expect(q).resolves.toBe('t2');
  });

  it('a background check that fails is quiet, tried once more after 3 s, then left alone', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    c.runs[0]?.reject(new Error('turnstile'));
    await vi.advanceTimersByTimeAsync(WARM_RETRY_DELAY_MS - 1);
    expect(c.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.runs).toHaveLength(2); // sign-in speed 09-12-2026: one quiet retry
    c.runs[1]?.reject(new Error('turnstile'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.runs).toHaveLength(2);
    expect(w.running).toBe(false);
  });

  it('the quiet retry gives the tap a token', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    c.runs[0]?.reject(new Error('turnstile'));
    await vi.advanceTimersByTimeAsync(WARM_RETRY_DELAY_MS);
    c.runs[1]?.resolve('tok-2');
    await vi.advanceTimersByTimeAsync(0);
    expect(w.ready).toBe(true);
    await expect(w.take()).resolves.toBe('tok-2');
  });

  it('a check a tap was waiting for fails: the tap gets the error and nothing retries quietly', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    const p = w.take();
    c.runs[0]?.reject(new Error('turnstile'));
    await expect(p).rejects.toThrow('turnstile');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.runs).toHaveLength(1);
  });

  it('stop() cancels a pending quiet retry; backgroundRetries 0 turns it off', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    w.warm();
    c.runs[0]?.reject(new Error('turnstile'));
    w.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.runs).toHaveLength(1);
    const c2 = checks();
    const w2 = new TokenWarmer({ run: c2.run, backgroundRetries: 0 });
    w2.warm();
    c2.runs[0]?.reject(new Error('turnstile'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c2.runs).toHaveLength(1);
  });

  it('retry() drops the check in progress; the waiting take() gets the new check token', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    const p = w.take();
    w.retry();
    expect(c.runs[0]?.cancelled).toBe(true);
    expect(c.runs).toHaveLength(2);
    expect(c.runs[1]?.ctx.wanted()).toBe(true);
    // The dropped check answering late changes nothing.
    c.runs[0]?.resolve('old');
    c.runs[1]?.resolve('new');
    await expect(p).resolves.toBe('new');
  });

  it('a ready token is replaced before it expires, a few times, then the warmer goes idle', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run, maxIdleRefreshes: 2 });
    w.warm();
    c.runs[0]?.resolve('t1');
    await vi.advanceTimersByTimeAsync(WARM_TOKEN_FRESH_MS - 1);
    expect(w.ready).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.ready).toBe(false);
    expect(c.runs).toHaveLength(2);
    c.runs[1]?.resolve('t2');
    await vi.advanceTimersByTimeAsync(WARM_TOKEN_FRESH_MS);
    expect(c.runs).toHaveLength(3);
    c.runs[2]?.resolve('t3');
    await vi.advanceTimersByTimeAsync(WARM_TOKEN_FRESH_MS);
    // Two refreshes used: no more background checks, and no stale token is kept.
    expect(c.runs).toHaveLength(3);
    expect(w.ready).toBe(false);
    // A tap still works: it waits for a fresh check.
    const p = w.take();
    expect(c.runs).toHaveLength(4);
    c.runs[3]?.resolve('t4');
    await expect(p).resolves.toBe('t4');
  });

  it('stop() drops everything and a waiting take() rejects', async () => {
    const c = checks();
    const w = new TokenWarmer({ run: c.run });
    const p = w.take();
    w.stop();
    expect(c.runs[0]?.cancelled).toBe(true);
    await expect(p).rejects.toThrow('turnstile');
    w.warm();
    expect(c.runs).toHaveLength(1);
  });

  it('a check that throws at once is a failed check', async () => {
    const w = new TokenWarmer({
      run: () => {
        throw new Error('turnstile site key missing');
      },
    });
    await expect(w.take()).rejects.toThrow('site key');
  });
});
