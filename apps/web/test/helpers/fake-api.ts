import { vi } from 'vitest';
import type { Me } from '@mygronext/shared';

export const FIRM_A = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };
export const FIRM_B = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Agencies' };

/** `features.push` may be left out in a test (the push switch is off unless a test turns it on). */
type MeOver = Partial<Omit<Me, 'features'>> & {
  features?: Omit<Me['features'], 'push'> & { push?: boolean };
};

export const me = (over: MeOver = {}): Me => ({
  displayName: 'Partner One',
  mobileLast4: '0000',
  firm: { ...FIRM_A, code: 'C-DEV-0001' },
  role: 'owner',
  firms: [{ ...FIRM_A, role: 'owner' }],
  newDevice: null,
  ...over,
  features: {
    deliveries: false,
    messages: false,
    ordering: false,
    push: false,
    ...over.features,
  },
});

export type Reply = { status: number; body?: unknown; wait?: Promise<void> };

/** A reply that is only sent once `release()` is called. */
export function held(reply: Reply): { reply: Reply; release: () => void } {
  let release = () => {};
  const wait = new Promise<void>((r) => {
    release = r;
  });
  return { reply: { ...reply, wait }, release };
}
export interface Call {
  url: string;
  method: string;
  /** Review P0 point 62: sent as a look-ahead (`x-prefetch: 1`). */
  prefetch?: boolean;
  /** The JSON body sent, when there was one. */
  body?: unknown;
}

export const ok = (body: unknown, status = 200): Reply => ({ status, body });
export const noContent: Reply = { status: 204 };
export const notSynced: Reply = {
  status: 404,
  body: { error: { code: 'not_synced', message: 'x', requestId: 'r' } },
};
export const apiError = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: 'x', requestId: 'r' } },
});
export const stale = (asOf: string): Reply => ({
  status: 503,
  body: { error: { code: 'data_stale', message: 'x', requestId: 'r', details: { asOf } } },
});

/**
 * A fake `/v1` behind `fetch`. Routes are `METHOD path`; each call takes the next queued reply
 * and the last one repeats. Unknown routes answer a bare 404.
 */
export function fakeApi() {
  const calls: Call[] = [];
  let routes: Record<string, Reply[]> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = url.replace(/^\/v1/, '');
      const prefetch = new Headers(init.headers).get('x-prefetch') === '1';
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({
        url: path,
        method,
        ...(prefetch ? { prefetch } : {}),
        ...(body !== undefined && { body }),
      });
      const q = routes[`${method} ${path}`];
      if (!q || q.length === 0) return new Response('', { status: 404 });
      const reply = (q.length > 1 ? q.shift() : q[0]) as Reply;
      if (reply.wait) await reply.wait;
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return {
    api(r: Record<string, Reply[]>) {
      routes = { ...routes, ...r };
    },
    sent: (method: string, path: string) =>
      calls.filter((c) => c.method === method && c.url === path),
  };
}

// ---- catalogue fixtures (synthetic: made-up brands, models and figures) ----

export const CAT_AS_OF = '2026-11-20T05:45:00.000Z';
export const PH = (n: number) => `9a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PID = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A product card as an Owner or Purchaser gets it (price present). */
export const card = (n: number, over: Record<string, unknown> = {}) => ({
  id: PID(n),
  name: `Nimbus Book ${n} i5 16GB 512GB`,
  brand: 'Nimbus',
  model: `NB-${n}`,
  photo: { id: PH(n) },
  price: { amountInclGst: '54990.00', from: '2026-11-01' },
  isNew: false,
  bundle: null,
  offerCount: 0,
  ...over,
});

/** The same card as Accounts and Viewer get it: no price keys at all. */
/** Ruling 415: GET /catalogue/products/:id/similar. */
export const catSimilar = (
  items: Record<string, unknown>[],
  basis: 'specs' | 'group' = 'specs',
  asOf = CAT_AS_OF,
) => ok({ data: { basis, items }, asOf });

export const plainCard = (n: number, over: Record<string, unknown> = {}) => {
  const { price: _p, ...rest } = card(n, over);
  void _p;
  return rest;
};

export const catHome = (over: Record<string, unknown> = {}, asOf = CAT_AS_OF) =>
  ok({
    data: {
      categories: [
        {
          code: 'IT',
          name: 'IT',
          groups: [
            { slug: 'laptops', name: 'Laptops', count: 42, photo: { id: PH(90) } },
            { slug: 'monitors', name: 'Monitors', count: 17, photo: null },
          ],
        },
        {
          code: 'SDA',
          name: 'Small domestic appliances',
          groups: [{ slug: 'refrigerators', name: 'Refrigerators', count: 9, photo: null }],
        },
      ],
      // Viewer-style cards by default; tests pass priced cards for price roles (Ruling 115).
      newLaunches: [plainCard(1, { isNew: true }), plainCard(2, { isNew: true })],
      boughtBefore: [plainCard(3)],
      offers: [],
      bundles: [],
      ...over,
    },
    asOf,
  });

export const catList = (items: unknown[], over: Record<string, unknown> = {}, asOf = CAT_AS_OF) =>
  ok({
    data: {
      items,
      nextCursor: null,
      total: items.length,
      facets: {
        brands: [
          { slug: 'nimbus', name: 'Nimbus', count: 20 },
          { slug: 'orbit', name: 'Orbit', count: 5 },
        ],
      },
      ...over,
    },
    asOf,
  });

export const catProduct = (over: Record<string, unknown> = {}, asOf = CAT_AS_OF) =>
  ok({
    data: {
      ...card(1),
      partNo: 'PN-0001',
      warranty: '1 year onsite',
      category: 'IT',
      group: { slug: 'laptops', name: 'Laptops' },
      photos: [{ id: PH(1) }, { id: PH(2) }],
      offers: [],
      ...over,
    },
    asOf,
  });

// ---- offers and bundles fixtures (plan 7; synthetic brands, offers and figures) ----

export const OID = (n: number) => `5c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An offer card as every role gets it (no price). */
export const offerCard = (n: number, over: Record<string, unknown> = {}) => ({
  id: OID(n),
  brand: { slug: 'nimbus', name: 'Nimbus' },
  category: 'IT',
  title: `Nimbus festive card cashback ${n}`,
  type: 'card_cashback',
  audience: 'customers',
  headline: 'Up to ₹3,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
  ...over,
});

export const catOffers = (
  offers: unknown[],
  over: Record<string, unknown> = {},
  asOf = CAT_AS_OF,
) =>
  ok({
    data: {
      offers,
      brands: [
        { slug: 'nimbus', name: 'Nimbus', count: 2 },
        { slug: 'orbit', name: 'Orbit', count: 1 },
      ],
      categories: [
        { code: 'IT', count: 2 },
        { code: 'CE', count: 1 },
      ],
      ...over,
    },
    asOf,
  });

const benefit = (over: Record<string, unknown> = {}) => ({
  appliesTo: { kind: 'group', group: { slug: 'laptops', name: 'Laptops' } },
  upiCashback: null,
  upiNote: null,
  cardCashback: '3000.00',
  cardCashbackPct: null,
  cardLabel: 'Credit cards',
  emiType: null,
  emiTenures: null,
  banks: 'Bank One, Bank Two',
  minBill: '40000.00',
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  validTo: null,
  ...over,
});

export const catOffer = (over: Record<string, unknown> = {}, asOf = CAT_AS_OF) =>
  ok({
    data: {
      ...offerCard(1),
      note: 'Tell customers paying by card.',
      lines: [
        benefit(),
        benefit({
          appliesTo: { kind: 'items', count: 2 },
          cardCashback: null,
          banks: null,
          minBill: null,
          emiType: 'no_cost',
          emiTenures: '3, 6, 9',
          validTo: '2026-11-25',
        }),
      ],
      productCount: 3,
      ...over,
    },
    asOf,
  });

export const BUNDLE = {
  addOns: [
    { name: 'Laptop bag', units: 1 },
    { name: 'Wireless mouse', units: 2 },
  ],
};
