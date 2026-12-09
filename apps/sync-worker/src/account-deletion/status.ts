/**
 * The status pull for "Delete my account" (Ruling 502; docs/account-deletion-contract.md section
 * 3). Every 5 minutes the worker asks Sales Connect about up to 50 acknowledged, undecided
 * requests, the least recently checked first, in one signed `account_deletion_status_request`.
 * The answer must be signed for that request, hold no stock-like key, and parse strictly as
 * `account_deletion_status`: an extra field refuses the whole answer. An entry whose `personRef`
 * differs from the request's (or for an id not asked about) is ignored and alerted.
 *
 * Per request, in one transaction: `in_review` is stored; `rejected` stores GroNext's reason
 * (cleaned plain text); `cancelled` closes it; `approved` ERASES the person (erase.ts) and marks
 * the request approved, atomically. A later change to a request already decided is ignored.
 * Alerts and logs carry ids and counts only: never a name, a reason or a number.
 */
import {
  ACCOUNT_DELETION_REASON_MAX,
  ACCOUNT_DELETION_STATUS_ASK,
  AccountDeletionStatusAnswer,
  type AccountDeletionStatusEntry,
  cleanIssueText,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { salvageEntries } from '../status-salvage.js';
import { orderAlert } from '../orders/push.js';
import type { AccountDeletionChannel } from './channel.js';
import { erasePerson } from './erase.js';

const LOCK_KEY = 'account_deletion_status';
const MAX_ALERT_IDS = 20;

export type AccountDeletionStatusRun =
  | {
      outcome: 'ok';
      asked: number;
      changed: number;
      approved: number;
      unknown: number;
    }
  | { outcome: 'idle' }
  | { outcome: 'busy' }
  | { outcome: 'failed'; reason: string };

export interface AccountDeletionStatusDeps {
  pool: pg.Pool;
  channel: AccountDeletionChannel;
  log: Logger;
  now?: () => Date;
}

interface Followed {
  id: string;
  person_id: string;
  person_ref: string;
}

export class AccountDeletionStatusJob {
  private readonly now: () => Date;

  constructor(private readonly deps: AccountDeletionStatusDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<AccountDeletionStatusRun> {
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

  private async locked(c: pg.PoolClient): Promise<AccountDeletionStatusRun> {
    const now = this.now();
    const followed = await c.query<Followed>(
      `SELECT id, person_id, person_ref FROM auth.deletion_request
        WHERE push_state = 'sent' AND status IN ('requested', 'in_review')
        ORDER BY status_checked_at NULLS FIRST, created_at, id
        LIMIT $1`,
      [ACCOUNT_DELETION_STATUS_ASK],
    );
    if (followed.rows.length === 0) return { outcome: 'idle' };
    const asked = new Map(followed.rows.map((r) => [r.id, r]));
    const body = Buffer.from(
      JSON.stringify({
        v: 1,
        kind: 'account_deletion_status_request',
        ids: [...asked.keys()],
      }),
    );
    const answer = await this.deps.channel.status(body).catch((err: unknown) => ({
      kind: 'retry' as const,
      reason: err instanceof Error ? err.name : 'error',
    }));
    if (answer.kind === 'retry') {
      this.deps.log.warn(
        { job: 'account_deletion_status', reason: answer.reason },
        'account deletion status pull failed',
      );
      return { outcome: 'failed', reason: answer.reason };
    }
    // Ruling 549 (worker review finding 11): a bad entry is left out, the rest applied.
    const parsed = salvageEntries(answer.json, 'requests', AccountDeletionStatusAnswer);
    if (!parsed.ok && parsed.why === 'stock_key') {
      await orderAlert(this.deps.pool, now, 'account_deletion_status_refused', {
        why: 'stock_key',
      });
      return { outcome: 'failed', reason: 'stock_key' };
    }
    if (parsed.ok && parsed.dropped.length > 0) {
      await orderAlert(this.deps.pool, now, 'account_deletion_status_refused', {
        why: parsed.dropped.some((d) => d.why === 'stock_key') ? 'stock_key' : 'bad_shape',
        count: parsed.dropped.length,
        requests: parsed.dropped.flatMap((d) => (d.id === null ? [] : [d.id])).slice(0, 20),
        problems: parsed.dropped.flatMap((d) => d.paths).slice(0, 5),
      });
      this.deps.log.warn(
        { job: 'account_deletion_status', dropped: parsed.dropped.length },
        'account deletion status answer: bad entries left out, the rest applied',
      );
    }
    if (!parsed.ok) {
      await orderAlert(this.deps.pool, now, 'account_deletion_status_refused', {
        problems: parsed.paths,
      });
      this.deps.log.warn(
        { job: 'account_deletion_status' },
        'account deletion status answer refused: bad shape',
      );
      return { outcome: 'failed', reason: 'bad_shape' };
    }
    let changed = 0;
    let approved = 0;
    const ignored: string[] = [];
    const notApplied: string[] = [];
    for (const e of parsed.data.requests) {
      const f = asked.get(e.id);
      if (f === undefined || f.person_ref !== e.personRef) {
        ignored.push(e.id);
        continue;
      }
      try {
        const r = await this.applyOne(c, f, e, now);
        if (r === 'moved') changed += 1;
        if (r === 'approved') {
          changed += 1;
          approved += 1;
        }
      } catch (err) {
        notApplied.push(e.id);
        this.deps.log.warn(
          {
            job: 'account_deletion_status',
            request: e.id,
            reason: err instanceof Error ? err.name : 'error',
          },
          'account deletion status not applied',
        );
      }
    }
    const unknown = parsed.data.unknown.filter((id) => asked.has(id));
    await c.query(
      'UPDATE auth.deletion_request SET status_checked_at = $2 WHERE id = ANY($1::uuid[])',
      [[...asked.keys()], now],
    );
    if (ignored.length > 0)
      await orderAlert(this.deps.pool, now, 'account_deletion_status_wrong_person', {
        requests: ignored.slice(0, MAX_ALERT_IDS),
      });
    if (notApplied.length > 0)
      await orderAlert(this.deps.pool, now, 'account_deletion_status_not_applied', {
        requests: notApplied.slice(0, MAX_ALERT_IDS),
      });
    if (unknown.length > 0)
      await orderAlert(this.deps.pool, now, 'account_deletion_status_unknown', {
        count: unknown.length,
        requests: unknown.slice(0, MAX_ALERT_IDS),
      });
    const run = { asked: asked.size, changed, approved, unknown: unknown.length };
    this.deps.log.info({ job: 'account_deletion_status', ...run }, 'account deletion status run');
    return { outcome: 'ok', ...run };
  }

  private async applyOne(
    c: pg.PoolClient,
    f: Followed,
    e: AccountDeletionStatusEntry,
    now: Date,
  ): Promise<'same' | 'moved' | 'approved'> {
    await c.query('BEGIN');
    try {
      const cur = await c.query<{ status: string; sc_name: string | null }>(
        'SELECT status, sc_name FROM auth.deletion_request WHERE id = $1 FOR UPDATE',
        [f.id],
      );
      const row = cur.rows[0];
      // Decided (or cancelled) already: Sales Connect's later words change nothing.
      if (row === undefined || (row.status !== 'requested' && row.status !== 'in_review')) {
        await c.query('ROLLBACK');
        return 'same';
      }
      if (e.status === row.status || e.status === 'requested') {
        await c.query('ROLLBACK');
        return 'same';
      }
      let result: 'moved' | 'approved' = 'moved';
      if (e.status === 'approved') {
        const erased = await erasePerson(c, f.person_id, f.person_ref, row.sc_name ?? '', now);
        // Never "approved" while the person is still there (review L4): unless the person is
        // already a tombstone, nothing erased is an error; the rollback and the alert apply.
        if (!erased.erased) {
          const t = await c.query<{ erased_at: Date | null }>(
            'SELECT erased_at FROM auth.person WHERE id = $1',
            [f.person_id],
          );
          if (t.rows[0]?.erased_at == null) throw new Error('erase_not_done');
        }
        // The request's own snapshots hold the name, the note and the mobile's end: cleared too.
        await c.query(
          `UPDATE auth.deletion_request
              SET status = 'approved', status_at = $2, name = 'Former user', mobile_last4 = '0000',
                  firms = '[]'::jsonb, last_owner_of = '{}', note = NULL,
                  cancel_requested_at = NULL
            WHERE id = $1`,
          [f.id, e.statusAt],
        );
        result = 'approved';
      } else if (e.status === 'rejected') {
        const reason = [...cleanIssueText(e.reason ?? '')]
          .slice(0, ACCOUNT_DELETION_REASON_MAX)
          .join('');
        if (reason === '') throw new Error('empty_reason');
        await c.query(
          `UPDATE auth.deletion_request
              SET status = 'rejected', status_at = $2, partner_reason = $3,
                  cancel_requested_at = NULL
            WHERE id = $1`,
          [f.id, e.statusAt, reason],
        );
      } else {
        await c.query(
          `UPDATE auth.deletion_request
              SET status = $3, status_at = $2,
                  cancel_requested_at = CASE WHEN $3 = 'cancelled' THEN NULL
                                             ELSE cancel_requested_at END
            WHERE id = $1`,
          [f.id, e.statusAt, e.status],
        );
      }
      await c.query('COMMIT');
      return result;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }
}
