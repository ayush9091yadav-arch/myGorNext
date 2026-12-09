import type pg from 'pg';
import { orderAlert } from '../orders/push.js';

/**
 * Ruling 549 (worker review finding 6): a "Delete my account" request still open
 * (`requested` or `in_review`) more than WAITING_DAYS after it was made raises
 * `account_deletion_waiting` (count and request ids; once a day, again at once for a new request).
 * It runs whether or not ACCOUNT_DELETION is on: with the channel off, requests wait unseen, and
 * the store screen promises "Usually done within 30 days".
 */
export const ACCOUNT_DELETION_WAITING_DAYS = 3;
const MAX_IDS = 20;

export async function accountDeletionWaiting(pool: pg.Pool, now = new Date()): Promise<number> {
  const r = await pool.query<{ id: string; n: number }>(
    `SELECT id, (count(*) OVER ())::int AS n FROM auth.deletion_request
      WHERE status IN ('requested', 'in_review')
        AND created_at < $1::timestamptz - make_interval(days => $2)
      ORDER BY created_at, id LIMIT $3`,
    [now, ACCOUNT_DELETION_WAITING_DAYS, MAX_IDS],
  );
  const n = r.rows[0]?.n ?? 0;
  if (n > 0)
    await orderAlert(pool, now, 'account_deletion_waiting', {
      count: n,
      requests: r.rows.map((x) => x.id),
    });
  return n;
}
