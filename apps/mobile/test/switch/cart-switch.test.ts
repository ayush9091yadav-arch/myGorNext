/**
 * Ruling 543 (bug hunt 09-12-2026, H2): cart changes made offline in store A are never sent into
 * store B's cart after a store switch, and an answer that arrives after the switch's wipe is not
 * kept as the new store's copy. Both tests failed before the fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = new Map<string, string>();
type Pending = { url: string; init: RequestInit; resolve(r: Response): void };
let calls: Pending[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A valid empty cart answer; `store` (outside the strict cart) names whose it is. */
const cartOf = (store: string) => ({
  data: { lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] },
  asOf: '2026-12-09T09:00:00.000Z',
  store,
});

async function load() {
  vi.resetModules();
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { version: '1.0.2', extra: { apiBaseUrl: 'https://my.example' } } },
  }));
  vi.doMock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
    setItemAsync: async (k: string, v: string) => void secure.set(k, v),
    getItemAsync: async (k: string) => secure.get(k) ?? null,
    deleteItemAsync: async (k: string) => void secure.delete(k),
  }));
  const cache = await import('../../src/offline/cache');
  const cart = await import('../../src/ordering/cart-store');
  const { PENDING_KEY } = await import('../../src/ordering/offline-cart');
  return { ...cache, ...cart, PENDING_KEY };
}

beforeEach(() => {
  secure.clear();
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve) => calls.push({ url, init, resolve })),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('offline cart changes and a store switch', () => {
  it("changes queued in store A are never sent with store B's bearer, nor kept in B's copies", async () => {
    const { queryCache, wipeOffline, syncPendingCart, PENDING_KEY } = await load();
    secure.set('sid', 'A');
    // Offline in store A the owner added two products (kept to send later).
    queryCache.set(PENDING_KEY, {
      data: [
        { kind: 'add', productId: 'p1', units: 1 },
        { kind: 'add', productId: 'p2', units: 5 },
      ],
    });
    // Back online: the queue starts sending.
    const run = syncPendingCart();
    await tick();
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer A');
    // Meanwhile the owner switches to store B (session.tsx drop(): new token, wipeOffline()).
    secure.set('sid', 'B');
    await wipeOffline();
    calls[0]?.resolve(json(200, cartOf('A')));
    await tick();
    await tick();
    // The second change of store A is NOT sent at all: not with B's bearer (it would land in
    // store B's cart), and not with A's, which the server has ended.
    expect(calls).toHaveLength(1);
    await run;
    // before: keepCart() wrote the answer into the wiped cache, so B's Cart tab shows it as B's.
    expect(queryCache.peek('/cart')).toBeUndefined();
  });

  it("a cart answer of store A that lands after the switch is not kept as store B's cart", async () => {
    const { queryCache, wipeOffline, changeCart } = await load();
    secure.set('sid', 'A');
    // Online in store A: Add to cart, and the owner switches store while it is on its way.
    const add = changeCart({ kind: 'add', productId: 'p1', units: 3 });
    await tick();
    secure.set('sid', 'B');
    await wipeOffline();
    const lines = calls.find((c) => c.url.endsWith('/cart/lines'));
    lines?.resolve(json(200, cartOf('A')));
    await add;
    // before: keepCart() -> queryCache.set('/cart') with no generation check: B's Cart tab and the
    // encrypted file now hold store A's cart.
    expect(queryCache.peek('/cart')).toBeUndefined();
  });
});
