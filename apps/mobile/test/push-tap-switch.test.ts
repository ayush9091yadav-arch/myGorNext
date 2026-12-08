import type { PushData } from '@mygronext/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPendingNotice,
  onPendingNotice,
  peekPendingNotice,
  routeNotice,
  setPendingNotice,
  type NoticeDeps,
} from '../src/push/pending';
import { startTapFeed } from '../src/push/tap-feed';

// Owner 08-12-2026: a tap on store B's order while the app was on store A did nothing. A Home is
// modelled here as: me + the three things it does (switch, open list, open notice). A switch
// remounts a new Home on the new firm, as the session does (key = epoch + firm id).
const N = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
const A = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
const B = '1b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2b';
const C = '2b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2c';
const firms = [{ id: A }, { id: B }];
const meOf = (id: string) => ({ firm: { id }, firms });
const tap: PushData = { n: N, firm: B };

/** A tiny signed-in session: one Home at a time, remounted on the switched firm. */
function app(start: string, opts: { failSwitch?: boolean } = {}) {
  const log: string[] = [];
  const s = { firm: start, release: null as null | (() => void), switches: 0 };
  const deps: NoticeDeps = {
    async switchTo(id) {
      s.switches += 1;
      log.push(`switch:${id}`);
      if (opts.failSwitch) return false;
      await new Promise<void>((r) => (s.release = r));
      s.firm = id; // the session remounts a Home on the new firm; its mount runs the notice
      routeNotice(meOf(s.firm), deps);
      return true;
    },
    open(n) {
      log.push(n === null ? 'list' : `open:${n}`);
    },
  };
  const mount = () => routeNotice(meOf(s.firm), deps);
  const finishSwitch = async () => {
    s.release?.();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { s, log, mount, deps, finishSwitch };
}

beforeEach(() => clearPendingNotice());

describe('a tapped notice (Ruling 326, amended 08-12-2026)', () => {
  it('backgrounded on store A, tap for store B: switches to B, opens the order, once', async () => {
    const a = app(A);
    const off = onPendingNotice(a.mount);
    setPendingNotice(tap);
    a.mount(); // the live tap reaches the Home
    await a.finishSwitch();
    expect(a.log).toEqual([`switch:${B}`, `open:${N}`]);
    expect(peekPendingNotice()).toBeNull();
    a.mount(); // a later re-run opens nothing more
    expect(a.log).toHaveLength(2);
    off();
  });

  it('a tap that arrived before any Home (cold start, still loading) opens when Home mounts', async () => {
    setPendingNotice(tap); // initialTap resolved while the boot screen showed
    const a = app(A);
    a.mount();
    await a.finishSwitch();
    expect(a.log).toEqual([`switch:${B}`, `open:${N}`]);
  });

  it('the 5-minute /me re-check during the switch (new me object) does not lose the notice', async () => {
    const a = app(A);
    setPendingNotice(tap);
    a.mount();
    a.mount(); // re-check: Home effect re-runs with a fresh me while the switch is in flight
    a.mount();
    expect(a.s.switches).toBe(1);
    expect(peekPendingNotice()).toEqual(tap); // not dropped by the repeat call
    await a.finishSwitch();
    expect(a.log).toEqual([`switch:${B}`, `open:${N}`]);
  });

  it('a tap for the open store opens the notice', () => {
    const a = app(B);
    setPendingNotice(tap);
    a.mount();
    expect(a.log).toEqual([`open:${N}`]);
  });

  it('a tap for a store that is not mine opens the list', () => {
    const a = app(A);
    setPendingNotice({ n: N, firm: C });
    a.mount();
    expect(a.log).toEqual(['list']);
    expect(a.s.switches).toBe(0);
  });

  it('a switch that fails opens the list and drops the notice', async () => {
    const a = app(A, { failSwitch: true });
    setPendingNotice(tap);
    a.mount();
    await a.finishSwitch();
    expect(a.log).toEqual([`switch:${B}`, 'list']);
    expect(peekPendingNotice()).toBeNull();
  });

  it('the same tap delivered by the live event and the last-response read is one tap', () => {
    const seen = vi.fn();
    const off = onPendingNotice(seen);
    setPendingNotice(tap, 1000);
    setPendingNotice(tap, 1500);
    expect(seen).toHaveBeenCalledTimes(1);
    clearPendingNotice();
    setPendingNotice(tap, 1000);
    setPendingNotice(tap, 9000); // a real second tap, later
    expect(seen).toHaveBeenCalledTimes(3);
    off();
  });
});

describe('the tap feed', () => {
  function feed(initial: (PushData | null)[]) {
    const q = [...initial];
    let live: ((d: PushData) => void) | null = null;
    let front: (() => void) | null = null;
    const set = vi.fn();
    const stop = startTapFeed(
      {
        onTap: (cb) => ((live = cb), () => (live = null)),
        initialTap: async () => q.shift() ?? null,
      },
      (cb) => ((front = cb), () => (front = null)),
      set,
    );
    return {
      set,
      stop,
      live: () => live,
      front: () => front,
      push: (d: PushData | null) => q.push(d),
    };
  }

  it('cold start: the tap that started the app is read once at start', async () => {
    const f = feed([tap]);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.set).toHaveBeenCalledWith(tap);
    f.stop();
  });

  it('a live event lost while the app slept is found when the app comes to the front', async () => {
    const f = feed([null]);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.set).not.toHaveBeenCalled();
    f.push(tap); // the phone kept it as its last response
    f.front()?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.set).toHaveBeenCalledWith(tap);
    f.stop();
    expect(f.live()).toBeNull();
    expect(f.front()).toBeNull();
  });

  it('live taps go straight to pending', () => {
    const f = feed([null]);
    f.live()?.(tap);
    expect(f.set).toHaveBeenCalledWith(tap);
    f.stop();
  });
});
