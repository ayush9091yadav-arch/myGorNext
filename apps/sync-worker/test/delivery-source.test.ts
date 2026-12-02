import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DeliveryFeedError,
  FixtureDeliverySource,
  HttpDeliverySource,
  MAX_DELIVERY_ANSWER_BYTES,
} from '../src/deliveries/source.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';

const KEY = Buffer.alloc(32, 9);
const keys = new Map([['d1', KEY]]);
const NOW = 1_795_000_000_000;
const URL_ = 'https://xc.internal.test/api/method/delivery_feed';

interface Seen {
  url: string;
  init: RequestInit;
  body: Buffer;
}

/** A fake SC-3: answers `answer` signed with `key` (and, by default, the request's event id). */
function fakeFeed(
  answer: (req: { cardCode: string; invoices: number[] }) => unknown,
  o: { status?: number; key?: Buffer; eventId?: string; raw?: Buffer; ts?: number } = {},
): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    const body = Buffer.from(init.body as Uint8Array);
    seen.push({ url: String(url), init, body });
    const req = JSON.parse(body.toString('utf8')) as { cardCode: string; invoices: number[] };
    const bytes = o.raw ?? Buffer.from(JSON.stringify(answer(req)), 'utf8');
    const reqHeaders = init.headers as Record<string, string>;
    const eventId = o.eventId ?? reqHeaders['x-portal-event-id']!;
    const ts = String(Math.floor((o.ts ?? NOW) / 1000));
    return new Response(new Uint8Array(bytes), {
      status: o.status ?? 200,
      headers: {
        'content-type': 'application/json',
        'x-portal-key-id': 'd1',
        'x-portal-timestamp': ts,
        'x-portal-event-id': eventId,
        'x-portal-signature': sign(o.key ?? KEY, 'd1', ts, eventId, bytes),
      },
    });
  }) as typeof fetch;
  return { fetch: f, seen };
}

const answerFor = (req: { cardCode: string; invoices: number[] }) => ({
  v: 1,
  cardCode: req.cardCode,
  deliveries: req.invoices.map((n, i) => ({
    invoiceDocEntry: n,
    status: i === 0 ? 'delivered' : 'out_for_delivery',
    statusOn: '2026-11-20',
    driverPhone: '+919876543210',
  })),
});

const source = (f: typeof fetch) =>
  new HttpDeliverySource({ url: URL_, keys, fetch: f, now: () => NOW });

describe('HttpDeliverySource', () => {
  it('http source signs the body as provisioning does', async () => {
    const feed = fakeFeed(answerFor);
    const rows = await source(feed.fetch).states('C-0001', [4101, 4102]);
    expect(rows).toEqual([
      { invoiceDocEntry: 4101, status: 'delivered', statusOn: '2026-11-20' },
      { invoiceDocEntry: 4102, status: 'out_for_delivery', statusOn: '2026-11-20' },
    ]);
    const { init, body, url } = feed.seen[0]!;
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(body.toString('utf8'))).toEqual({
      v: 1,
      cardCode: 'C-0001',
      invoices: [4101, 4102],
    });
    const h = init.headers as Record<string, string>;
    expect(h['x-portal-key-id']).toBe('d1');
    expect(h['x-portal-timestamp']).toBe(String(NOW / 1000));
    expect(h['x-portal-event-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      verifySignature(
        {
          keyId: h['x-portal-key-id']!,
          timestamp: h['x-portal-timestamp']!,
          eventId: h['x-portal-event-id']!,
          signature: h['x-portal-signature']!,
        },
        body,
        keys,
        NOW,
      ),
    ).toEqual({ ok: true, keyId: 'd1' });
    // Free text sent by mistake is dropped by the schema, never returned.
    expect(JSON.stringify(rows)).not.toContain('9876543210');
  });

  it('refuses a redirect, a wrong card and an oversized body', async () => {
    const reason = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'resolved';
      } catch (err) {
        return err instanceof DeliveryFeedError ? err.reason : String(err);
      }
    };
    // fetch with redirect: 'error' rejects on a redirect: the error comes through as it is.
    const redirecting = (async () => {
      throw new TypeError('fetch failed: redirect');
    }) as unknown as typeof fetch;
    await expect(source(redirecting).states('C-1', [1])).rejects.toThrow(/redirect/);
    const wrongCard = fakeFeed((r) => ({ ...answerFor(r), cardCode: 'C-OTHER' }));
    expect(await reason(source(wrongCard.fetch).states('C-1', [1]))).toBe('wrong_card');
    const big = fakeFeed(answerFor, { raw: Buffer.alloc(MAX_DELIVERY_ANSWER_BYTES + 1, 32) });
    expect(await reason(source(big.fetch).states('C-1', [1]))).toBe('too_large');
    // The answer must be signed with the feed key, for this very request, and be fresh.
    expect(
      await reason(
        source(fakeFeed(answerFor, { key: Buffer.alloc(32, 1) }).fetch).states('C-1', [1]),
      ),
    ).toBe('answer_bad_signature');
    expect(
      await reason(
        source(
          fakeFeed(answerFor, { eventId: '00000000-0000-4000-8000-000000000000' }).fetch,
        ).states('C-1', [1]),
      ),
    ).toBe('answer_other_request');
    expect(
      await reason(source(fakeFeed(answerFor, { ts: NOW - 600_000 }).fetch).states('C-1', [1])),
    ).toBe('answer_stale');
    expect(
      await reason(source(fakeFeed(answerFor, { status: 503 }).fetch).states('C-1', [1])),
    ).toBe('http_503');
    // The request echoed back with its own headers: the signature and the event id hold (one
    // key signs both ways), but a request is not an answer, so nothing is taken from it.
    const echo = (async (_url: string | URL, init: RequestInit = {}) =>
      new Response(init.body as Uint8Array, {
        status: 200,
        headers: init.headers as Record<string, string>,
      })) as typeof fetch;
    expect(await reason(source(echo).states('C-1', [1]))).toBe('bad_answer');
    expect(
      await reason(
        source(fakeFeed(() => ({ v: 2, cardCode: 'C-1', deliveries: [] })).fetch).states(
          'C-1',
          [1],
        ),
      ),
    ).toBe('bad_answer');
    expect(
      await reason(
        source(fakeFeed(answerFor, { raw: Buffer.from('<html>') }).fetch).states('C-1', [1]),
      ),
    ).toBe('not_json');
    // At most 200 invoices per call (the request schema).
    await expect(
      source(fakeFeed(answerFor).fetch).states(
        'C-1',
        Array.from({ length: 201 }, (_, i) => i + 1),
      ),
    ).rejects.toThrow();
  });
});

describe('FixtureDeliverySource', () => {
  it('fixture source is development/test only, answers only the asked invoices of its card', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deliv-fx-'));
    try {
      writeFileSync(
        join(dir, 'C-DEV-1.json'),
        JSON.stringify({
          v: 1,
          cardCode: 'C-DEV-1',
          deliveries: [
            { invoiceDocEntry: 1, status: 'delivered', statusOn: '2026-11-01' },
            { invoiceDocEntry: 2, status: 'pending', statusOn: null },
          ],
        }),
      );
      writeFileSync(
        join(dir, 'C-DEV-2.json'),
        JSON.stringify({ v: 1, cardCode: 'C-DEV-1', deliveries: [] }),
      );
      const fx = new FixtureDeliverySource(dir, 'test');
      expect(await fx.states('C-DEV-1', [1])).toEqual([
        { invoiceDocEntry: 1, status: 'delivered', statusOn: '2026-11-01' },
      ]);
      expect(await fx.states('C-NONE', [1])).toEqual([]);
      await expect(fx.states('C-DEV-2', [1])).rejects.toThrow(/wrong_card/);
      await expect(fx.states('../C-DEV-1', [1])).rejects.toThrow();
      expect(new FixtureDeliverySource(dir, 'development')).toBeInstanceOf(FixtureDeliverySource);
      for (const env of ['production', 'staging', undefined])
        expect(() => new FixtureDeliverySource(dir, env)).toThrow(/development or test/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
