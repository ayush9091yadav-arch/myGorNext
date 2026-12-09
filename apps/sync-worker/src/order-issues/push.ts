/**
 * "Help with this order" outbox (Ruling 405; docs/order-request-contract.md section 9). Every
 * pending `dealer.order_issue` whose order Sales Connect already has goes as one signed
 * `order_issue` body (the type, the note, the photos), oldest first, at most 10 a run (photos make
 * bodies large), under a session advisory lock (a second run returns `busy`). The same rules as
 * the order push (Rulings 141, 148, 151, 274):
 *
 * - An ack (200 or 409, signed, same id and event) marks the issue `sent` with the Partner Issue's
 *   name and, in the same transaction, deletes its photos: Sales Connect keeps them as the issue's
 *   private files, and the portal never shows them, so it keeps no copy.
 * - A 400, 413 or 422 signed for the request, or a body the portal cannot build, marks it
 *   `refused` (never sent again; the partner reads "Not received by GroNext" and is asked to call).
 *   An issue on an order Sales Connect refused is refused too.
 * - Anything else is tried again after 1, 5, 30, then every 60 minutes; from the 6th failed try
 *   `order_issue_push_failing` is raised once a day; after about a week the issue is refused.
 *
 * Logs and alerts carry issue ids and counts only: never the note, a photo or a name.
 */
import {
  MAX_ORDER_ISSUE_PUSH_BYTES,
  OrderIssuePush,
  type OrderIssueType,
  type OrderIssuePhotoType,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { backoffMinutes, FAILING_AFTER_TRIES, GIVE_UP_AFTER_TRIES } from '../issues/push.js';
import type { OrderIssueChannel, PushAnswer } from '../orders/channel.js';
import { orderAlert } from '../orders/push.js';

const LOCK_KEY = 'order_issue_push';
const BATCH = 10;
const MAX_ALERT_IDS = 20;

export type OrderIssuePushRun =
  { outcome: 'ok'; sent: number; refused: number; retry: number } | { outcome: 'busy' };

export interface OrderIssuePushDeps {
  pool: pg.Pool;
  channel: OrderIssueChannel;
  log: Logger;
  now?: () => Date;
}

interface Pending {
  id: string;
  order_id: string;
  role: 'owner' | 'purchaser';
  type: OrderIssueType;
  body: string | null;
  created_at: Date;
  push_tries: number;
  card_code: string;
  display_name: string;
  ext_ref: string | null;
}

export class OrderIssuePushJob {
  private readonly now: () => Date;

  constructor(private readonly deps: OrderIssuePushDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<OrderIssuePushRun> {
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

  private async locked(c: pg.PoolClient): Promise<OrderIssuePushRun> {
    const now = this.now();
    const out = { sent: 0, refused: 0, retry: 0 };
    const failing: string[] = [];
    // An issue on an order Sales Connect never received has nothing to attach to.
    const orphaned = await c.query(
      `UPDATE dealer.order_issue i SET push_state = 'refused'
         FROM dealer.order_request o
        WHERE o.id = i.order_id AND i.push_state = 'pending' AND o.push_state = 'refused'`,
    );
    out.refused += orphaned.rowCount ?? 0;
    const pending = await c.query<Pending>(
      `SELECT i.id, i.order_id, i.role, i.type, i.body, i.created_at, i.push_tries,
              f.card_code, pe.display_name, pe.ext_ref
         FROM dealer.order_issue i
         JOIN dealer.order_request o ON o.id = i.order_id AND o.push_state = 'sent'
         JOIN core.firm f ON f.id = i.firm_id
         JOIN auth.person pe ON pe.id = i.person_id
        WHERE i.push_state = 'pending' AND i.next_push_at <= $1 AND NOT f.demo
        ORDER BY i.created_at, i.id
        LIMIT $2`,
      [now, BATCH],
    );
    for (const r of pending.rows) {
      const photos = await c.query<{ content_type: OrderIssuePhotoType; bytes: Buffer }>(
        'SELECT content_type, bytes FROM dealer.order_issue_photo WHERE issue_id = $1 ORDER BY n',
        [r.id],
      );
      const parsed = OrderIssuePush.safeParse({
        v: 1,
        kind: 'order_issue',
        id: r.id,
        orderId: r.order_id,
        firm: r.card_code,
        placedBy: { ref: r.ext_ref, name: r.display_name.slice(0, 200), role: r.role },
        type: r.type,
        text: r.body,
        photos: photos.rows.map((p) => ({
          contentType: p.content_type,
          data: p.bytes.toString('base64'),
        })),
        createdAt: r.created_at.toISOString(),
      });
      const body = parsed.success ? Buffer.from(JSON.stringify(parsed.data)) : null;
      const answer: PushAnswer =
        body === null || body.length > MAX_ORDER_ISSUE_PUSH_BYTES
          ? { kind: 'refused', status: 0 }
          : await this.deps.channel.pushIssue(r.id, body).catch((err: unknown): PushAnswer => ({
              kind: 'retry',
              reason: err instanceof Error ? err.name : 'error',
            }));
      const tries = r.push_tries + 1;
      if (answer.kind === 'ack') {
        await c.query('BEGIN');
        try {
          await c.query(
            `UPDATE dealer.order_issue SET push_state = 'sent', pushed_at = $2, sc_name = $3,
                    push_tries = $4 WHERE id = $1`,
            [r.id, now, answer.name.slice(0, 64), tries],
          );
          await c.query('DELETE FROM dealer.order_issue_photo WHERE issue_id = $1', [r.id]);
          await c.query('COMMIT');
        } catch (err) {
          await c.query('ROLLBACK').catch(() => undefined);
          throw err;
        }
        out.sent += 1;
      } else if (answer.kind === 'refused' || tries >= GIVE_UP_AFTER_TRIES) {
        await c.query(
          `UPDATE dealer.order_issue SET push_state = 'refused', push_tries = $2 WHERE id = $1`,
          [r.id, tries],
        );
        this.deps.log.warn(
          {
            job: 'order_issue_push',
            issue: r.id,
            tries,
            ...(answer.kind === 'refused' ? { status: answer.status } : { reason: 'gave_up' }),
          },
          'order issue refused by Sales Connect',
        );
        out.refused += 1;
      } else {
        await c.query(
          `UPDATE dealer.order_issue SET push_tries = $2, next_push_at = $3 WHERE id = $1`,
          [r.id, tries, new Date(now.getTime() + backoffMinutes(tries) * 60_000)],
        );
        this.deps.log.warn(
          { job: 'order_issue_push', issue: r.id, tries, reason: answer.reason },
          'order issue push failed; will retry',
        );
        out.retry += 1;
        if (tries >= FAILING_AFTER_TRIES) failing.push(r.id);
      }
    }
    if (failing.length > 0)
      await orderAlert(this.deps.pool, now, 'order_issue_push_failing', {
        ids: failing.slice(0, MAX_ALERT_IDS),
      });
    // Ruling 549 (worker review finding 10): every refused (or given-up, or orphaned) request for
    // help that is still open, on every run: `order_issue_push_refused` names them, so the back
    // office can call the store (orderAlert: again as soon as a new one is refused, else daily).
    const lost = await c.query<{ id: string; n: number }>(
      `SELECT id, (count(*) OVER ())::int AS n FROM dealer.order_issue
        WHERE push_state = 'refused' AND status = 'open'
        ORDER BY created_at, id LIMIT $1`,
      [MAX_ALERT_IDS],
    );
    if (lost.rows.length > 0)
      await orderAlert(this.deps.pool, now, 'order_issue_push_refused', {
        count: lost.rows[0]!.n,
        issues: lost.rows.map((r) => r.id),
      });
    if (pending.rows.length > 0 || out.refused > 0)
      this.deps.log.info({ job: 'order_issue_push', ...out }, 'order issue push run');
    return { outcome: 'ok', ...out };
  }
}
