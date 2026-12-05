import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedRejected, fetchSignedFeed } from '../src/catalogue/source.js';
import { HttpLettersSource, LetterFileRefused } from '../src/letters/source.js';
import { sign } from '../src/provisioning/signature.js';
import { createHash } from 'node:crypto';
import { SmtpMailer, SMTP_TIMEOUT_MS } from '../src/notify/mailer.js';

// Integration M4: a signed answer must carry the event id of ITS request (when switched on).
const KEY = Buffer.alloc(32, 7);
const KEYS = new Map([['k1', KEY]]);
const NOW = Date.parse('2026-12-05T06:00:00Z');
const BODY = Buffer.from('{"v":1}');

/** A Sales Connect that signs a fresh answer, with the request's event id or its own. */
const sc =
  (echo: boolean, onRequest?: (h: Record<string, string>) => void) =>
  async (_url: string, init: RequestInit): Promise<Response> => {
    const h = init.headers as Record<string, string>;
    onRequest?.(h);
    const ts = String(Math.floor(NOW / 1000));
    const ev = echo ? h['x-catalogue-event-id']! : randomUUID();
    return new Response(new Uint8Array(BODY), {
      status: 200,
      headers: {
        'x-catalogue-key-id': 'k1',
        'x-catalogue-timestamp': ts,
        'x-catalogue-event-id': ev,
        'x-catalogue-signature': sign(KEY, 'k1', ts, ev, BODY),
      },
    });
  };
const feed = (f: ReturnType<typeof sc>) =>
  fetchSignedFeed({
    url: 'https://sc.test/feed',
    keys: KEYS,
    fetch: f as typeof fetch,
    now: () => NOW,
  });

afterEach(() => vi.unstubAllEnvs());

describe('FEED_REQUIRE_EVENT_ECHO', () => {
  it('off (default): an answer with another event id is still accepted', async () => {
    expect(await feed(sc(false))).toEqual({ v: 1 });
  });

  it('on: an answer that echoes the request event id is accepted', async () => {
    vi.stubEnv('FEED_REQUIRE_EVENT_ECHO', 'true');
    expect(await feed(sc(true))).toEqual({ v: 1 });
  });

  it('on: a validly signed answer for another request is refused as event_mismatch', async () => {
    vi.stubEnv('FEED_REQUIRE_EVENT_ECHO', 'true');
    await expect(feed(sc(false))).rejects.toMatchObject({
      constructor: FeedRejected,
      reason: 'event_mismatch',
    });
  });

  it('on: a letter file answer for another request is refused; the right one passes', async () => {
    vi.stubEnv('FEED_REQUIRE_EVENT_ECHO', 'true');
    const sha = createHash('sha256').update(BODY).digest('hex');
    const src = (echo: boolean) =>
      new HttpLettersSource({
        url: 'https://sc.test/feed',
        fileUrl: 'https://sc.test/file',
        keys: KEYS,
        fetch: sc(echo) as typeof fetch,
        now: () => NOW,
      });
    expect(await src(true).file('PL-1', sha)).toEqual(BODY);
    await expect(src(false).file('PL-1', sha)).rejects.toBeInstanceOf(LetterFileRefused);
  });
});

describe('SmtpMailer timeouts (resilience L3)', () => {
  it('connect, greeting and socket timeouts are set and the URL is still honoured', () => {
    const m = new SmtpMailer({ url: 'smtps://u:p@mail.example.test:465', from: 'a@example.test' });
    const o = (
      m as unknown as {
        transport: { transporter: { options: Record<string, unknown> } };
      }
    ).transport.transporter.options;
    expect(SMTP_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
    expect(SMTP_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    expect(o).toMatchObject({
      host: 'mail.example.test',
      port: 465,
      secure: true,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
    m.close();
  });
});
