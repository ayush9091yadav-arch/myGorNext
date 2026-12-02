/**
 * "Delete my account" channel to Sales Connect (Ruling 502; docs/account-deletion-contract.md
 * sections 1-3): the order channel's transport, signing, answer and refusal rules (Rulings 141,
 * 148, 151, 274), with its own key list (ACCOUNT_DELETION_KEYS) and its own two URLs:
 *
 * - ACCOUNT_DELETION_PUSH_URL takes an `account_deletion_request` or an `account_deletion_cancel`
 *   and answers a signed `account_deletion_ack` naming the same id (200 new, 409 already had it).
 *   A cancel that came too late answers a signed 409 `account_deletion_error` `already_decided`.
 * - ACCOUNT_DELETION_STATUS_URL takes an `account_deletion_status_request` and answers a signed
 *   `account_deletion_status`.
 *
 * FakeAccountDeletionChannel (development and test only) is an in-memory Sales Connect: it
 * acknowledges every push, keeps what it got and answers the status pull from the state a test
 * (or `/dev/account-deletions`) sets.
 */
import {
  AccountDeletionAck,
  AccountDeletionDecidedAnswer,
  AccountDeletionPush,
  type AccountDeletionStatus,
  type AccountDeletionStatusEntry,
  MAX_ACCOUNT_DELETION_STATUS_BYTES,
} from '@mygronext/shared';
import { type PushAnswer, SignedChannel, type StatusAnswer } from '../orders/channel.js';

export type { PushAnswer, StatusAnswer };

/** A cancel is acknowledged, refused, tried again, or too late (Sales Connect decided first). */
export type CancelAnswer = PushAnswer | { kind: 'decided' };

export interface AccountDeletionChannel {
  /** Sends one request body (exact bytes) for `id`. Never throws for an HTTP answer. */
  push(id: string, body: Buffer): Promise<PushAnswer>;
  cancel(id: string, body: Buffer): Promise<CancelAnswer>;
  /** Asks for the status of the requests in the body; the answer is raw (checked by the job). */
  status(body: Buffer): Promise<StatusAnswer>;
}

export interface HttpAccountDeletionOptions {
  pushUrl: string;
  statusUrl: string;
  /** ACCOUNT_DELETION_KEYS: key id -> key; the first signs. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

const MAX_ACK_BYTES = 16 * 1024;

export class HttpAccountDeletionChannel extends SignedChannel implements AccountDeletionChannel {
  constructor(private readonly adUrls: HttpAccountDeletionOptions) {
    super(adUrls);
  }

  private async answerAt(
    body: Buffer,
  ): Promise<{ kind: 'json'; json: unknown } | { kind: 'fail'; answer: PushAnswer }> {
    const r = await this.call(this.adUrls.pushUrl, body, MAX_ACK_BYTES, true);
    if (r.kind === 'fail') return r;
    try {
      return { kind: 'json', json: JSON.parse(r.bytes.toString('utf8')) };
    } catch {
      return { kind: 'fail', answer: { kind: 'retry', reason: 'answer_not_json' } };
    }
  }

  async push(id: string, body: Buffer): Promise<PushAnswer> {
    const r = await this.answerAt(body);
    if (r.kind === 'fail') return r.answer;
    const ack = AccountDeletionAck.safeParse(r.json);
    if (!ack.success || ack.data.id !== id) return { kind: 'retry', reason: 'answer_bad_ack' };
    return { kind: 'ack', name: ack.data.name };
  }

  async cancel(id: string, body: Buffer): Promise<CancelAnswer> {
    const r = await this.answerAt(body);
    if (r.kind === 'fail') return r.answer;
    const decided = AccountDeletionDecidedAnswer.safeParse(r.json);
    if (decided.success && decided.data.id === id) return { kind: 'decided' };
    const ack = AccountDeletionAck.safeParse(r.json);
    if (!ack.success || ack.data.id !== id) return { kind: 'retry', reason: 'answer_bad_ack' };
    return { kind: 'ack', name: ack.data.name };
  }

  async status(body: Buffer): Promise<StatusAnswer> {
    return this.statusAt(this.adUrls.statusUrl, body, MAX_ACCOUNT_DELETION_STATUS_BYTES);
  }
}

export interface ReceivedDeletion {
  id: string;
  personRef: string;
  name: string;
  mobileLast4: string;
  firms: number;
  source: string;
  status: AccountDeletionStatus;
  at: string;
  scName: string;
  reason: string | null;
  statusAt: string;
}
type Known = ReceivedDeletion;

/** Development/test: an in-memory Sales Connect for "Delete my account". */
export class FakeAccountDeletionChannel implements AccountDeletionChannel {
  private readonly known = new Map<string, Known>();
  private n = 0;
  /** The next pushes (requests and cancels alike) answer this instead of the usual (tests). */
  nextAnswers: CancelAnswer[] = [];
  /** The next status pulls answer this raw JSON instead (tests). */
  nextStatus: StatusAnswer[] = [];
  /** Cancel bodies received (ids), newest last. */
  readonly cancels: string[] = [];

  constructor(nodeEnv: string | undefined) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FakeAccountDeletionChannel is allowed only in development or test');
  }

  push(id: string, body: Buffer): Promise<PushAnswer> {
    const forced = this.nextAnswers.shift();
    if (forced !== undefined && forced.kind !== 'decided') return Promise.resolve(forced);
    const p = AccountDeletionPush.parse(JSON.parse(body.toString('utf8')));
    let k = this.known.get(id);
    if (k === undefined) {
      this.n += 1;
      const now = new Date().toISOString();
      k = {
        id,
        personRef: p.personRef,
        name: p.name,
        mobileLast4: p.mobileLast4,
        firms: p.firms.length,
        source: p.source,
        status: 'requested',
        at: now,
        scName: `PADR-DEV-${String(this.n).padStart(5, '0')}`,
        reason: null,
        statusAt: now,
      };
      this.known.set(id, k);
    }
    return Promise.resolve({ kind: 'ack', name: k.scName });
  }

  cancel(id: string): Promise<CancelAnswer> {
    const forced = this.nextAnswers.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    this.cancels.push(id);
    const k = this.known.get(id);
    if (k === undefined) return Promise.resolve({ kind: 'refused', status: 422 });
    if (k.status === 'cancelled') return Promise.resolve({ kind: 'ack', name: k.scName });
    if (k.status !== 'requested' && k.status !== 'in_review')
      return Promise.resolve({ kind: 'decided' });
    k.status = 'cancelled';
    k.statusAt = new Date().toISOString();
    return Promise.resolve({ kind: 'ack', name: k.scName });
  }

  status(body: Buffer): Promise<StatusAnswer> {
    const forced = this.nextStatus.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const req = JSON.parse(body.toString('utf8')) as { ids: string[] };
    const requests: AccountDeletionStatusEntry[] = [];
    const unknown: string[] = [];
    for (const id of req.ids) {
      const k = this.known.get(id);
      if (k === undefined) unknown.push(id);
      else
        requests.push({
          id,
          personRef: k.personRef,
          status: k.status,
          statusAt: k.statusAt,
          reason: k.status === 'rejected' ? (k.reason ?? 'Not approved') : null,
        });
    }
    return Promise.resolve({
      kind: 'ok',
      json: {
        v: 1,
        kind: 'account_deletion_status',
        generatedAt: new Date().toISOString(),
        requests,
        unknown,
      },
    });
  }

  /**
   * What the Sales Manager and the Credit Head do in Sales Connect (tests and
   * `/dev/account-deletions/:id/decide`): review, approve, or reject with a reason.
   */
  decide(id: string, status: 'in_review' | 'approved' | 'rejected', reason?: string): boolean {
    const k = this.known.get(id);
    if (k === undefined) return false;
    k.status = status;
    k.reason = status === 'rejected' ? (reason ?? 'Not approved') : null;
    k.statusAt = new Date().toISOString();
    return true;
  }

  recent(n: number): ReceivedDeletion[] {
    return [...this.known.values()]
      .slice(-n)
      .reverse()
      .map((k) => ({ ...k }));
  }
}
