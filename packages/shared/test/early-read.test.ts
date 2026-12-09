import { describe, expect, it } from 'vitest';
import { createEarlyRead, EARLY_READ_MAX_AGE_MS, SIGNED_IN_HOLD_MS } from '../src/early-read.js';

describe('createEarlyRead (sign-in speed, 09-12-2026)', () => {
  it('asks at start, hands the same answer out once', async () => {
    let calls = 0;
    const r = createEarlyRead(async () => ++calls);
    r.start();
    expect(calls).toBe(1);
    const p = r.take();
    expect(p).not.toBeNull();
    await expect(p).resolves.toBe(1);
    // Once only: the next reader asks again itself.
    expect(r.take()).toBeNull();
    expect(calls).toBe(1);
  });

  it('nothing started: null', () => {
    expect(createEarlyRead(async () => 1).take()).toBeNull();
  });

  it('too old: null, so the caller asks fresh', () => {
    let t = 0;
    const r = createEarlyRead(async () => 1, { now: () => t });
    r.start();
    t = EARLY_READ_MAX_AGE_MS + 1;
    expect(r.take()).toBeNull();
  });

  it("clear() drops it (a sign-out never hands one session the other one's answer)", () => {
    const r = createEarlyRead(async () => 1);
    r.start();
    r.clear();
    expect(r.take()).toBeNull();
  });

  it('a failed read is handed out as the failure (the caller handles it as before)', async () => {
    const r = createEarlyRead(() => Promise.reject(new Error('network')));
    r.start();
    await expect(r.take()).rejects.toThrow('network');
  });

  it('a read that throws at once is a rejected promise, not a throw from start()', async () => {
    const r = createEarlyRead<number>(() => {
      throw new Error('boom');
    });
    expect(() => r.start()).not.toThrow();
    await expect(r.take()).rejects.toThrow('boom');
  });

  it('an unclaimed failure is not an unhandled rejection', async () => {
    const r = createEarlyRead(() => Promise.reject(new Error('x')));
    r.start();
    r.clear();
    await new Promise((res) => setTimeout(res, 0));
  });

  it('the tick holds for less than half the old 1.5 s', () => {
    expect(SIGNED_IN_HOLD_MS).toBeLessThanOrEqual(750);
    expect(SIGNED_IN_HOLD_MS).toBeGreaterThanOrEqual(650); // the tick is drawn by 0.65 s
  });
});
