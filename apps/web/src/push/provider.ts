import { FAKE_WEB_PUSH_HOST, type PushSubscriptionBody } from '@mygronext/shared';

/**
 * The browser side of web push (plan 15, Rulings 310, 313, 315). The service worker is
 * registered only from the switch (subscribe) and unregistered on switch-off and log out.
 */
export interface WebPushProvider {
  /** False where the browser cannot do it (no PushManager, iOS not on the Home Screen). */
  supported(): boolean;
  permission(): 'granted' | 'denied' | 'default';
  /** Asks the browser (only ever called from the switch). */
  subscribe(vapidPublicKey: string): Promise<PushSubscriptionBody | 'denied'>;
  /** What this browser holds now, without asking: a body, null (none), or undefined (unknown). */
  current(vapidPublicKey: string | null): Promise<PushSubscriptionBody | null | undefined>;
  /** Also unregisters /sw.js. */
  unsubscribe(): Promise<void>;
}

const SW_URL = '/sw.js';

/** The VAPID public key (base64url) as the bytes `applicationServerKey` takes. */
export function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, key: string): boolean {
  if (a === null || a === undefined) return false;
  const x = new Uint8Array(a);
  const y = keyBytes(key);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function bodyOf(s: PushSubscription): PushSubscriptionBody | null {
  const j = s.toJSON();
  const p256dh = j.keys?.['p256dh'];
  const auth = j.keys?.['auth'];
  if (typeof j.endpoint !== 'string' || p256dh === undefined || auth === undefined) return null;
  return { platform: 'web', endpoint: j.endpoint, keys: { p256dh, auth } };
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return navigator.serviceWorker.getRegistration(SW_URL);
}

export const realProvider: WebPushProvider = {
  supported() {
    return (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in globalThis &&
      'Notification' in globalThis
    );
  },
  permission() {
    return this.supported() ? Notification.permission : 'denied';
  },
  async subscribe(vapidPublicKey) {
    if ((await Notification.requestPermission()) !== 'granted') return 'denied';
    await navigator.serviceWorker.register(SW_URL, { scope: '/', updateViaCache: 'none' });
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(vapidPublicKey),
    });
    const body = bodyOf(sub);
    if (body === null) {
      await sub.unsubscribe().catch(() => undefined);
      throw new Error('push subscription without keys');
    }
    return body;
  },
  async current(vapidPublicKey) {
    if (!this.supported()) return null;
    const reg = await registration();
    if (reg === undefined) return null;
    const sub = await reg.pushManager.getSubscription();
    if (sub === null) return null;
    if (vapidPublicKey === null) return undefined;
    // Made with another server key (a key change): it can never be used, drop it.
    if (!sameKey(sub.options.applicationServerKey, vapidPublicKey)) {
      await sub.unsubscribe().catch(() => undefined);
      return null;
    }
    return bodyOf(sub);
  },
  async unsubscribe() {
    if (!this.supported()) return;
    const reg = await registration();
    if (reg === undefined) return;
    const sub = await reg.pushManager.getSubscription();
    if (sub !== null) await sub.unsubscribe().catch(() => undefined);
    await reg.unregister();
  },
};

const randomPart = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

/**
 * Mode `fake` (development and test only): an endpoint on the never-resolvable fake host, kept in
 * memory only; `current()` answers unknown, so sync never touches it.
 */
export function fakeProvider(): WebPushProvider {
  let held: PushSubscriptionBody | null = null;
  return {
    supported: () => true,
    permission: () => 'granted',
    subscribe() {
      held = {
        platform: 'web',
        endpoint: `https://${FAKE_WEB_PUSH_HOST}/${randomPart()}`,
        keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
      };
      return Promise.resolve(held);
    },
    current: () => Promise.resolve(undefined),
    unsubscribe() {
      held = null;
      return Promise.resolve();
    },
  };
}
