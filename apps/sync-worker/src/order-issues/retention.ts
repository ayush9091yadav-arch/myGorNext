/**
 * Photos of order issues Sales Connect never received. A photo is kept only until the issue is
 * sent (the push deletes it with the ack). When the issue is refused (Sales Connect said no, or
 * the order it hangs off was refused, or it was given up after about a week of tries) nobody
 * will ever read the photos, so they are deleted ORDER_ISSUE_REFUSED_PHOTO_DAYS (30) after the
 * issue was made; the privacy notice promises that. The issue text stays (order retention
 * removes it with the order). Runs daily as portal_sync (SELECT, DELETE grant in migration 060).
 * Returns the number of photos deleted; logs carry the count only.
 */
import type pg from 'pg';

export const ORDER_ISSUE_REFUSED_PHOTO_DAYS = 30;

export async function purgeRefusedOrderIssuePhotos(
  pool: pg.Pool,
  now: Date = new Date(),
): Promise<number> {
  const res = await pool.query(
    `DELETE FROM dealer.order_issue_photo p USING dealer.order_issue i
      WHERE p.issue_id = i.id AND i.push_state = 'refused'
        AND i.created_at < $1::timestamptz - make_interval(days => $2::int)`,
    [now, ORDER_ISSUE_REFUSED_PHOTO_DAYS],
  );
  return res.rowCount ?? 0;
}
