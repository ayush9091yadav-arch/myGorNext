// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProductResponse } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { apiGetConditional } from '../src/api/client';
import { clearAccountCache, queryCache } from '../src/account/useAccountQuery';
import { mayPrefetch } from '../src/catalogue/useCatalogue';
import { PID, card, catHome, catList, catProduct, fakeApi, held, me, ok } from './helpers/fake-api';

/** Ruling 396 on the web: in-memory stale-while-revalidate, ETag, prefetch; nothing on disk. */
const NOW = new Date('2026-11-20T06:00:00.000Z');
let f: ReturnType<typeof fakeApi>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(me())] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const productGets = (n: number) => f.sent('GET', `/catalogue/products/${PID(n)}`).length;

describe('conditional GET (Ruling 396)', () => {
  it('sends If-None-Match, skips the browser HTTP cache, and returns notModified on 304', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        seen.push(init);
        return Promise.resolve(
          seen.length === 1
            ? new Response(JSON.stringify(catProduct().body), {
                status: 200,
                headers: { 'content-type': 'application/json', etag: 'W/"abc"' },
              })
            : new Response(null, { status: 304 }),
        );
      }),
    );
    const first = await apiGetConditional(`/catalogue/products/${PID(1)}`, ProductResponse);
    expect(first).toMatchObject({ etag: 'W/"abc"' });
    expect(new Headers(seen[0]?.headers).get('if-none-match')).toBeNull();
    const second = await apiGetConditional(
      `/catalogue/products/${PID(1)}`,
      ProductResponse,
      'W/"abc"',
    );
    expect(second).toEqual({ notModified: true });
    expect(new Headers(seen[1]?.headers).get('if-none-match')).toBe('W/"abc"');
    for (const init of seen) {
      expect(init.cache).toBe('no-store');
      expect(init.credentials).toBe('include');
    }
  });
});

describe('prefetch and instant re-open (Ruling 396)', () => {
  it('the first 4 cards of a list are fetched ahead; hovering a later card fetches it', async () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => card(n));
    f.api({ 'GET /catalogue/home': [catHome()], [`GET ${LAPTOPS}`]: [catList(items)] });
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8])
      f.api({ [`GET /catalogue/products/${PID(n)}`]: [catProduct({ id: PID(n) })] });
    await open('#products?category=IT&group=laptops');
    await screen.findByText('Nimbus Book 8 i5 16GB 512GB');
    await waitFor(() => expect([1, 2, 3, 4].map(productGets)).toEqual([1, 1, 1, 1]));
    expect([5, 6, 7, 8].map(productGets)).toEqual([0, 0, 0, 0]);

    const link = screen.getByText('Nimbus Book 7 i5 16GB 512GB').closest('a');
    expect(link).not.toBeNull();
    fireEvent.mouseEnter(link as HTMLAnchorElement);
    await waitFor(() => expect(productGets(7)).toBe(1));
    // Hovering again while a fresh copy is held asks nothing more.
    fireEvent.mouseEnter(link as HTMLAnchorElement);
    expect(productGets(7)).toBe(1);
  });

  it('a prefetched product opens at once (no loading line), then revalidates', async () => {
    const items = [1, 2, 3, 4, 5].map((n) => card(n));
    f.api({ 'GET /catalogue/home': [catHome()], [`GET ${LAPTOPS}`]: [catList(items)] });
    // The re-check on open never answers here: what shows is the prefetched copy.
    const later = held(catProduct({ partNo: 'PN-NEW' }));
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct(), later.reply] });
    const user = await open('#products?category=IT&group=laptops');
    await waitFor(() => expect(productGets(1)).toBe(1));
    await user.click(screen.getAllByText('Nimbus Book 1 i5 16GB 512GB')[0] as HTMLElement);
    // Shown from the cache in the same render as the hash change: no wait for the server.
    await waitFor(() => expect(window.location.hash).toBe(`#product/${PID(1)}`));
    expect(screen.getAllByText(/PN-0001/).length).toBeGreaterThan(0);
    await waitFor(() => expect(productGets(1)).toBe(2));
    later.release();
    expect(await screen.findAllByText(/PN-NEW/)).not.toHaveLength(0);
  });

  it('no automatic fetch ahead on mobile data or with Data Saver', () => {
    const nav = navigator as Navigator & { connection?: unknown };
    Object.defineProperty(nav, 'connection', { value: { type: 'cellular' }, configurable: true });
    expect(mayPrefetch()).toBe(false);
    Object.defineProperty(nav, 'connection', { value: { saveData: true }, configurable: true });
    expect(mayPrefetch()).toBe(false);
    Object.defineProperty(nav, 'connection', { value: { type: 'wifi' }, configurable: true });
    expect(mayPrefetch()).toBe(true);
    Object.defineProperty(nav, 'connection', { value: undefined, configurable: true });
    expect(mayPrefetch()).toBe(true);
  });
});

describe('the in-memory cache is cleared and marked stale (Ruling 396)', () => {
  it('logout clears every copy; an order placed marks the cart and orders stale', () => {
    queryCache.set('/cart', { data: 1 });
    queryCache.set('/orders', { data: 2 });
    queryCache.set('/catalogue/products/x', { data: 3 });
    queryCache.invalidate('/cart', '/orders');
    expect(queryCache.isStale('/cart')).toBe(true);
    expect(queryCache.isStale('/orders')).toBe(true);
    expect(queryCache.isStale('/catalogue/products/x')).toBe(false);
    clearAccountCache();
    expect(queryCache.size).toBe(0);
  });
});
