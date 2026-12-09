/**
 * Deep review 09-12-2026 (logic): the offline cart. Each `it` here FAILS on 781c6ce1 and proves
 * one finding of reports/2026-12-09-deep-review-logic/README.md.
 */
import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cart } from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({ ...rnMock() }));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status = 0,
    ) {
      super(code);
      this.name = 'ApiError';
    }
  }
  return {
    ApiError,
    apiGet: vi.fn(),
    apiPost: vi.fn(),
    apiPatch: vi.fn(),
    request: vi.fn(),
    apiGetConditional: vi.fn(() => new Promise(() => undefined)),
  };
});

// react-dom has no types in this package; only its server render is used, to run a hook once.
const { renderToString } = (await import('react-dom/server' as string)) as {
  renderToString: (e: ReactElement) => string;
};
const client = await import('../src/api/client');
const { queryCache } = await import('../src/offline/cache');
const store = await import('../src/ordering/cart-store');
const oc = await import('../src/ordering/offline-cart');
const ctx = await import('../src/ordering/context');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const emptyCart = (): Cart => ({
  lines: [],
  units: 0,
  totalInclGst: '0.00',
  ready: false,
  saved: [],
});
const net = () => new client.ApiError('network', 0);

beforeEach(async () => {
  await queryCache.clear();
  vi.mocked(client.apiPost).mockReset();
  vi.mocked(client.apiGet).mockReset();
});
afterEach(() => queryCache.setOffline(false));

describe('F1 changeCart re-queues changes the sync already sent (duplicate units)', () => {
  it('a partly sent queue + a new tap: the sent add must not be sent again', async () => {
    // Two adds were made offline and wait on the phone.
    queryCache.set(oc.PENDING_KEY, {
      data: [
        { kind: 'add', productId: A, units: 2 },
        { kind: 'add', productId: B, units: 1 },
      ],
    });
    // Back online: the first add reaches the server; the second hits a dead connection.
    vi.mocked(client.apiPost)
      .mockResolvedValueOnce({ data: emptyCart(), asOf: '2026-12-09T10:00:00Z' })
      .mockRejectedValueOnce(net());
    // The partner taps "Add to cart" on product C at that moment.
    const r = await store.changeCart({ kind: 'add', productId: C, units: 1 });
    expect(r.note).toBe(oc.OFFLINE_SAVED_TEXT);
    // What waits now must be B then C. On 781c6ce1 it is A, B, C: A (already in the server's
    // cart) is sent a second time on the next sync, so the cart holds 4 units of A, not 2.
    // Fix (F4): each add carries an opId once it has been sent; compare the changes without it.
    const plain = store.pendingOps().map((o) => {
      if (o.kind !== 'add') return o;
      const rest: Record<string, unknown> = { ...o };
      delete rest['opId'];
      return rest;
    });
    expect(plain).toEqual([
      { kind: 'add', productId: B, units: 1 },
      { kind: 'add', productId: C, units: 1 },
    ]);
  });
});

describe('F2 the "kept offline" / "queue full" note never reaches the screen', () => {
  function ordering() {
    let o = null as ReturnType<typeof ctx.useOrderingState>;
    function Probe() {
      o = ctx.useOrderingState(true, () => undefined);
      return null;
    }
    renderToString(createElement(Probe));
    if (o === null) throw new Error('no ordering');
    return o as NonNullable<typeof o>;
  }

  it('50 changes already wait offline: Add to cart must not report success', async () => {
    queryCache.set(oc.PENDING_KEY, {
      data: Array.from({ length: oc.MAX_PENDING }, () => ({
        kind: 'add' as const,
        productId: A,
        units: 1,
      })),
    });
    queryCache.setOffline(true);
    const direct = await store.changeCart({ kind: 'add', productId: B, units: 1 });
    expect(direct.note).toBe(oc.OFFLINE_FULL_TEXT); // the store knows it was NOT kept
    // ...but the context the product page uses answers null ("Added to cart", green tick).
    const problem = await ordering().add(B, 1);
    expect(problem).toBe(oc.OFFLINE_FULL_TEXT);
    expect(store.pendingOps()).toHaveLength(oc.MAX_PENDING); // B is in no cart and no queue
  });
});

describe('F3 a queued change the server refuses is dropped without a word', () => {
  it('sendOps reports what it dropped', async () => {
    const refused = new client.ApiError('cart_full', 422);
    const api = {
      add: vi.fn().mockRejectedValueOnce(refused),
      setUnits: vi.fn(),
      remove: vi.fn(),
    };
    const out = await oc.sendOps(
      [{ kind: 'add', productId: A, units: 3 }],
      api,
      (e) => e instanceof client.ApiError && e.code === 'network',
    );
    expect(out.left).toEqual([]);
    // Nothing in the result says the add was refused: the partner who added 3 units offline
    // never learns they are not in the cart. A `dropped` list (or code) is needed.
    expect(out).toHaveProperty('dropped');
  });
});

describe('F4 an offline add replayed after a lost answer is applied twice (no idempotency key)', () => {
  it('the replayed add carries a key the server can dedupe on', async () => {
    vi.mocked(client.apiPost).mockResolvedValue({
      data: emptyCart(),
      asOf: '2026-12-09T10:00:00Z',
    });
    const { orderingApi } = await import('../src/ordering/api');
    await orderingApi.add(A, 2);
    const body = vi.mocked(client.apiPost).mock.calls.at(-1)?.[1] as Record<string, unknown>;
    // On 781c6ce1 the body is { productId, units } only: a POST whose answer was lost (it did
    // reach the server) stays in the queue as a network failure and adds the units again.
    expect(Object.keys(body)).toContain('opId');
  });
});
