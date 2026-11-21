/**
 * The issue outbox (plan 9, rulings 141 and 148): every pending `dealer.partner_issue` row is sent
 * to Sales Connect as one signed `kind: "issue"` body (type, text, firm card code, user), oldest
 * first, at most 20 a run, under a session advisory lock (a second run returns `busy`).
 *
 * - An ack (200 or 409, signed, same id) marks the row `sent` with Sales Connect's reference.
 * - Any other 4xx marks it `refused` (never retried) and raises `issue_push_refused` once a day.
 * - A 5xx, a network error or an answer that is not a good signed ack is tried again after 1, 5,
 *   30, then every 60 minutes; from the 6th failed try `issue_push_failing` is raised once a day.
 *
 * Alerts and logs carry issue ids, counts and reasons only: never the partner's text or name.
 */
import { IssuePush, type IssuePush as IssuePushBody, type Role } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { IssueReceiver } from './receiver.js';

const LOCK_KEY = 'issue_push';
const BATCH = 20;
const BACKOFF_MIN = [1, 5, 30, 60];
export const FAILING_AFTER_TRIES = 6;
const ALERT_REPEAT_HOURS = 24;

export const backoffMinutes = (tries: number): number =>
  BACKOFF_MIN[Math.min(tries, BACKOFF_MIN.length) - 1] ?? BACKOFF_MIN[0]!;

export type PushRun =
  { outcome: 'ok'; sent: number; refused: number; retry: number } | { outcome: 'busy' };

export interface IssuePushDeps {
  pool: pg.Pool;
  receiver: IssueReceiver;
  log: Logger;
  now?: () => Date;
}

interface Pending {
  id: string;
  type: IssuePushBody['type'];
  body: string;
  role: Role;
  created_at: Date;
  push_tries: number;
  card_code: string;
  display_name: string;
  ext_ref: string | null;
}

export class IssuePushJob {
  private readonly now: () => Date;

  constructor(private readonly deps: IssuePushDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<PushRun> {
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

  private async locked(c: pg.PoolClient): Promise<PushRun> {
    const now = this.now();
    const due = await c.query<Pending>(
      `SELECT p.id, p.type, p.body, p.role, p.created_at, p.push_tries, f.card_code,
              pe.display_name, pe.ext_ref
         FROM dealer.partner_issue p
         JOIN core.firm f ON f.id = p.firm_id
         JOIN auth.person pe ON pe.id = p.person_id
        WHERE p.push_state = 'pending' AND p.next_push_at <= $1
        ORDER BY p.created_at, p.id
        LIMIT $2`,
      [now, BATCH],
    );
    const out = { sent: 0, refused: 0, retry: 0 };
    const failing: string[] = [];
    const refusedIds: string[] = [];
    for (const r of due.rows) {
      const parsed = IssuePush.safeParse({
        v: 1,
        kind: 'issue',
        id: r.id,
        firm: r.card_code,
        user: { ref: r.ext_ref, name: r.display_name.slice(0, 200), role: r.role },
        type: r.type,
        text: r.body,
        createdAt: r.created_at.toISOString(),
      });
      const answer = parsed.success
        ? await this.deps.receiver.send(r.id, Buffer.from(JSON.stringify(parsed.data)))
        : ({ kind: 'refused', status: 0 } as const);
      const tries = r.push_tries + 1;
      if (answer.kind === 'ack') {
        out.sent += 1;
        await c.query(
          `UPDATE dealer.partner_issue SET push_state = 'sent', pushed_at = $2, sc_name = $3,
                  push_tries = $4 WHERE id = $1`,
          [r.id, now, answer.name.slice(0, 64), tries],
        );
      } else if (answer.kind === 'refused') {
        out.refused += 1;
        refusedIds.push(r.id);
        await c.query(
          `UPDATE dealer.partner_issue SET push_state = 'refused', push_tries = $2 WHERE id = $1`,
          [r.id, tries],
        );
        this.deps.log.warn(
          { job: 'issue_push', issue: r.id, status: answer.status },
          'issue refused by Sales Connect',
        );
      } else {
        out.retry += 1;
        if (tries >= FAILING_AFTER_TRIES) failing.push(r.id);
        await c.query(
          `UPDATE dealer.partner_issue SET push_tries = $2, next_push_at = $3 WHERE id = $1`,
          [r.id, tries, new Date(now.getTime() + backoffMinutes(tries) * 60_000)],
        );
        this.deps.log.warn(
          { job: 'issue_push', issue: r.id, tries, reason: answer.reason },
          'issue push failed; will retry',
        );
      }
    }
    if (refusedIds.length > 0) await this.alert(now, 'issue_push_refused', { issues: refusedIds });
    if (failing.length > 0) await this.alert(now, 'issue_push_failing', { issues: failing });
    if (due.rows.length > 0) this.deps.log.info({ job: 'issue_push', ...out }, 'issue push run');
    return { outcome: 'ok', ...out };
  }

  /** One alert of this code per 24 hours (severity 2). */
  private async alert(now: Date, code: string, detail: Record<string, unknown>): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2::text, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
      [now, code, JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
  }
}
