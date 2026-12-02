/**
 * Retention of partner reports (Ruling 157): a report that Sales Connect marked resolved is
 * deleted `days` after it was resolved (`status_at`). Open and in-progress reports, and reports
 * Sales Connect never received (they are never resolved), are kept. Runs daily as portal_sync
 * (DELETE grant in migration 023). Returns the number deleted; logs carry the count only.
 */
import type pg from 'pg';

export const MIN_RETENTION_DAYS = 30;

export async function purgeResolvedIssues(
  pool: pg.Pool,
  days: number,
  now: Date = new Date(),
): Promise<number> {
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS)
    throw new Error(`retention must be at least ${MIN_RETENTION_DAYS} days`);
  const res = await pool.query(
    `DELETE FROM dealer.partner_issue
      WHERE status = 'resolved' AND status_at < $1::timestamptz - make_interval(days => $2::int)`,
    [now, days],
  );
  return res.rowCount ?? 0;
}
