/**
 * Letter read counts to Sales Connect (Ruling 401, docs/letters-contract.md section 3): for every
 * letter the portal holds, how many DISTINCT firms opened it (`letter_view`) and downloaded a file
 * of it (`letter_download`), from the usage events (Ruling 398). portal_sync is the reporting role
 * that may read analytics.event. Counts only: never a firm, a person or a time per event.
 *
 * HttpLetterReads POSTs the body signed with LETTER_READS_KEYS (X-Portal-*, its own keys) and
 * accepts only an answer signed for the same event. FakeLetterReads (development/test) keeps the
 * last body. A failed send just waits for the next run (every 30 minutes).
 */
import { randomUUID } from 'node:crypto';
import { type LetterReadsBody, LetterReadsBody as Body } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { readCapped } from '../catalogue/source.js';
import { sign, verifySignature } from '../provisioning/signature.js';

export interface LetterReadsSender {
  send(body: LetterReadsBody): Promise<void>;
}

export class LetterReadsError extends Error {
  constructor(readonly reason: string) {
    super(`letter reads not sent: ${reason}`);
    this.name = 'LetterReadsError';
  }
}

export class FakeLetterReads implements LetterReadsSender {
  last: LetterReadsBody | null = null;
  async send(body: LetterReadsBody): Promise<void> {
    this.last = body;
  }
}

export interface HttpLetterReadsOptions {
  url: string;
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

export class HttpLetterReads implements LetterReadsSender {
  constructor(private readonly o: HttpLetterReadsOptions) {}

  async send(doc: LetterReadsBody): Promise<void> {
    const f = this.o.fetch ?? globalThis.fetch;
    const now = this.o.now ?? Date.now;
    const [keyId, key] = [...this.o.keys][0] ?? [];
    if (keyId === undefined || key === undefined) throw new LetterReadsError('no_key');
    const body = Buffer.from(JSON.stringify(Body.parse(doc)), 'utf8');
    const timestamp = String(Math.floor(now() / 1000));
    const eventId = randomUUID();
    const res = await f(this.o.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-portal-key-id': keyId,
        'x-portal-timestamp': timestamp,
        'x-portal-event-id': eventId,
        'x-portal-signature': sign(key, keyId, timestamp, eventId, body),
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(30_000),
    });
    const bytes = await readCapped(res, 16 * 1024, () => new LetterReadsError('too_large'));
    if (res.status !== 200) throw new LetterReadsError(`http_${res.status}`);
    const h = (n: string): string => res.headers.get(n) ?? '';
    const verdict = verifySignature(
      {
        keyId: h('x-portal-key-id'),
        timestamp: h('x-portal-timestamp'),
        eventId: h('x-portal-event-id'),
        signature: h('x-portal-signature'),
      },
      bytes,
      this.o.keys,
      now(),
    );
    if (!verdict.ok) throw new LetterReadsError(`answer_${verdict.reason}`);
    if (h('x-portal-event-id') !== eventId) throw new LetterReadsError('answer_other_request');
  }
}

/** The counts of every letter the portal holds (distinct firms). */
export async function letterReadCounts(pool: pg.Pool, now: Date): Promise<LetterReadsBody> {
  const r = await pool.query<{ code: string; opened: number; downloaded: number }>(
    `SELECT l.code,
            count(DISTINCT e.firm_id) FILTER (WHERE e.kind = 'letter_view')::int AS opened,
            count(DISTINCT e.firm_id) FILTER (WHERE e.kind = 'letter_download')::int AS downloaded
       FROM catalogue.letter l
       LEFT JOIN analytics.event e
              ON e.subject_type = 'letter' AND e.subject_id = l.id::text
             AND e.kind IN ('letter_view', 'letter_download')
      GROUP BY l.code ORDER BY l.code LIMIT 2000`,
  );
  return { v: 1, asOf: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), letters: r.rows };
}

export class LetterReadsJob {
  constructor(
    private readonly deps: {
      pool: pg.Pool;
      sender: LetterReadsSender;
      log: Logger;
      now?: () => Date;
    },
  ) {}

  async run(): Promise<{ letters: number }> {
    const now = (this.deps.now ?? (() => new Date()))();
    const body = await letterReadCounts(this.deps.pool, now);
    await this.deps.sender.send(body);
    this.deps.log.info({ job: 'letter_reads', letters: body.letters.length }, 'letter reads sent');
    return { letters: body.letters.length };
  }
}
