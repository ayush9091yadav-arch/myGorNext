import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CacheClearedError,
  INVALIDATES,
  PLACE_ORDER_OFFLINE,
  QueryCache,
  offlineBarText,
  persistableOffline,
  savedAtText,
  type CacheEntry,
  type CacheStorage,
} from '../src/index.js';

class NetErr extends Error {}

function memoryStorage() {
  let saved: Record<string, CacheEntry> | null = null;
  const s: CacheStorage & { saved: () => Record<string, CacheEntry> | null; wipes: number } = {
    wipes: 0,
    load: () => Promise.resolve(saved),
    save: (e) => {
      saved = JSON.parse(JSON.stringify(e)) as Record<string, CacheEntry>;
      return Promise.resolve();
    },
    wipe: () => {
      saved = null;
      s.wipes += 1;
      return Promise.resolve();
    },
    saved: () => saved,
  };
  return s;
}

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};

describe('QueryCache (Ruling 396)', () => {
  let t = 1_000;
  const now = () => t;
  beforeEach(() => {
    t = 1_000;
  });
  afterEach(() => vi.useRealTimers());

  it('miss, then hit: the second read is answered from memory while it revalidates', async () => {
    const c = new QueryCache({ now });
    expect(c.get('/p/1')).toBeUndefined();
    const f = vi.fn(() => Promise.resolve({ data: { n: 1 }, etag: 'W/"a"' }));
    await c.fetch('/p/1', f);
    expect(c.get('/p/1')?.data).toEqual({ n: 1 });
    // Revalidate: the fetcher gets the held copy (for If-None-Match), answers 304.
    t = 2_000;
    const g = vi.fn((held?: CacheEntry) => {
      expect(held?.etag).toBe('W/"a"');
      return Promise.resolve({ notModified: true as const });
    });
    const e = await c.fetch('/p/1', g);
    expect(e.data).toEqual({ n: 1 });
    expect(e.fetchedAt).toBe(2_000);
    // New data swaps in and tells subscribers.
    const seen: unknown[] = [];
    c.subscribe('/p/1', () => seen.push(c.peek('/p/1')?.data));
    await c.fetch('/p/1', () => Promise.resolve({ data: { n: 2 } }));
    expect(seen).toEqual([{ n: 2 }]);
  });

  it('de-duplicates: two asks for one key while one is on its way call the server once', async () => {
    const c = new QueryCache({ now });
    const d = deferred<{ data: number }>();
    const f = vi.fn(() => d.promise);
    const a = c.fetch('/k', f);
    const b = c.fetch('/k', f);
    expect(a).toBe(b);
    d.resolve({ data: 7 });
    expect((await a).data).toBe(7);
    expect(f).toHaveBeenCalledTimes(1);
    // Once settled, the next ask goes to the server again.
    await c.fetch('/k', f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('invalidate marks the key, its query variants and sub-paths stale and tells open screens', async () => {
    const c = new QueryCache({ now });
    for (const k of ['/cart', '/cart?x=1', '/cart/lines/1', '/cartography', '/orders'])
      await c.fetch(k, () => Promise.resolve({ data: k }));
    const told = vi.fn();
    c.subscribe('/cart', told);
    c.invalidate(...INVALIDATES.cart);
    expect(told).toHaveBeenCalledTimes(1);
    expect(['/cart', '/cart?x=1', '/cart/lines/1'].every((k) => c.isStale(k))).toBe(true);
    expect(c.isStale('/cartography')).toBe(false);
    expect(c.isStale('/orders')).toBe(false);
    // Stale data is still shown (SWR) until the re-read lands.
    expect(c.get('/cart')?.data).toBe('/cart');
    await c.fetch('/cart', () => Promise.resolve({ data: 'new' }));
    expect(c.isStale('/cart')).toBe(false);
    c.invalidate(/^\/orders/);
    expect(c.isStale('/orders')).toBe(true);
  });

  it('clear drops memory and storage, and an answer still on its way is not kept', async () => {
    const storage = memoryStorage();
    const c = new QueryCache({ now, storage, persist: () => true });
    await c.fetch('/account/outstanding', () => Promise.resolve({ data: 5, asOf: 'x' }));
    await c.flush();
    expect(storage.saved()).not.toBeNull();
    const d = deferred<{ data: number }>();
    const late = c.fetch('/documents', () => d.promise);
    await c.clear();
    d.resolve({ data: 9 });
    await expect(late).rejects.toBeInstanceOf(CacheClearedError);
    expect(c.size).toBe(0);
    expect(c.get('/documents')).toBeUndefined();
    expect(storage.saved()).toBeNull();
    expect(storage.wipes).toBe(1);
    expect(c.getStatus()).toEqual({ offline: false, savedAt: null });
  });

  it('a network error marks offline; any answer clears it; savedAt is the newest copy', async () => {
    const c = new QueryCache({ now, isNetworkError: (e) => e instanceof NetErr });
    t = 5_000;
    await c.fetch('/a', () => Promise.resolve({ data: 1 }));
    expect(c.getStatus()).toEqual({ offline: false, savedAt: 5_000 });
    const told = vi.fn();
    c.subscribeStatus(told);
    await expect(c.fetch('/a', () => Promise.reject(new NetErr()))).rejects.toBeInstanceOf(NetErr);
    expect(c.getStatus().offline).toBe(true);
    expect(c.get('/a')?.data).toBe(1); // the saved copy stays
    // Another kind of error (a 500) says nothing about the connection.
    await expect(c.fetch('/b', () => Promise.reject(new Error('500')))).rejects.toThrow();
    expect(c.getStatus().offline).toBe(true);
    await c.fetch('/b', () => Promise.resolve({ data: 2 }));
    expect(c.getStatus().offline).toBe(false);
    expect(told).toHaveBeenCalled();
  });

  it('persists only allowed keys, and loads them back (oldest beyond the age limit left out)', async () => {
    const storage = memoryStorage();
    const a = new QueryCache({ now, storage, persist: persistableOffline, saveDelayMs: 5 });
    await a.fetch('/catalogue/products/1', () => Promise.resolve({ data: 'p' }));
    await a.fetch('/me/devices', () => Promise.resolve({ data: 'devices' }));
    await a.fetch('/team', () => Promise.resolve({ data: 'team' }));
    await a.flush();
    expect(Object.keys(storage.saved() ?? {}).sort()).toEqual([
      '/__contact',
      '/catalogue/products/1',
    ]);
    const b = new QueryCache({ now, storage, persist: persistableOffline });
    expect(await b.hydrate()).toBe(true);
    expect(b.get('/catalogue/products/1')?.data).toBe('p');
    t += 49 * 3_600_000;
    const old = new QueryCache({ now, storage, persist: persistableOffline });
    await old.hydrate();
    expect(old.size).toBe(0);
  });

  it('block-gaps: saved copies open only while the last server contact is under 48 hours old', async () => {
    const storage = memoryStorage();
    const a = new QueryCache({ now, storage, persist: persistableOffline, saveDelayMs: 5 });
    await a.fetch('/catalogue/products/1', () => Promise.resolve({ data: 'p' }));
    expect(a.lastContactAt()).toBe(t);
    await a.flush();
    t += 47 * 3_600_000;
    const ok = new QueryCache({ now, storage, persist: persistableOffline });
    expect(await ok.hydrate()).toBe(true);
    expect(ok.get('/catalogue/products/1')?.data).toBe('p');
    expect(ok.lastContactAt()).not.toBeNull();
    t += 2 * 3_600_000; // 49 h since the last contact
    const late = new QueryCache({ now, storage, persist: persistableOffline });
    expect(await late.hydrate()).toBe(false);
    expect(late.size).toBe(0);
    expect(late.lastContactAt()).toBeNull();
  });

  it('block-gaps: a local write (pending cart op) does not renew the contact time', async () => {
    const storage = memoryStorage();
    const a = new QueryCache({ now, storage, persist: persistableOffline, saveDelayMs: 5 });
    await a.fetch('/catalogue/products/1', () => Promise.resolve({ data: 'p' }));
    const first = a.lastContactAt();
    t += 3_600_000;
    a.set('/usage/pending', { data: [] });
    expect(a.lastContactAt()).toBe(first);
    a.markContact();
    expect(a.lastContactAt()).toBe(t);
  });

  it('keeps at most maxEntries, dropping the least recently used', async () => {
    const c = new QueryCache({ now, maxEntries: 2 });
    await c.fetch('/1', () => Promise.resolve({ data: 1 }));
    await c.fetch('/2', () => Promise.resolve({ data: 2 }));
    c.get('/1');
    await c.fetch('/3', () => Promise.resolve({ data: 3 }));
    expect(c.keys().sort()).toEqual(['/1', '/3']);
  });

  it('prefetch skips a fresh copy and swallows errors', async () => {
    const c = new QueryCache({ now });
    const f = vi.fn(() => Promise.resolve({ data: 1 }));
    c.prefetch('/p', f);
    await Promise.resolve();
    await Promise.resolve();
    expect(f).toHaveBeenCalledTimes(1);
    await c.fetch('/p', f);
    c.prefetch('/p', f);
    expect(f).toHaveBeenCalledTimes(2);
    c.prefetch('/q', () => Promise.reject(new Error('x')));
    await new Promise((r) => setTimeout(r, 0));
  });

  it('the persist allow-list never takes login, devices, team, issues or orders', () => {
    for (const k of [
      '/me',
      '/cart',
      '/catalogue/home',
      '/catalogue/products?category=IT',
      '/catalogue/products/0b6c2f0e-0000-4000-8000-000000000000',
      '/catalogue/offers?brand=x',
      // Ruling 418: brand stores open offline like the other catalogue pages.
      '/catalogue/brands/hp',
      '/catalogue/brands/hp?group=laptops',
      '/account/outstanding',
      '/account/summary',
      '/documents?type=IN',
      '/documents/abc',
      '/notifications',
    ])
      expect(persistableOffline(k), k).toBe(true);
    for (const k of [
      '/me/devices',
      '/auth/otp/request',
      '/team',
      '/issues',
      '/orders',
      '/orders/ship-to',
      '/notifications/prefs',
      '/public/login-slides',
      '/meta',
      // Ruling 399: the ledger is gone and is never kept.
      '/ledger',
      '/ledger?from=2026-04-01&to=2026-11-23',
      '/ledger/pdf?from=2026-04-01&to=2026-11-23',
    ])
      expect(persistableOffline(k), k).toBe(false);
  });

  it('Ruling 399: a ledger copy an older build saved is not loaded and is wiped at start', async () => {
    const storage = memoryStorage();
    await storage.save({
      '/account/outstanding': { data: 5, asOf: 'x', fetchedAt: now() },
      '/ledger?from=2026-04-01&to=2026-11-23': { data: { lines: [] }, fetchedAt: now() },
    });
    const c = new QueryCache({ now, storage, persist: persistableOffline });
    expect(await c.hydrate()).toBe(true);
    expect(c.get('/ledger?from=2026-04-01&to=2026-11-23')).toBeUndefined();
    expect(c.get('/account/outstanding')?.data).toBe(5);
    expect(Object.keys(storage.saved() ?? {}).filter((k) => k !== '/__contact')).toEqual([
      '/account/outstanding',
    ]);
  });

  it('words: the offline bar and the disabled Place order', () => {
    const ms = new Date(2026, 10, 23, 9, 5).getTime();
    expect(savedAtText(ms)).toBe('23-11 09:05');
    expect(offlineBarText(ms)).toBe('Can’t reach myGroNext · showing saved info from 23-11 09:05');
    expect(offlineBarText(null)).toBe('Can’t reach myGroNext');
    expect(PLACE_ORDER_OFFLINE).toBe('Connect to the internet to place the order');
  });
});
