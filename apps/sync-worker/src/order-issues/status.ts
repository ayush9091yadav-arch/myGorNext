/**
 * The status pull for "Help with this order" (Ruling 405; docs/order-request-contract.md section
 * 9). Every 5 minutes the worker asks Sales Connect about up to 20 issues it acknowledged that are
 * open, or closed less than 7 days ago (a late reply still arrives), the least recently checked
 * first, in one signed `order_issue_status_request`. The answer must be signed for that request,
 * hold no stock-like key, and parse strictly as `order_issue_status`: so it can carry only the
 * status and the replies a person in Sales Connect marked for the partner (text and time; never
 * an author, an internal comment or a closing note).
 *
 * Per issue, in one transaction: the new status, every reply not stored yet (cleaned plain text),
 * and one in-app notice per new reply and one when it closes (`issue` kind; the words name the
 * order only). An entry for another firm or for an issue not asked about is ignored and alerted;
 * ids Sales Connect does not know are alerted. Alerts and logs carry ids and counts only.
 */
import { createHash } from 'node:crypto';
import {
  cleanIssueText,
  ORDER_ISSUE_FOLLOW_DAYS_AFTER_CLOSE,
  ORDER_ISSUE_REPLY_MAX,
  ORDER_ISSUE_STATUS_ASK,
  OrderIssueStatusAnswer,
  type OrderIssueStatus,
  type OrderIssueStatusEntry,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { OrderIssueChannel } from '../orders/channel.js';
import { salvageEntries } from '../status-salvage.js';
import { orderAlert } from '../orders/push.js';

const LOCK_KEY = 'order_issue_status';
const MAX_ALERT_IDS = 20;

export type OrderIssueStatusRun =
  | { outcome: 'ok'; asked: number; changed: number; replies: number; unknown: number }
  | { outcome: 'idle' }
  | { outcome: 'busy' }
  | { outcome: 'failed'; reason: string };

export interface OrderIssueStatusDeps {
  pool: pg.Pool;
  channel: OrderIssueChannel;
  log: Logger;
  now?: () => Date;
}

interface Followed {
  id: string;
  firm_id: string;
  order_id: string;
  card_code: string;
}

/** A short, stable key for one reply's notice (the event key allows 64 characters). */
const replyKey = (issueId: string, scId: string) =>
  `issue:${issueId}:r${createHash('sha256').update(scId).digest('hex').slice(0, 16)}`;

export class OrderIssueStatusJob {
  private readonly now: () => Date;

  constructor(private readonly deps: OrderIssueStatusDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<OrderIssueStatusRun> {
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

  private async locked(c: pg.PoolClient): Promise<OrderIssueStatusRun> {
    const now = this.now();
    const followed = await c.query<Followed>(
      `SELECT i.id, i.firm_id, i.order_id, f.card_code
         FROM dealer.order_issue i JOIN core.firm f ON f.id = i.firm_id
        WHERE i.push_state = 'sent' AND NOT f.demo
          AND (i.status = 'open'
               OR i.status_at > $1::timestamptz - make_interval(days => $2::int))
        ORDER BY i.status_checked_at NULLS FIRST, i.created_at, i.id
        LIMIT $3`,
      [now, ORDER_ISSUE_FOLLOW_DAYS_AFTER_CLOSE, ORDER_ISSUE_STATUS_ASK],
    );
    if (followed.rows.length === 0) return { outcome: 'idle' };
    const asked = new Map(followed.rows.map((r) => [r.id, r]));
    const body = Buffer.from(
      JSON.stringify({ v: 1, kind: 'order_issue_status_request', ids: [...asked.keys()] }),
    );
    const answer = await this.deps.channel.issueStatus(body).catch((err: unknown) => ({
      kind: 'retry' as const,
      reason: err instanceof Error ? err.name : 'error',
    }));
    if (answer.kind === 'retry') {
      this.deps.log.warn(
        { job: 'order_issue_status', reason: answer.reason },
        'order issue status pull failed',
      );
      return { outcome: 'failed', reason: answer.reason };
    }
    // Ruling 549 (worker review finding 11): a bad entry is left out, the rest applied.
    const parsed = salvageEntries(answer.json, 'issues', OrderIssueStatusAnswer);
    if (!parsed.ok && parsed.why === 'stock_key') {
      await orderAlert(this.deps.pool, now, 'order_issue_status_refused', { why: 'stock_key' });
      return { outcome: 'failed', reason: 'stock_key' };
    }
    if (!parsed.ok) {
      await orderAlert(this.deps.pool, now, 'order_issue_status_refused', {
        problems: parsed.paths,
      });
      this.deps.log.warn({ job: 'order_issue_status' }, 'issue status answer refused: bad shape');
      return { outcome: 'failed', reason: 'bad_shape' };
    }
    if (parsed.dropped.length > 0) {
      await orderAlert(this.deps.pool, now, 'order_issue_status_refused', {
        why: parsed.dropped.some((d) => d.why === 'stock_key') ? 'stock_key' : 'bad_shape',
        count: parsed.dropped.length,
        issues: parsed.dropped.flatMap((d) => (d.id === null ? [] : [d.id])).slice(0, 20),
        problems: parsed.dropped.flatMap((d) => d.paths).slice(0, 5),
      });
      this.deps.log.warn(
        { job: 'order_issue_status', dropped: parsed.dropped.length },
        'issue status answer: bad entries left out, the rest applied',
      );
    }
    let changed = 0;
    let replies = 0;
    const ignored: string[] = [];
    const notApplied: string[] = [];
    for (const e of parsed.data.issues) {
      const f = asked.get(e.id);
      if (f === undefined || f.card_code !== e.firm) {
        ignored.push(e.id);
        continue;
      }
      try {
        const r = await this.applyOne(c, f, e);
        if (r.moved) changed += 1;
        replies += r.replies;
      } catch (err) {
        notApplied.push(e.id);
        this.deps.log.warn(
          {
            job: 'order_issue_status',
            issue: e.id,
            reason: err instanceof Error ? err.name : 'error',
          },
          'order issue status not applied',
        );
      }
    }
    const unknown = parsed.data.unknown.filter((id) => asked.has(id));
    await c.query(
      'UPDATE dealer.order_issue SET status_checked_at = $2 WHERE id = ANY($1::uuid[])',
      [[...asked.keys()], now],
    );
    if (ignored.length > 0)
      await orderAlert(this.deps.pool, now, 'order_issue_status_wrong_firm', {
        issues: ignored.slice(0, MAX_ALERT_IDS),
      });
    if (notApplied.length > 0)
      await orderAlert(this.deps.pool, now, 'order_issue_status_not_applied', {
        issues: notApplied.slice(0, MAX_ALERT_IDS),
      });
    if (unknown.length > 0)
      await orderAlert(this.deps.pool, now, 'order_issue_status_unknown', {
        count: unknown.length,
        issues: unknown.slice(0, MAX_ALERT_IDS),
      });
    const run = { asked: asked.size, changed, replies, unknown: unknown.length };
    this.deps.log.info({ job: 'order_issue_status', ...run }, 'order issue status run');
    return { outcome: 'ok', ...run };
  }

  private async applyOne(
    c: pg.PoolClient,
    f: Followed,
    e: OrderIssueStatusEntry,
  ): Promise<{ moved: boolean; replies: number }> {
    await c.query('BEGIN');
    try {
      const cur = await c.query<{ status: OrderIssueStatus }>(
        'SELECT status FROM dealer.order_issue WHERE id = $1 FOR UPDATE',
        [f.id],
      );
      const moved = cur.rows[0] !== undefined && cur.rows[0].status !== e.status;
      if (moved)
        await c.query('UPDATE dealer.order_issue SET status = $2, status_at = $3 WHERE id = $1', [
          f.id,
          e.status,
          e.statusAt,
        ]);
      let added = 0;
      for (const r of e.replies) {
        const text = [...cleanIssueText(r.text)].slice(0, ORDER_ISSUE_REPLY_MAX).join('');
        if (text === '') continue;
        const ins = await c.query(
          `INSERT INTO dealer.order_issue_reply (issue_id, firm_id, sc_id, body, at)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [f.id, f.firm_id, r.id, text, r.at],
        );
        if ((ins.rowCount ?? 0) === 0) continue;
        added += 1;
        await notice(c, f, replyKey(f.id, r.id), 'reply');
      }
      if (moved && e.status === 'closed') await notice(c, f, `issue:${f.id}:closed`, 'closed');
      await c.query('COMMIT');
      return { moved, replies: added };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }
}

async function notice(
  c: pg.PoolClient,
  f: Followed,
  key: string,
  event: 'reply' | 'closed',
): Promise<void> {
  await c.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_id, issue_event)
     VALUES ($1, 'issue', $2, $3, $4, $5)
     ON CONFLICT (firm_id, event_key) DO NOTHING`,
    [f.firm_id, key, f.order_id, f.id, event],
  );
}
