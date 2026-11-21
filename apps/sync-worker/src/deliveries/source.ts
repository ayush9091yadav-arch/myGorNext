/**
 * Where delivery states come from (Rulings 94, 177; docs/delivery-contract.md): Sales Connect's
 * SC-3 feed over a signed POST (HttpDeliverySource, unused until SC-3 exists) or, in development
 * and test only, JSON files shaped like the feed's answer (FixtureDeliverySource).
 *
 * The feed has its OWN keys (DELIVERY_FEED_KEYS, `X-Portal-*` headers), as the issue push: the
 * request is signed over its exact body bytes; the answer must be signed the same way over its
 * exact bytes and carry the request's event id, or it is thrown away. Errors and logs never carry
 * a key, a signature or a feed value.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DeliveryFeedRequest, DeliveryFeedResponse } from '@mygronext/shared';
import { readCapped } from '../catalogue/source.js';
import { sign, verifySignature } from '../provisioning/signature.js';

/** The contract's answer cap. */
export const MAX_DELIVERY_ANSWER_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

export type DeliveryFeedRow = DeliveryFeedResponse['deliveries'][number];

export interface DeliverySource {
  /** The states Sales Connect reports for these invoices (OINV.DocEntry) of one card. */
  states(cardCode: string, invoices: number[]): Promise<DeliveryFeedRow[]>;
}

/** Why an answer was not used. Codes only, never a value from the answer. */
export class DeliveryFeedError extends Error {
  constructor(readonly reason: string) {
    super(`delivery feed: ${reason}`);
    this.name = 'DeliveryFeedError';
  }
}

/** A good answer for `cardCode`, or DeliveryFeedError. Unknown keys are dropped by the schema. */
function checkAnswer(json: unknown, cardCode: string): DeliveryFeedRow[] {
  const parsed = DeliveryFeedResponse.safeParse(json);
  if (!parsed.success) throw new DeliveryFeedError('bad_answer');
  if (parsed.data.cardCode !== cardCode) throw new DeliveryFeedError('wrong_card');
  return parsed.data.deliveries;
}

const CARD = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;

/** Reads `<dir>/<cardCode>.json` (a DeliveryFeedResponse). Development/test only. */
export class FixtureDeliverySource implements DeliverySource {
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureDeliverySource is allowed only in development or test');
  }

  async states(cardCode: string, invoices: number[]): Promise<DeliveryFeedRow[]> {
    DeliveryFeedRequest.parse({ v: 1, cardCode, invoices });
    if (!CARD.test(cardCode)) throw new DeliveryFeedError('bad_card');
    let raw: string;
    try {
      raw = await readFile(join(this.dir, `${cardCode}.json`), 'utf8');
    } catch {
      return []; // no file: Sales Connect has no Delivery Order for the card
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new DeliveryFeedError('not_json');
    }
    // Like SC-3: only the asked invoices are answered.
    const asked = new Set(invoices);
    return checkAnswer(json, cardCode).filter((d) => asked.has(d.invoiceDocEntry));
  }
}

export interface HttpDeliverySourceOptions {
  /** DELIVERY_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** DELIVERY_FEED_KEYS: key id -> key; the first signs. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

export class HttpDeliverySource implements DeliverySource {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly o: HttpDeliverySourceOptions) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.now = o.now ?? Date.now;
  }

  async states(cardCode: string, invoices: number[]): Promise<DeliveryFeedRow[]> {
    const [keyId, key] = [...this.o.keys][0] ?? [];
    if (keyId === undefined || key === undefined) throw new DeliveryFeedError('no_key');
    const body = Buffer.from(
      JSON.stringify(DeliveryFeedRequest.parse({ v: 1, cardCode, invoices })),
      'utf8',
    );
    const timestamp = String(Math.floor(this.now() / 1000));
    const eventId = randomUUID();
    const res = await this.fetch(this.o.url, {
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
      signal: AbortSignal.timeout(this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new DeliveryFeedError(`http_${res.status}`);
    }
    const bytes = await readCapped(
      res,
      MAX_DELIVERY_ANSWER_BYTES,
      () => new DeliveryFeedError('too_large'),
    );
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
      this.now(),
    );
    if (!verdict.ok) throw new DeliveryFeedError(`answer_${verdict.reason}`);
    // The answer belongs to this request: a replayed answer to another call is refused.
    if (h('x-portal-event-id') !== eventId) throw new DeliveryFeedError('answer_other_request');
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new DeliveryFeedError('not_json');
    }
    return checkAnswer(json, cardCode);
  }
}
