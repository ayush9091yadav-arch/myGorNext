/**
 * SC-7 order intake (plan 13, docs/order-request-contract.md): the signed channel to Sales
 * Connect. Two endpoints, one key list (ORDER_KEYS, its own: Ruling 261):
 *
 * - ORDER_PUSH_URL takes an `order_request` or an `order_change` body and answers a signed
 *   `order_ack` / `order_change_ack` naming the same id (200 new, 409 already had it).
 * - ORDER_STATUS_URL takes an `order_status_request` (up to 100 ids) and answers a signed
 *   `order_status` body.
 *
 * Every request is signed over its exact bytes (`X-Portal-*`); every answer must be signed the
 * same way over its exact bytes AND carry the request's event id, or it does not count (a
 * replayed answer to another request is refused). Only a 400, 413 or 422 that is itself signed
 * for the request refuses a body for good (Ruling 274); every other answer, an unsigned refusal
 * too, is tried again. Errors and logs never carry
 * a key, a signature, a partner's name or remarks.
 *
 * FakeOrderChannel (development and test only) acknowledges every push, keeps the bodies and
 * answers the status pull from states a test (or `/dev/orders`) sets.
 */
import { randomUUID } from 'node:crypto';
import {
  MAX_ORDER_ISSUE_STATUS_BYTES,
  OrderIssuePushAck,
  type OrderIssueStatusEntry,
  OrderPushAck,
  type OrderChangePush,
  type OrderRequestPush,
  type OrderStatusEntry,
  type ScOrderState,
} from '@mygronext/shared';
import { readCapped } from '../catalogue/source.js';
import { sign, verifySignature } from '../provisioning/signature.js';
import type { PushAnswer } from '../issues/receiver.js';

export type { PushAnswer };

/** The contract's request cap: 40 lines with bundles fit in well under 64 KB. */
export const MAX_ORDER_BYTES = 64 * 1024;
const MAX_ACK_BYTES = 16 * 1024;
/** A status answer for 100 orders, 40 lines and 20 invoices each, fits in 1 MB. */
export const MAX_STATUS_BYTES = 1024 * 1024;
const TIMEOUT_MS = 20_000;
const FINAL_STATUSES: ReadonlySet<number> = new Set([400, 413, 422]);

export type StatusAnswer = { kind: 'ok'; json: unknown } | { kind: 'retry'; reason: string };

export interface OrderChannel {
  /** Sends one order or change body (exact bytes) for `id`. Never throws for an HTTP answer. */
  push(kind: 'order' | 'change', id: string, body: Buffer): Promise<PushAnswer>;
  /** Asks for the status of the orders in the body; the answer is raw (checked by the job). */
  status(body: Buffer): Promise<StatusAnswer>;
}

/**
 * Ruling 405: "Help with this order", the two sibling endpoints on the same keys and signing:
 * ORDER_ISSUE_PUSH_URL takes one `order_issue` (answer `order_issue_ack`), ORDER_ISSUE_STATUS_URL
 * one `order_issue_status_request` (answer `order_issue_status`).
 */
export interface OrderIssueChannel {
  pushIssue(id: string, body: Buffer): Promise<PushAnswer>;
  issueStatus(body: Buffer): Promise<StatusAnswer>;
}

export interface HttpOrderChannelOptions {
  pushUrl: string;
  statusUrl: string;
  /** Ruling 405: both or neither (the issue jobs run only with both). */
  issuePushUrl?: string;
  issueStatusUrl?: string;
  /** ORDER_KEYS: key id -> key; the first signs. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

type Signed = { kind: 'ok'; bytes: Buffer; status: number } | { kind: 'fail'; answer: PushAnswer };

/**
 * The signed transport every Sales Connect channel shares (one signed POST, an answer signed for
 * that request); each channel brings its own key list and URLs (Ruling 155, one key one job).
 */
export abstract class SignedChannel {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly signer: {
      keys: Map<string, Buffer>;
      fetch?: typeof fetch;
      now?: () => number;
    },
  ) {
    this.fetch = signer.fetch ?? globalThis.fetch;
    this.now = signer.now ?? Date.now;
  }

  protected async statusAt(url: string, body: Buffer, cap: number): Promise<StatusAnswer> {
    const r = await this.call(url, body, cap, false);
    if (r.kind === 'fail')
      return { kind: 'retry', reason: r.answer.kind === 'retry' ? r.answer.reason : 'refused' };
    try {
      return { kind: 'ok', json: JSON.parse(r.bytes.toString('utf8')) };
    } catch {
      return { kind: 'retry', reason: 'answer_not_json' };
    }
  }

  /** One signed POST; the answer's bytes when it is a 200 (or 409 for a push) signed for us. */
  protected async call(url: string, body: Buffer, cap: number, push: boolean): Promise<Signed> {
    const [keyId, key] = [...this.signer.keys][0] ?? [];
    if (keyId === undefined || key === undefined)
      return { kind: 'fail', answer: { kind: 'retry', reason: 'no_key' } };
    const timestamp = String(Math.floor(this.now() / 1000));
    const eventId = randomUUID();
    let res: Response;
    try {
      res = await this.fetch(url, {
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
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      return {
        kind: 'fail',
        answer: { kind: 'retry', reason: err instanceof Error ? err.name : 'network' },
      };
    }
    // A refusal (400, 413, 422) is final only when Sales Connect signed it for this request
    // (Ruling 274): a proxy's or a framework's own error page, or a replayed refusal, is tried
    // again like any other failure, so it can never lose an order.
    const refusal = push && FINAL_STATUSES.has(res.status);
    if (res.status !== 200 && !(push && res.status === 409) && !refusal) {
      await res.body?.cancel().catch(() => undefined);
      return { kind: 'fail', answer: { kind: 'retry', reason: `http_${res.status}` } };
    }
    const unsigned = (reason: string): Signed => ({
      kind: 'fail',
      answer: { kind: 'retry', reason: refusal ? `http_${res.status}_${reason}` : reason },
    });
    let bytes: Buffer;
    try {
      bytes = await readCapped(res, refusal ? MAX_ACK_BYTES : cap, () => new Error('too_large'));
    } catch (err) {
      return unsigned(
        err instanceof Error && err.message === 'too_large' ? 'too_large' : 'answer_cut',
      );
    }
    const h = (n: string): string => res.headers.get(n) ?? '';
    const verdict = verifySignature(
      {
        keyId: h('x-portal-key-id'),
        timestamp: h('x-portal-timestamp'),
        eventId: h('x-portal-event-id'),
        signature: h('x-portal-signature'),
      },
      bytes,
      this.signer.keys,
      this.now(),
    );
    if (!verdict.ok) return unsigned(`answer_${verdict.reason}`);
    // The answer belongs to THIS request: a signed answer to another one is not ours.
    if (h('x-portal-event-id') !== eventId) return unsigned('answer_other_event');
    if (refusal) return { kind: 'fail', answer: { kind: 'refused', status: res.status } };
    return { kind: 'ok', bytes, status: res.status };
  }
}

export class HttpOrderChannel extends SignedChannel implements OrderChannel, OrderIssueChannel {
  constructor(private readonly o: HttpOrderChannelOptions) {
    super(o);
  }

  async push(kind: 'order' | 'change', id: string, body: Buffer): Promise<PushAnswer> {
    const r = await this.call(this.o.pushUrl, body, MAX_ACK_BYTES, true);
    if (r.kind === 'fail') return r.answer;
    let json: unknown;
    try {
      json = JSON.parse(r.bytes.toString('utf8'));
    } catch {
      return { kind: 'retry', reason: 'answer_not_json' };
    }
    const ack = OrderPushAck.safeParse(json);
    const want = kind === 'order' ? 'order_ack' : 'order_change_ack';
    if (!ack.success || ack.data.id !== id || ack.data.kind !== want)
      return { kind: 'retry', reason: 'answer_bad_ack' };
    return { kind: 'ack', name: ack.data.name };
  }

  async pushIssue(id: string, body: Buffer): Promise<PushAnswer> {
    if (this.o.issuePushUrl === undefined) return { kind: 'retry', reason: 'no_url' };
    const r = await this.call(this.o.issuePushUrl, body, MAX_ACK_BYTES, true);
    if (r.kind === 'fail') return r.answer;
    let json: unknown;
    try {
      json = JSON.parse(r.bytes.toString('utf8'));
    } catch {
      return { kind: 'retry', reason: 'answer_not_json' };
    }
    const ack = OrderIssuePushAck.safeParse(json);
    if (!ack.success || ack.data.id !== id) return { kind: 'retry', reason: 'answer_bad_ack' };
    return { kind: 'ack', name: ack.data.name };
  }

  async issueStatus(body: Buffer): Promise<StatusAnswer> {
    if (this.o.issueStatusUrl === undefined) return { kind: 'retry', reason: 'no_url' };
    return this.statusAt(this.o.issueStatusUrl, body, MAX_ORDER_ISSUE_STATUS_BYTES);
  }

  async status(body: Buffer): Promise<StatusAnswer> {
    return this.statusAt(this.o.statusUrl, body, MAX_STATUS_BYTES);
  }
}

export interface ReceivedOrder {
  kind: 'order' | 'change';
  id: string;
  at: string;
  body: OrderRequestPush | OrderChangePush;
}

/** Development/test: an in-memory Sales Connect. */
export class FakeOrderChannel implements OrderChannel, OrderIssueChannel {
  private readonly got: ReceivedOrder[] = [];
  private readonly names = new Map<string, string>();
  private readonly states = new Map<string, OrderStatusEntry>();
  private readonly firms = new Map<string, string>();
  /** Ruling 402: a pushed pickup's booking, answered as `booked` until setStatus says more. */
  private readonly bookings = new Map<string, NonNullable<OrderStatusEntry['pickup']>>();
  private n = 0;
  /** The next pushes answer this instead of an ack (tests). */
  nextAnswers: PushAnswer[] = [];
  /** The next status pulls answer this raw JSON instead (tests). */
  nextStatus: StatusAnswer[] = [];

  constructor(nodeEnv: string | undefined) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FakeOrderChannel is allowed only in development or test');
  }

  push(kind: 'order' | 'change', id: string, body: Buffer): Promise<PushAnswer> {
    const forced = this.nextAnswers.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const parsed = JSON.parse(body.toString('utf8')) as OrderRequestPush | OrderChangePush;
    this.got.push({ kind, id, at: new Date().toISOString(), body: parsed });
    if (this.got.length > 200) this.got.shift();
    // 409 semantics: the same id again gets the same name.
    let name = this.names.get(id);
    if (name === undefined) {
      this.n += 1;
      name = `${kind === 'order' ? 'SOA' : 'SOA-CR'}-DEV-${String(this.n).padStart(5, '0')}`;
      this.names.set(id, name);
    }
    if (kind === 'order') {
      this.firms.set(id, parsed.firm);
      const p = (parsed as { pickup?: { branch: string; date: string; slot: string } }).pickup;
      if (p !== undefined)
        this.bookings.set(id, {
          state: 'booked',
          at: null,
          branch: p.branch,
          date: p.date,
          slot: p.slot,
        });
    }
    return Promise.resolve({ kind: 'ack', name });
  }

  status(body: Buffer): Promise<StatusAnswer> {
    const forced = this.nextStatus.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const req = JSON.parse(body.toString('utf8')) as { v?: number; ids: string[] };
    // A v1 request gets a v1 answer, as Sales Connect does (Ruling 397); only v3 carries the
    // pickup (Ruling 402).
    const v = req.v === 1 ? 1 : req.v === 2 ? 2 : 3;
    const v1 = v === 1;
    const asV1 = (e: OrderStatusEntry): OrderStatusEntry => {
      const { pickup, ...rest } = e;
      const out: OrderStatusEntry = v === 3 ? { ...rest, pickup: pickup ?? null } : rest;
      return !v1
        ? out
        : {
            ...out,
            state:
              e.state === 'part_approved'
                ? 'received'
                : e.state === 'confirmed'
                  ? 'approved'
                  : e.state,
          };
    };
    const orders: OrderStatusEntry[] = [];
    const unknown: string[] = [];
    for (const id of req.ids) {
      const s = this.states.get(id);
      if (s !== undefined) orders.push(asV1(s));
      else if (this.firms.has(id))
        orders.push(
          asV1({
            id,
            firm: this.firms.get(id) ?? '',
            state: 'received',
            stateAt: new Date().toISOString(),
            lines: [],
            invoices: [],
            changes: [],
            pickup: this.bookings.get(id) ?? null,
          }),
        );
      else unknown.push(id);
    }
    return Promise.resolve({
      kind: 'ok',
      json: {
        v,
        kind: 'order_status',
        generatedAt: new Date().toISOString(),
        orders,
        unknown,
      },
    });
  }

  /** Sets what Sales Connect says about a received order (tests and `/dev/orders`). */
  setStatus(
    id: string,
    state: ScOrderState,
    extra: Partial<Omit<OrderStatusEntry, 'id' | 'state'>> = {},
    pickup?: 'booked' | 'ready' | 'collected',
  ): boolean {
    const firm = this.firms.get(id);
    if (firm === undefined) return false;
    const booking = this.bookings.get(id);
    if (pickup !== undefined && booking !== undefined)
      this.bookings.set(id, {
        ...booking,
        state: pickup,
        at: pickup === 'booked' ? null : new Date().toISOString(),
      });
    const before = this.states.get(id);
    this.states.set(id, {
      id,
      firm,
      state,
      stateAt: new Date().toISOString(),
      lines: before?.lines ?? [],
      invoices: before?.invoices ?? [],
      changes: before?.changes ?? [],
      pickup: this.bookings.get(id) ?? before?.pickup ?? null,
      ...extra,
    });
    return true;
  }

  recent(n: number): ReceivedOrder[] {
    return this.got.slice(-n).reverse();
  }

  // ---------------------------------------------------------------- Ruling 405: order help

  private readonly issues = new Map<string, { firm: string; name: string }>();
  private readonly issueStates = new Map<string, OrderIssueStatusEntry>();
  /** The next issue pushes answer this instead of an ack (tests). */
  nextIssueAnswers: PushAnswer[] = [];
  /** The issue bodies received, newest last (no photo bytes kept: only their count). */
  readonly gotIssues: { id: string; orderId: string; type: string; photos: number }[] = [];

  pushIssue(id: string, body: Buffer): Promise<PushAnswer> {
    const forced = this.nextIssueAnswers.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const p = JSON.parse(body.toString('utf8')) as {
      orderId: string;
      firm: string;
      type: string;
      photos: unknown[];
    };
    let known = this.issues.get(id);
    if (known === undefined) {
      this.n += 1;
      known = { firm: p.firm, name: `PI-DEV-${String(this.n).padStart(5, '0')}` };
      this.issues.set(id, known);
      this.gotIssues.push({ id, orderId: p.orderId, type: p.type, photos: p.photos.length });
      if (this.gotIssues.length > 200) this.gotIssues.shift();
    }
    return Promise.resolve({ kind: 'ack', name: known.name });
  }

  issueStatus(body: Buffer): Promise<StatusAnswer> {
    const req = JSON.parse(body.toString('utf8')) as { ids: string[] };
    const issues: OrderIssueStatusEntry[] = [];
    const unknown: string[] = [];
    for (const id of req.ids) {
      const set = this.issueStates.get(id);
      const known = this.issues.get(id);
      if (set !== undefined) issues.push(set);
      else if (known !== undefined)
        issues.push({
          id,
          firm: known.firm,
          status: 'open',
          statusAt: new Date().toISOString(),
          replies: [],
        });
      else unknown.push(id);
    }
    return Promise.resolve({
      kind: 'ok',
      json: {
        v: 1,
        kind: 'order_issue_status',
        generatedAt: new Date().toISOString(),
        issues,
        unknown,
      },
    });
  }

  /** What Sales Connect says about a received issue (tests and `/dev/order-issues`). */
  setIssue(
    id: string,
    status: 'open' | 'closed',
    replies: { id: string; text: string; at?: string }[] = [],
  ): boolean {
    const known = this.issues.get(id);
    if (known === undefined) return false;
    this.issueStates.set(id, {
      id,
      firm: known.firm,
      status,
      statusAt: new Date().toISOString(),
      replies: replies.map((r) => ({
        id: r.id,
        text: r.text,
        at: r.at ?? new Date().toISOString(),
      })),
    });
    return true;
  }
}
