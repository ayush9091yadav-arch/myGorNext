/**
 * "Delete my account" outbox (Ruling 502; docs/account-deletion-contract.md section 2). Every
 * pending `auth.deletion_request` goes as one signed `account_deletion_request` (the person's
 * Partner User name, display name, last 4 digits of the mobile, active firms, the firms they are
 * the only Owner of, source and the optional note), oldest first, at most 20 a run, under a
 * session advisory lock (a second run returns `busy`). The rules of the order push (Rulings 141,
 * 148, 151, 274):
 *
 * - An ack (200 or 409, signed, same id) marks the request `sent` with Sales Connect's name.
 * - A 400, 413 or 422 signed for the request, or a body the portal cannot build, marks it
 *   `refused` (never sent again; the partner reads "Not received by GroNext" and may ask again).
 * - Anything else is tried again after 1, 5, 30, then every 60 minutes; from the 6th failed try
 *   `account_deletion_push_failing` is raised once a day; after about a week it is refused.
 *
 * A request whose firms are all demo firms (core.firm.demo, the store-review firm; Ruling 525) is
 * never sent: it stays pending and local, like the demo firm's orders.
 *
 * Cancel (section 2): a request cancelled before it was ever sent is withdrawn without telling
 * anyone. One already sent gets a signed `account_deletion_cancel`: an ack cancels it; "already
 * decided" (Sales Connect decided first) drops the cancel and asks the status pull at once.
 *
 * Logs and alerts carry request ids and counts only: never a name, a note or a number.
 */
import {
  AccountDeletionCancelPush,
  AccountDeletionPush,
  MAX_ACCOUNT_DELETION_PUSH_BYTES,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { backoffMinutes, FAILING_AFTER_TRIES, GIVE_UP_AFTER_TRIES } from '../issues/push.js';
import { orderAlert } from '../orders/push.js';
import type { AccountDeletionChannel, PushAnswer } from './channel.js';

const LOCK_KEY = 'account_deletion_push';
const BATCH = 20;
const MAX_ALERT_IDS = 20;

export type AccountDeletionPushRun =
  | { outcome: 'ok'; sent: number; refused: number; retry: number; cancelled: number }
  | { outcome: 'busy' };

export interface AccountDeletionPushDeps {
  pool: pg.Pool;
  channel: AccountDeletionChannel;
  log: Logger;
  now?: () => Date;
}

interface Pending {
  id: string;
  person_ref: string;
  name: string;
  mobile_last4: string;
  firms: { cardCode: string; role: string }[];
  last_owner_of: string[];
  source: 'app' | 'web';
  note: string | null;
  created_at: Date;
  push_tries: number;
}

export class AccountDeletionPushJob {
  private readonly now: () => Date;

  constructor(private readonly deps: AccountDeletionPushDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<AccountDeletionPushRun> {
    const c = await this.deps.pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) return { outcome: 'busy' };
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<AccountDeletionPushRun> {
    const now = this.now();
    const out = { sent: 0, refused: 0, retry: 0, cancelled: 0 };
    const failing: string[] = [];

    // Cancelled before it was ever sent: nothing to tell Sales Connect.
    const withdrawn = await c.query(
      `UPDATE auth.deletion_request SET status = 'cancelled', status_at = $1,
              push_state = 'withdrawn'
        WHERE push_state = 'pending' AND cancel_requested_at IS NOT NULL
          AND status IN ('requested', 'in_review')`,
      [now],
    );
    out.cancelled += withdrawn.rowCount ?? 0;

    const pending = await c.query<Pending>(
      `SELECT id, person_ref, name, mobile_last4, firms, last_owner_of, source, note, created_at,
              push_tries
         FROM auth.deletion_request
        WHERE push_state = 'pending' AND status = 'requested' AND cancel_requested_at IS NULL
          AND next_push_at <= $1
          AND NOT (jsonb_array_length(firms) > 0 AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(firms) e
                 WHERE NOT EXISTS (
                   SELECT 1 FROM core.firm f WHERE f.card_code = e ->> 'cardCode' AND f.demo)))
        ORDER BY created_at, id
        LIMIT $2`,
      [now, BATCH],
    );
    for (const r of pending.rows) {
      const parsed = AccountDeletionPush.safeParse({
        v: 1,
        kind: 'account_deletion_request',
        id: r.id,
        personRef: r.person_ref,
        name: r.name.slice(0, 140),
        mobileLast4: r.mobile_last4,
        firms: r.firms,
        lastOwnerOf: r.last_owner_of,
        source: r.source,
        reason: r.note,
        createdAt: r.created_at.toISOString(),
      });
      const body = parsed.success ? Buffer.from(JSON.stringify(parsed.data)) : null;
      const answer: PushAnswer =
        body === null || body.length > MAX_ACCOUNT_DELETION_PUSH_BYTES
          ? { kind: 'refused', status: 0 }
          : await this.deps.channel.push(r.id, body).catch((err: unknown): PushAnswer => ({
              kind: 'retry',
              reason: err instanceof Error ? err.name : 'error',
            }));
      const tries = r.push_tries + 1;
      if (answer.kind === 'ack') {
        await c.query(
          `UPDATE auth.deletion_request SET push_state = 'sent', pushed_at = $2, sc_name = $3,
                  push_tries = $4
            WHERE id = $1`,
          [r.id, now, answer.name.slice(0, 64), tries],
        );
        out.sent += 1;
      } else if (answer.kind === 'refused' || tries >= GIVE_UP_AFTER_TRIES) {
        await c.query(
          `UPDATE auth.deletion_request SET push_state = 'refused', push_tries = $2 WHERE id = $1`,
          [r.id, tries],
        );
        this.deps.log.warn(
          {
            job: 'account_deletion_push',
            request: r.id,
            tries,
            ...(answer.kind === 'refused' ? { status: answer.status } : { reason: 'gave_up' }),
          },
          'account deletion request refused by Sales Connect',
        );
        out.refused += 1;
      } else {
        await c.query(
          `UPDATE auth.deletion_request SET push_tries = $2, next_push_at = $3 WHERE id = $1`,
          [r.id, tries, new Date(now.getTime() + backoffMinutes(tries) * 60_000)],
        );
        this.deps.log.warn(
          { job: 'account_deletion_push', request: r.id, tries, reason: answer.reason },
          'account deletion push failed; will retry',
        );
        out.retry += 1;
        if (tries >= FAILING_AFTER_TRIES) failing.push(r.id);
      }
    }

    // Cancels of requests Sales Connect already has.
    const cancels = await c.query<{ id: string; cancel_requested_at: Date; cancel_tries: number }>(
      `SELECT id, cancel_requested_at, cancel_tries FROM auth.deletion_request
        WHERE push_state = 'sent' AND cancel_requested_at IS NOT NULL
          AND status IN ('requested', 'in_review') AND cancel_next_at <= $1
        ORDER BY cancel_requested_at, id
        LIMIT $2`,
      [now, BATCH],
    );
    for (const r of cancels.rows) {
      const body = Buffer.from(
        JSON.stringify(
          AccountDeletionCancelPush.parse({
            v: 1,
            kind: 'account_deletion_cancel',
            id: r.id,
            cancelledAt: r.cancel_requested_at.toISOString(),
          }),
        ),
      );
      const answer = await this.deps.channel
        .cancel(r.id, body)
        .catch(
          (err: unknown) =>
            ({ kind: 'retry', reason: err instanceof Error ? err.name : 'error' }) as const,
        );
      const tries = r.cancel_tries + 1;
      if (answer.kind === 'ack') {
        await c.query(
          `UPDATE auth.deletion_request SET status = 'cancelled', status_at = $2, cancel_tries = $3
            WHERE id = $1 AND status IN ('requested', 'in_review')`,
          [r.id, now, tries],
        );
        out.cancelled += 1;
      } else if (answer.kind === 'decided') {
        // Decided first: drop the cancel and let the status pull bring the decision at once.
        await c.query(
          `UPDATE auth.deletion_request SET cancel_requested_at = NULL, cancel_tries = 0,
                  status_checked_at = NULL
            WHERE id = $1`,
          [r.id],
        );
      } else if (answer.kind === 'refused' || tries >= GIVE_UP_AFTER_TRIES) {
        await c.query(
          `UPDATE auth.deletion_request SET cancel_requested_at = NULL, cancel_tries = 0,
                  status_checked_at = NULL
            WHERE id = $1`,
          [r.id],
        );
        await orderAlert(this.deps.pool, now, 'account_deletion_cancel_refused', { id: r.id });
        out.refused += 1;
      } else {
        await c.query(
          `UPDATE auth.deletion_request SET cancel_tries = $2, cancel_next_at = $3 WHERE id = $1`,
          [r.id, tries, new Date(now.getTime() + backoffMinutes(tries) * 60_000)],
        );
        out.retry += 1;
        if (tries >= FAILING_AFTER_TRIES) failing.push(r.id);
      }
    }

    if (failing.length > 0)
      await orderAlert(this.deps.pool, now, 'account_deletion_push_failing', {
        ids: failing.slice(0, MAX_ALERT_IDS),
      });
    if (pending.rows.length > 0 || cancels.rows.length > 0 || out.cancelled > 0)
      this.deps.log.info({ job: 'account_deletion_push', ...out }, 'account deletion push run');
    return { outcome: 'ok', ...out };
  }
}
