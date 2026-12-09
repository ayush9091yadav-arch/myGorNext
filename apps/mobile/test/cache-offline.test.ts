import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryCache, persistableOffline, type Cart, type CartLine } from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({ ...rnMock() }));
vi.mock('../src/api/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
}));

const vault = await import('../src/offline/vault');
const oc = await import('../src/ordering/offline-cart');
const bar = await import('../src/offline/OfflineBar');

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

/** An in-memory private file and key store, as the phone's would be. */
function phone(sid: string | null = 'sid-A') {
  const st = { file: null as Uint8Array | null, key: null as string | null, sid, writes: 0 };
  let n = 0;
  const v = vault.createVault({
    file: {
      read: async () => st.file,
      write: async (b) => {
        st.writes += 1;
        st.file = b.slice();
      },
      remove: async () => {
        st.file = null;
      },
    },
    key: {
      get: async () => st.key,
      set: async (h) => {
        st.key = h;
      },
      clear: async () => {
        st.key = null;
      },
    },
    session: async () => st.sid,
    // Deterministic in tests only; the app uses secureRandom.
    random: (k) => Uint8Array.from({ length: k }, () => (n = (n * 31 + 7) % 251)),
  });
  return { st, v };
}

const MONEY = {
  '/account/outstanding': {
    data: {
      data: { outstanding: '123456.78', party: 'Shree Traders' },
      asOf: '2026-11-23T06:30:00Z',
    },
    asOf: '2026-11-23T06:30:00Z',
    fetchedAt: 1_000,
  },
  '/documents?from=2026-04-01&to=2026-11-23': {
    data: { data: { items: [{ number: 'IN-2001', total: '98765.43' }] }, asOf: 'x' },
    fetchedAt: 1_000,
  },
};

const hasText = (bytes: Uint8Array | null, s: string) =>
  bytes !== null && Buffer.from(bytes).includes(Buffer.from(s, 'utf8'));

describe('the encrypted offline file (Ruling 396)', () => {
  it('round trip: what is saved loads back, for the same session', async () => {
    const { st, v } = phone();
    await v.save(MONEY);
    expect(st.key).toMatch(/^[0-9a-f]{64}$/);
    expect(await v.load()).toEqual(MONEY);
  });

  it('money data is never written in plain text (figures, names, numbers, keys)', async () => {
    const { st, v } = phone();
    await v.save(MONEY);
    for (const s of [
      '123456.78',
      'Shree Traders',
      'IN-2001',
      '98765.43',
      'outstanding',
      'documents',
    ])
      expect(hasText(st.file, s), s).toBe(false);
    // The key never touches the file; the bearer is not in it either.
    expect(hasText(st.file, st.key ?? '')).toBe(false);
    expect(hasText(st.file, 'sid-A')).toBe(false);
    expect(st.file?.[0]).toBe(1);
  });

  it('a file written for another session (firm switch, other person) does not open and is wiped', async () => {
    const { st, v } = phone('sid-A');
    await v.save(MONEY);
    st.sid = 'sid-B';
    expect(await v.load()).toBeNull();
    expect(st.file).toBeNull();
    expect(st.key).toBeNull();
  });

  it('a tampered file or a lost key reads as nothing and is removed', async () => {
    const a = phone();
    await a.v.save(MONEY);
    const f = a.st.file as Uint8Array;
    f[f.length - 1] = (f[f.length - 1] ?? 0) ^ 1;
    expect(await a.v.load()).toBeNull();
    expect(a.st.file).toBeNull();
    const b = phone();
    await b.v.save(MONEY);
    b.st.key = null;
    expect(await b.v.load()).toBeNull();
    expect(b.st.file).toBeNull();
  });

  it('signed out: nothing is read or written', async () => {
    const { st, v } = phone(null);
    await v.save(MONEY);
    expect(st.writes).toBe(0);
    expect(await v.load()).toBeNull();
  });

  it('wipe on logout / 401 / firm switch: the cache drops memory, the file and the key', async () => {
    const { st, v } = phone();
    const c = new QueryCache({ storage: v, persist: persistableOffline });
    await c.fetch('/account/outstanding', () => Promise.resolve(MONEY['/account/outstanding']));
    await c.fetch('/catalogue/products/p1', () => Promise.resolve({ data: { name: 'Nimbus' } }));
    await c.fetch('/team', () => Promise.resolve({ data: { phone: '+910000000000' } }));
    await c.flush();
    expect(st.file).not.toBeNull();
    // Only the allowed reads went to disk (never the team).
    const back = await v.load();
    // (plus the contact-time marker of the 48-hour offline limit: a time, no data)
    expect(Object.keys(back ?? {}).sort()).toEqual([
      '/__contact',
      '/account/outstanding',
      '/catalogue/products/p1',
    ]);
    await c.clear();
    expect(c.size).toBe(0);
    expect(st.file).toBeNull();
    expect(st.key).toBeNull();
    // A fresh start for the next person finds nothing.
    const next = new QueryCache({ storage: v, persist: persistableOffline });
    expect(await next.hydrate()).toBe(false);
    expect(next.size).toBe(0);
  });

  it('the app wipes on sign-out (any 401 included) and on a firm switch, and loads only after', () => {
    const s = src('session.tsx');
    // signedOut (logout, a 401 from any call, no session at start) wipes the saved copies.
    expect(s).toMatch(/const signedOut = useCallback\(\(\) => \{[\s\S]*?void wipeOffline\(\);/);
    expect(s).toMatch(
      /setOnUnauthenticated\(\(\) => \{\s*if \(signedInRef\.current\) signedOut\(\);/,
    );
    // A firm switch drops the old firm's tree and its saved copies.
    expect(s).toMatch(/const drop = useCallback\(\(\) => \{[\s\S]*?void wipeOffline\(\);/);
    expect(s).toMatch(/openFirm\(firmId, \{ drop, reload \}\)/);
    // Ruling 455: the admin's clear (`me.clearCache`) wipes the PDFs and the saved copies before
    // the fresh `/me` is kept, and remounts an open tree; no logout, no token change.
    const clear = /if \(me\.clearCache === true\) \{([\s\S]*?)\n {6}\}/.exec(s)?.[1];
    expect(clear).toBeDefined();
    expect(clear).toMatch(/clearPdfs\(\);\s*await wipeOffline\(\);/);
    expect(clear).toMatch(/if \(signedInRef\.current\) setEpoch\(\(e\) => e \+ 1\)/);
    expect(clear).not.toMatch(/logout|tokenStore|setState/);
    expect(s.indexOf('if (me.clearCache === true)')).toBeLessThan(
      s.indexOf('queryCache.set(ME_KEY, { data: me });'),
    );
    // The saved copies are loaded before `/me`, and opened offline only on a network error.
    expect(s).toMatch(/queryCache\.hydrate\(\)\.finally\(\(\) => void reload\(\)\)/);
    expect(s).toMatch(/err\.code === 'network' \? savedMe\(\) : null/);
    expect(src('offline/cache.ts')).toMatch(
      /export const wipeOffline = \(\): Promise<void> => queryCache\.clear\(\);/,
    );
  });

  it('secureRandom: the platform CSPRNG, else native UUIDs hashed, never Math.random', () => {
    const g = globalThis as { crypto?: unknown; expo?: unknown };
    const saved = g.crypto;
    try {
      Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
      let i = 0;
      g.expo = { uuidv4: () => `0b8f2a9e-3c1d-4e5f-8a7b-${String(i++).padStart(12, '0')}` };
      const a = vault.secureRandom(32);
      const b = vault.secureRandom(12);
      expect(a).toHaveLength(32);
      expect(b).toHaveLength(12);
      expect(Buffer.from(a).equals(Buffer.from(b.subarray(0, 12)))).toBe(false);
      g.expo = undefined;
      expect(() => vault.secureRandom(8)).toThrow('no secure random source');
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true });
      g.expo = undefined;
    }
    expect(vault.secureRandom(16)).toHaveLength(16);
    expect(src('offline/vault.ts')).not.toMatch(/Math\.random/);
  });

  it('utf8 by hand matches the platform for rupees, Hindi and emoji', () => {
    const s = '₹1,23,456.78 · शिवम · 🙂 · "q"';
    expect(Buffer.from(vault.utf8ToBytes(s)).equals(Buffer.from(s, 'utf8'))).toBe(true);
    expect(vault.utf8Decode(Buffer.from(s, 'utf8'))).toBe(s);
  });
});

describe('the offline bar (Ruling 396)', () => {
  afterEach(() => vi.useRealTimers());
  const view = (p: { offline: boolean; savedAt: number | null }) =>
    (bar.OfflineBarView as (x: typeof p) => ReactElement | null)(p);
  const text = (n: unknown): string =>
    n && typeof n === 'object' && 'props' in n
      ? [(n as ReactElement<{ children?: unknown }>).props.children]
          .flat()
          .map((c) => (typeof c === 'string' ? c : text(c)))
          .join('')
      : '';

  it('nothing while online; the saved time while offline', () => {
    expect(view({ offline: false, savedAt: 1 })).toBeNull();
    const at = new Date(2026, 10, 23, 14, 5).getTime();
    const el = view({ offline: true, savedAt: at });
    expect(el?.props).toMatchObject({ accessibilityRole: 'alert' });
    expect(text(el)).toBe('Can’t reach myGroNext · showing saved info from 23-11 14:05');
    expect(text(view({ offline: true, savedAt: null }))).toBe('Can’t reach myGroNext');
  });

  it('Home shows it in the top band', () => {
    expect(src('Home.tsx')).toMatch(/paddingTop: insets\.top \}\]\}>\s*<OfflineBar \/>/);
    void createElement;
  });
});

describe('cart changes offline (Ruling 396)', () => {
  const L = (id: string, pid: string, units: number, price: string | null): CartLine => ({
    id,
    product: { id: pid, name: pid, brand: 'Nimbus', model: null, category: 'IT', photo: null },
    units,
    unitPriceInclGst: price,
    lineTotalInclGst: price,
    priceWas: null,
    bundle: null,
    problem: null,
  });
  const cart: Cart = {
    lines: [L('l1', 'p1', 1, '100.50'), L('l2', 'p2', 2, '20.00')],
    units: 3,
    totalInclGst: '140.50',
    ready: true,
    saved: [],
  };

  it('applies units, removes and adds on the saved cart; new products wait', () => {
    const { cart: c, waitingAdds } = oc.applyOps(cart, [
      { kind: 'set', lineId: 'l1', units: 3 },
      { kind: 'remove', lineId: 'l2' },
      { kind: 'add', productId: 'p1', units: 2 },
      { kind: 'add', productId: 'p9', units: 4 },
    ]);
    expect(c.lines.map((l) => [l.id, l.units, l.lineTotalInclGst])).toEqual([['l1', 5, '502.50']]);
    expect(c.units).toBe(5);
    expect(c.totalInclGst).toBe('502.50');
    expect(waitingAdds).toBe(4);
    expect(cart.lines[0]?.units).toBe(1); // the saved copy is not changed
  });

  it('keeps the last units per line; a remove drops earlier sets', () => {
    let q = oc.enqueue([], { kind: 'set', lineId: 'l1', units: 2 });
    q = oc.enqueue(q, { kind: 'set', lineId: 'l1', units: 4 });
    expect(q).toEqual([{ kind: 'set', lineId: 'l1', units: 4 }]);
    q = oc.enqueue(q, { kind: 'remove', lineId: 'l1' });
    expect(q).toEqual([{ kind: 'remove', lineId: 'l1' }]);
  });

  it('sends in order once online; a refused change is dropped, no connection keeps the rest', async () => {
    class Net extends Error {}
    const calls: string[] = [];
    let netDown = false;
    const api = {
      add: async (p: string) => {
        calls.push(`add ${p}`);
        if (netDown) throw new Net();
        return cart;
      },
      setUnits: async (l: string) => {
        calls.push(`set ${l}`);
        if (l === 'gone') throw new Error('404');
        return cart;
      },
      remove: async (l: string) => {
        calls.push(`remove ${l}`);
        return cart;
      },
    };
    const ops: import('../src/ordering/offline-cart').CartOp[] = [
      { kind: 'set', lineId: 'gone', units: 2 },
      { kind: 'remove', lineId: 'l2' },
      { kind: 'add', productId: 'p9', units: 1 },
    ];
    const all = await oc.sendOps(ops, api, (e) => e instanceof Net);
    expect(calls).toEqual(['set gone', 'remove l2', 'add p9']);
    expect(all.left).toEqual([]);
    netDown = true;
    const some = await oc.sendOps(ops, api, (e) => e instanceof Net);
    expect(some.left).toEqual([{ kind: 'add', productId: 'p9', units: 1 }]);
  });

  it('only cart changes are kept offline: the words, the cap, and no order anywhere', () => {
    expect(oc.PENDING_KEY).toBe('/cart/pending');
    expect(persistableOffline(oc.PENDING_KEY)).toBe(true);
    expect(oc.MAX_PENDING).toBe(50);
    expect(src('ordering/cart-store.ts')).not.toMatch(/orderingApi\.(submit|review|request)/);
  });
});
