/**
 * Where a "Report a problem" goes (docs/team-issues-contract.md §2): Sales Connect's SC-6 issue
 * receiver over a signed POST (HttpIssueReceiver, unused until SC-6 has it) or, in development and
 * test only, an in-memory fake (FakeIssueReceiver, shown on the loopback `/dev/issues`).
 *
 * The push has its OWN keys (ISSUE_PUSH_KEYS, `X-Portal-*` headers): each direction has its own
 * key, as in the provisioning contract. The request is signed over the exact body bytes; the
 * answer must be signed the same way over its exact bytes and name the same issue id, or it does
 * not count. Errors and logs never carry a key, a signature or the partner's text.
 */
import { randomUUID } from 'node:crypto';
import { IssuePushAck } from '@mygronext/shared';
import { sign, verifySignature } from '../provisioning/signature.js';

/** The contract's body cap (16 KB); a body this size is never built (text ≤ 1,000). */
export const MAX_PUSH_BYTES = 16 * 1024;
const MAX_ANSWER_BYTES = 16 * 1024;
const PUSH_TIMEOUT_MS = 20_000;

export type PushAnswer =
  | { kind: 'ack'; name: string }
  | { kind: 'refused'; status: number }
  | { kind: 'retry'; reason: string };

export interface IssueReceiver {
  /** Sends one issue body (the exact bytes) for issue `id`. Never throws for an HTTP answer. */
  send(id: string, body: Buffer): Promise<PushAnswer>;
}

export interface ReceivedIssue {
  id: string;
  at: string;
  body: unknown;
}

/** Development/test: acknowledges every issue, keeps the last 50 in memory. */
export class FakeIssueReceiver implements IssueReceiver {
  private readonly got: ReceivedIssue[] = [];
  private n = 0;

  constructor(nodeEnv: string | undefined) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FakeIssueReceiver is allowed only in development or test');
  }

  send(id: string, body: Buffer): Promise<PushAnswer> {
    this.got.push({ id, at: new Date().toISOString(), body: JSON.parse(body.toString('utf8')) });
    if (this.got.length > 50) this.got.shift();
    this.n += 1;
    return Promise.resolve({ kind: 'ack', name: `PI-DEV-${String(this.n).padStart(5, '0')}` });
  }

  recent(n: number): ReceivedIssue[] {
    return this.got.slice(-n).reverse();
  }
}

export interface HttpIssueReceiverOptions {
  /** ISSUE_PUSH_URL (https outside development/test; config enforces it). */
  url: string;
  /** ISSUE_PUSH_KEYS: key id -> key; the first signs. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

export class HttpIssueReceiver implements IssueReceiver {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly o: HttpIssueReceiverOptions) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.now = o.now ?? Date.now;
  }

  async send(id: string, body: Buffer): Promise<PushAnswer> {
    const [keyId, key] = [...this.o.keys][0] ?? [];
    if (keyId === undefined || key === undefined) return { kind: 'retry', reason: 'no_key' };
    const timestamp = String(Math.floor(this.now() / 1000));
    const eventId = randomUUID();
    let res: Response;
    try {
      res = await this.fetch(this.o.url, {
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
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
    } catch (err) {
      return { kind: 'retry', reason: err instanceof Error ? err.name : 'network' };
    }
    if (res.status !== 200 && res.status !== 409) {
      await res.body?.cancel().catch(() => undefined);
      return res.status >= 400 && res.status < 500
        ? { kind: 'refused', status: res.status }
        : { kind: 'retry', reason: `http_${res.status}` };
    }
    const bytes = await readCapped(res);
    if (bytes === null) return { kind: 'retry', reason: 'too_large' };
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
    if (!verdict.ok) return { kind: 'retry', reason: `answer_${verdict.reason}` };
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch {
      return { kind: 'retry', reason: 'answer_not_json' };
    }
    const ack = IssuePushAck.safeParse(json);
    if (!ack.success || ack.data.id !== id) return { kind: 'retry', reason: 'answer_bad_ack' };
    return { kind: 'ack', name: ack.data.name };
  }
}

async function readCapped(res: Response): Promise<Buffer | null> {
  if (Number(res.headers.get('content-length') ?? '0') > MAX_ANSWER_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > MAX_ANSWER_BYTES ? null : buf;
}
