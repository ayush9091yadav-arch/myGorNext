import { vi } from 'vitest';
import type { Me } from '@mygronext/shared';

export const FIRM_A = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };
export const FIRM_B = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Agencies' };

export const me = (over: Partial<Me> = {}): Me => ({
  displayName: 'Partner One',
  mobileLast4: '0000',
  firm: FIRM_A,
  role: 'owner',
  firms: [{ ...FIRM_A, role: 'owner' }],
  newDevice: null,
  ...over,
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
}

export const ok = (body: unknown, status = 200): Reply => ({ status, body });
export const noContent: Reply = { status: 204 };
export const notSynced: Reply = {
  status: 404,
  body: { error: { code: 'not_synced', message: 'x', requestId: 'r' } },
};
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
      calls.push({ url: path, method });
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
