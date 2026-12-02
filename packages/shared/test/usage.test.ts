import { describe, expect, it } from 'vitest';
import {
  CLIENT_EVENT_KINDS,
  FULL_NOTICE_LINK,
  FULL_PRIVACY_NOTICE_MD,
  PRIVACY_NOTICE,
  RESERVED_EVENT_KINDS,
  RETIRED_EVENT_KINDS,
  SERVER_EVENT_KINDS,
  USAGE_BATCH_MAX,
  USAGE_EVENT_KINDS,
  USAGE_PENDING_KEY,
  USAGE_PRIVACY_LINE,
  UsageQueue,
  ClientUsageEvent,
  UsageEventsBody,
  clientSubjectOk,
  listViewEvents,
  noticeBlocks,
  normaliseSearchQuery,
  persistableOffline,
  usagePropsOk,
  type ClientUsageEvent as Wire,
  type UsageSendResult,
} from '../src/index.js';

const P = '11111111-1111-4111-8111-111111111111';

describe('usage events (Ruling 398)', () => {
  it('every kind is server, client or reserved, once', () => {
    const all = [
      ...SERVER_EVENT_KINDS,
      ...CLIENT_EVENT_KINDS,
      ...RESERVED_EVENT_KINDS,
      ...RETIRED_EVENT_KINDS,
    ];
    expect(new Set(all).size).toBe(all.length);
    expect([...USAGE_EVENT_KINDS].sort()).toEqual([...all].sort());
    expect(RESERVED_EVENT_KINDS).toEqual(['scheme_view', 'scheme_join', 'scheme_progress_view']);
    expect(USAGE_EVENT_KINDS).not.toContain('photo_gallery_swipe');
  });

  it('a client event is strict: reserved and server kinds are refused', () => {
    expect(ClientUsageEvent.safeParse({ kind: 'product_view', subjectId: P }).success).toBe(true);
    for (const kind of [...RESERVED_EVENT_KINDS, 'search', 'order_placed', 'cart_add', 'nope'])
      expect(ClientUsageEvent.safeParse({ kind }).success).toBe(false);
    expect(ClientUsageEvent.safeParse({ kind: 'ledger_view', price: 1 }).success).toBe(false);
    // Ruling 399: the ledger kinds are retired: kept for history, never sent or recorded.
    expect(RETIRED_EVENT_KINDS).toEqual(['ledger_view', 'ledger_download']);
    for (const kind of RETIRED_EVENT_KINDS) {
      expect(ClientUsageEvent.safeParse({ kind }).success, kind).toBe(false);
      expect(USAGE_EVENT_KINDS, kind).toContain(kind);
      expect([...SERVER_EVENT_KINDS, ...CLIENT_EVENT_KINDS] as string[], kind).not.toContain(kind);
    }
    expect(UsageEventsBody.safeParse({ events: [] }).success).toBe(false);
    expect(UsageEventsBody.safeParse({ events: Array(USAGE_BATCH_MAX + 1).fill({}) }).success).toBe(
      false,
    );
  });

  it('the subject must fit the kind', () => {
    expect(clientSubjectOk({ kind: 'product_view', subjectId: P })).toBe(true);
    expect(clientSubjectOk({ kind: 'product_view' })).toBe(false);
    expect(clientSubjectOk({ kind: 'product_view', subjectId: 'laptops' })).toBe(false);
    expect(clientSubjectOk({ kind: 'group_view', subjectId: 'laptops' })).toBe(true);
    expect(clientSubjectOk({ kind: 'category_view', subjectId: 'IT' })).toBe(true);
    expect(clientSubjectOk({ kind: 'category_view', subjectId: 'XX' })).toBe(false);
    expect(clientSubjectOk({ kind: 'outstanding_view', subjectId: P })).toBe(false);
  });

  it('props never carry a price, stock, cost or location, and stay under 1 KB', () => {
    expect(usagePropsOk('search', { q: 'hp laptop', results: 3, fix: 'none', exact: false })).toBe(
      true,
    );
    expect(usagePropsOk('cart_add', { units: 2 })).toBe(true);
    expect(usagePropsOk('cart_add', { units: 2, price: '10.00' })).toBe(false);
    expect(usagePropsOk('order_placed', { lines: 2, total: 100 })).toBe(false);
    expect(usagePropsOk('product_view', { stock: 3 })).toBe(false);
    expect(usagePropsOk('login', { lat: 1 })).toBe(false);
    expect(
      usagePropsOk('search', { q: 'x'.repeat(121), results: 0, fix: 'none', exact: false }),
    ).toBe(false);
  });

  it('search words are normalised and cut to 120 characters', () => {
    expect(normaliseSearchQuery('  HP   Laptop\tI5 ')).toBe('hp laptop i5');
    expect(normaliseSearchQuery('a'.repeat(300))).toHaveLength(120);
  });

  it('a list records its category, groups and brands, never a search', () => {
    expect(listViewEvents({ category: 'IT', group: 'laptops,desktops', brand: 'hp' })).toEqual([
      { kind: 'category_view', subjectId: 'IT' },
      { kind: 'group_view', subjectId: 'laptops' },
      { kind: 'group_view', subjectId: 'desktops' },
      { kind: 'brand_view', subjectId: 'hp' },
    ]);
    expect(listViewEvents({ q: 'hp', brand: 'hp' })).toEqual([]);
    expect(listViewEvents({})).toEqual([]);
  });

  it('the pending queue is kept with the encrypted saved copies', () => {
    expect(USAGE_PENDING_KEY).toBe('/usage/pending');
    expect(persistableOffline(USAGE_PENDING_KEY)).toBe(true);
  });
});

describe('UsageQueue', () => {
  const make = (results: UsageSendResult[], now = { t: 1_000_000 }) => {
    const sent: Wire[][] = [];
    const q = new UsageQueue({
      now: () => now.t,
      send: async (events) => {
        sent.push(events);
        return results.shift() ?? 'sent';
      },
    });
    return { q, sent, now };
  };

  it('offline: events wait (at most 200, the oldest dropped), then go in batches of 50', async () => {
    const { q, sent, now } = make(['retry']);
    for (let i = 0; i < 230; i++) {
      now.t += 3_000;
      q.record('session_resume');
    }
    expect(q.size()).toBe(200);
    await q.flush(); // offline
    expect(q.size()).toBe(200);
    now.t += 10_000;
    await q.flush();
    expect(q.size()).toBe(0);
    expect(sent.map((b) => b.length)).toEqual([50, 50, 50, 50, 50]);
    expect(sent[1]?.[0]?.queuedSec).toBeGreaterThan(0);
  });

  it('a refused batch is dropped; a re-render within 2 s is one view', async () => {
    const { q, sent, now } = make(['drop']);
    q.record('product_view', P);
    q.record('product_view', P);
    now.t += 2_500;
    q.record('product_view', P);
    expect(q.size()).toBe(2);
    await q.flush();
    expect(sent).toHaveLength(1);
    expect(q.size()).toBe(0);
  });

  it('a bad subject is never queued', () => {
    const { q } = make([]);
    q.record('product_view', 'not-a-uuid');
    q.record('outstanding_view', P);
    expect(q.size()).toBe(0);
  });

  it('wipe (log out, firm switch) forgets everything, also a flush on its way', async () => {
    let release: (r: UsageSendResult) => void = () => undefined;
    const q = new UsageQueue({
      send: () =>
        new Promise<UsageSendResult>((r) => {
          release = r;
        }),
    });
    q.record('offer_list_view');
    const f = q.flush();
    q.wipe();
    q.record('outstanding_view');
    release('retry');
    await f;
    expect(q.pending().map((e) => e.kind)).toEqual(['outstanding_view']);
    q.wipe();
    expect(q.size()).toBe(0);
  });

  it('uses the given store', () => {
    let saved: unknown[] = [];
    const q = new UsageQueue({
      send: async () => 'sent',
      store: { load: () => saved as never, save: (e) => (saved = e) },
    });
    q.record('outstanding_view');
    expect(saved).toHaveLength(1);
  });
});

describe('privacy copy (Ruling 398)', () => {
  it('the consent text says in plain words what is recorded, with no opt-out', () => {
    expect(PRIVACY_NOTICE.en).toContain(USAGE_PRIVACY_LINE);
    expect(USAGE_PRIVACY_LINE).toMatch(/products, offers, documents and letters/);
    expect(USAGE_PRIVACY_LINE).toMatch(/search/);
    expect(USAGE_PRIVACY_LINE).toMatch(/order/);
    expect(USAGE_PRIVACY_LINE).toMatch(/never sell/);
    expect(PRIVACY_NOTICE.en).not.toMatch(/opt.?out|turn off|switch off/i);
    expect(PRIVACY_NOTICE.en).not.toMatch(/partner portal/i);
    expect(FULL_NOTICE_LINK).toBe('Read the full privacy notice');
  });

  it('the full notice is the owner text, placeholders kept, and parses into blocks', () => {
    expect(FULL_PRIVACY_NOTICE_MD).toMatch(/^# myGroNext Privacy Notice/);
    expect(FULL_PRIVACY_NOTICE_MD).toContain('[Name]');
    expect(FULL_PRIVACY_NOTICE_MD).toContain('cannot be switched off');
    expect(FULL_PRIVACY_NOTICE_MD).not.toMatch(/partner portal/i);
    const b = noticeBlocks();
    expect(b[0]).toEqual({
      kind: 'heading',
      level: 1,
      spans: [{ text: 'myGroNext Privacy Notice', bold: false }],
    });
    expect(b.some((x) => x.kind === 'rule')).toBe(true);
    expect(
      b.some(
        (x) =>
          x.kind === 'item' &&
          x.spans.some((s) => s.bold && s.text === 'We never sell your information'),
      ) ||
        b.some(
          (x) =>
            x.kind === 'para' &&
            x.spans.some((s) => s.bold && s.text === 'We never sell your information'),
        ),
    ).toBe(true);
  });
});
