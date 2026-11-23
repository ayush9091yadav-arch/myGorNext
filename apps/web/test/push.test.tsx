import type { PushSubscriptionBody } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebPushProvider } from '../src/push/provider';
import { loadPush, setPushProvider, startPush, syncPush, turnOff, turnOn } from '../src/push/push';

// Plan 15 (Rulings 313, 315): the browser push logic, with fake providers and a fake /v1.
const KEY = 'B'.repeat(87);
const SUB: PushSubscriptionBody = {
  platform: 'web',
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
  keys: { p256dh: KEY, auth: 'A'.repeat(22) },
};

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
let sent: Sent[] = [];
let replies: Record<string, { status: number; body?: unknown }> = {};

beforeEach(() => {
  sent = [];
  replies = {
    'GET /push/subscription': {
      status: 200,
      body: { data: { on: false, mode: 'live', vapidPublicKey: KEY } },
    },
    'PUT /push/subscription': {
      status: 200,
      body: { data: { on: true, mode: 'live', vapidPublicKey: KEY } },
    },
    'DELETE /push/subscription': { status: 204 },
    'POST /push/subscription/sync': {
      status: 200,
      body: { data: { on: true, mode: 'live', vapidPublicKey: KEY } },
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = url.replace(/^\/v1/, '');
      sent.push({
        method,
        path,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      });
      const r = replies[`${method} ${path}`];
      if (r === undefined) return new Response('', { status: 404 });
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
        status: r.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  setPushProvider(null);
  vi.unstubAllGlobals();
});

function provider(o: Partial<WebPushProvider> = {}) {
  const p = {
    supported: vi.fn(() => true),
    permission: vi.fn((): 'granted' | 'denied' | 'default' => 'default'),
    subscribe: vi.fn(async (): Promise<PushSubscriptionBody | 'denied'> => SUB),
    current: vi.fn(async (): Promise<PushSubscriptionBody | null | undefined> => null),
    unsubscribe: vi.fn(async () => undefined),
    ...o,
  };
  setPushProvider(p);
  return p;
}

const calls = (method: string, path: string) =>
  sent.filter((s) => s.method === method && s.path === path);

describe('web push logic', () => {
  it('web push: hidden when the browser cannot do it', async () => {
    const p = provider({ supported: vi.fn(() => false) });
    expect((await loadPush()).state).toBe('hidden');
    expect(await turnOn()).toBe('unsupported');
    expect(p.subscribe).not.toHaveBeenCalled();
    // A 404 from the API (not offered) hides it too.
    provider();
    delete replies['GET /push/subscription'];
    expect((await loadPush()).state).toBe('hidden');
  });

  it('web push: turning on asks the browser, registers, and PUTs the subscription', async () => {
    const p = provider();
    expect((await loadPush()).state).toBe('off');
    expect(await turnOn()).toBe('on');
    expect(p.subscribe).toHaveBeenCalledWith(KEY);
    expect(calls('PUT', '/push/subscription').map((c) => c.body)).toEqual([SUB]);
  });

  it('web push: a refused permission answers blocked and PUTs nothing', async () => {
    provider({ subscribe: vi.fn(async () => 'denied' as const) });
    expect(await turnOn()).toBe('blocked');
    expect(calls('PUT', '/push/subscription')).toEqual([]);
    provider({ permission: vi.fn(() => 'denied' as const) });
    expect((await loadPush()).state).toBe('blocked');
  });

  it('web push: a 422 answers unsupported and unsubscribes the browser', async () => {
    const p = provider();
    replies['PUT /push/subscription'] = {
      status: 422,
      body: { error: { code: 'push_unsupported', message: 'x', requestId: 'r' } },
    };
    expect(await turnOn()).toBe('unsupported');
    expect(p.unsubscribe).toHaveBeenCalledTimes(1);
    replies['PUT /push/subscription'] = { status: 500 };
    expect(await turnOn()).toBe('failed');
  });

  it('web push: turning off DELETEs and unsubscribes', async () => {
    const p = provider();
    expect(await turnOff()).toBe(true);
    expect(calls('DELETE', '/push/subscription').length).toBe(1);
    expect(p.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('web push: sync sends what the browser holds and unsubscribes it when the server says off', async () => {
    const p = provider({ current: vi.fn(async () => SUB) });
    await syncPush();
    expect(calls('POST', '/push/subscription/sync').map((c) => c.body)).toEqual([SUB]);
    expect(p.unsubscribe).not.toHaveBeenCalled();
    replies['POST /push/subscription/sync'] = {
      status: 200,
      body: { data: { on: false, mode: 'live', vapidPublicKey: KEY } },
    };
    await syncPush();
    expect(p.unsubscribe).toHaveBeenCalledTimes(1);
    // The browser holds none: the server is told so.
    provider({ current: vi.fn(async () => null) });
    await syncPush();
    expect(calls('POST', '/push/subscription/sync').at(-1)?.body).toEqual({ none: true });
    // Unknown (the fake provider): no sync at all.
    sent = [];
    provider({ current: vi.fn(async () => undefined) });
    await syncPush();
    expect(calls('POST', '/push/subscription/sync')).toEqual([]);
  });

  it('web push: sync never asks for permission and never registers a service worker', async () => {
    const p = provider({ current: vi.fn(async () => SUB) });
    const register = vi.fn();
    const requestPermission = vi.fn();
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    await syncPush();
    expect(p.subscribe).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('web push: a subscription made with another server key is dropped', async () => {
    const { realProvider } = await import('../src/push/provider');
    const other = new Uint8Array(65).fill(7).buffer;
    const unsubscribe = vi.fn(async () => true);
    const sub = { options: { applicationServerKey: other }, unsubscribe, toJSON: () => ({}) };
    const reg = { pushManager: { getSubscription: async () => sub } };
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => reg } });
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal('Notification', { permission: 'granted' });
    expect(await realProvider.current(KEY)).toBeNull();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    // No registration: null, and nothing is registered.
    const register = vi.fn();
    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistration: async () => undefined, register },
    });
    expect(await realProvider.current(KEY)).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('web push: nothing is done at all when features.push is false', async () => {
    const p = provider({ current: vi.fn(async () => SUB) });
    await startPush({ push: false });
    expect(sent).toEqual([]);
    expect(p.current).not.toHaveBeenCalled();
    await startPush({ push: true });
    expect(calls('POST', '/push/subscription/sync').length).toBe(1);
  });
});
