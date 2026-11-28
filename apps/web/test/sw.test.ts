import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Plan 15 (Ruling 310): the service worker shows a notice and opens it; nothing else.
const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const N = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
const FIRM = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
const ORIGIN = 'https://my.gronext.in';

type Handler = (e: unknown) => void;

function load(tabs: { url: string }[] = []) {
  const handlers = new Map<string, Handler>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const messages: unknown[] = [];
  const focused: string[] = [];
  const clientList = tabs.map((t) => ({
    url: t.url,
    focus: vi.fn(function (this: { url: string }) {
      focused.push(t.url);
      return Promise.resolve(this);
    }),
    postMessage: (m: unknown) => messages.push(m),
  }));
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, h: Handler) => handlers.set(type, h),
    skipWaiting: vi.fn(),
    registration: {
      showNotification: (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
  };
  const clients = {
    claim: vi.fn(() => Promise.resolve()),
    matchAll: vi.fn(() => Promise.resolve(clientList)),
    openWindow: vi.fn(() => Promise.resolve(null)),
  };
  new Function('self', 'clients', src)(self, clients);
  const fire = async (type: string, e: Record<string, unknown>) => {
    let wait: Promise<unknown> = Promise.resolve();
    handlers.get(type)?.({ ...e, waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  };
  const push = (data: unknown) =>
    fire('push', {
      data: {
        json: () => {
          if (data instanceof Error) throw data;
          return data;
        },
      },
    });
  const click = (data: unknown) =>
    fire('notificationclick', { notification: { data, close: vi.fn() } });
  return { handlers, shown, messages, focused, clients, push, click, self };
}

describe('service worker (Ruling 310)', () => {
  it('sw: a push shows the title and body and keeps n and firm', async () => {
    const w = load();
    await w.push({ title: 'IN 1234 is ready', body: 'Open it in myGroNext.', n: N, firm: FIRM });
    expect(w.shown).toEqual([
      {
        title: 'IN 1234 is ready',
        options: {
          body: 'Open it in myGroNext.',
          tag: N,
          icon: '/icon-192.png',
          badge: '/favicon-32.png',
          data: { n: N, firm: FIRM },
        },
      },
    ]);
  });

  it('sw: a push with a bad body still shows a plain notice', async () => {
    const w = load();
    await w.push(new SyntaxError('not json'));
    await w.push(null);
    await w.push('just text');
    expect(w.shown.map((s) => [s.title, s.options['body'], s.options['tag']])).toEqual([
      ['myGroNext', 'You have a new notice.', 'mygronext'],
      ['myGroNext', 'You have a new notice.', 'mygronext'],
      ['myGroNext', 'You have a new notice.', 'mygronext'],
    ]);
  });

  it('sw: over-long or non-string words are replaced, ids that are not UUIDs are dropped', async () => {
    const w = load();
    await w.push({ title: 'x'.repeat(81), body: 'y'.repeat(121), n: N, firm: 'nope' });
    await w.push({ title: 42, body: { a: 1 }, n: 'bad', firm: FIRM });
    for (const s of w.shown) {
      expect(s.title).toBe('myGroNext');
      expect(s.options['body']).toBe('You have a new notice.');
      expect(s.options['data']).toEqual({ n: null, firm: null });
    }
  });

  it('sw: a click focuses an open portal tab and tells it the notice', async () => {
    const w = load([{ url: 'https://elsewhere.example/' }, { url: `${ORIGIN}/#home` }]);
    await w.click({ n: N, firm: FIRM });
    expect(w.focused).toEqual([`${ORIGIN}/#home`]);
    expect(w.messages).toEqual([{ type: 'mygronext:notice', n: N, firm: FIRM }]);
    expect(w.clients.openWindow).not.toHaveBeenCalled();
  });

  it('sw: a click with no tab opens /#notice/<n>/<firm>, or /#notifications without ids', async () => {
    const w = load();
    await w.click({ n: N, firm: FIRM });
    await w.click({ n: null, firm: null });
    await w.click({ n: N, firm: 'x' });
    expect(w.clients.openWindow.mock.calls).toEqual([
      [`/#notice/${N}/${FIRM}`],
      ['/#notifications'],
      ['/#notifications'],
    ]);
  });

  it('sw: the file has no fetch listener, no caches, no indexedDB, no importScripts, no network call', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const banned of [
      /addEventListener\(\s*['"]fetch/,
      /\bcaches\b/,
      /\bindexedDB\b/,
      /\bimportScripts\b/,
      /\bfetch\s*\(/,
      /XMLHttpRequest/,
      /WebSocket/,
      /sendBeacon/,
      /localStorage|sessionStorage/,
    ])
      expect(code, String(banned)).not.toMatch(banned);
    expect(src.split('\n').length).toBeLessThan(80);
    expect([...load().handlers.keys()].sort()).toEqual([
      'activate',
      'install',
      'notificationclick',
      'push',
    ]);
  });
});
