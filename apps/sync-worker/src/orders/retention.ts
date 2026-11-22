/**
 * Retention of order requests (plan 13, Ruling 267): an order request and everything that hangs
 * off it (lines, steps, invoice numbers, change requests and its notices, by cascade) is deleted
 * 3 years after it was sent. Sales Connect and SAP keep the business record; the portal keeps the
 * partner's view of it only as long as it is useful. Runs daily as portal_sync (DELETE grant in
 * migration 028). Returns the number of orders deleted; logs carry the count only.
 */
import type pg from 'pg';

export const ORDER_RETENTION_YEARS = 3;

export async function purgeOldOrders(pool: pg.Pool, now: Date = new Date()): Promise<number> {
  // Notices first: their FK cascades, but deleting them here keeps the notice count honest.
  await pool.query(
    `DELETE FROM dealer.notification n USING dealer.order_request o
      WHERE n.order_id = o.id
        AND o.created_at < $1::timestamptz - make_interval(years => $2::int)`,
    [now, ORDER_RETENTION_YEARS],
  );
  const res = await pool.query(
    `DELETE FROM dealer.order_request
      WHERE created_at < $1::timestamptz - make_interval(years => $2::int)`,
    [now, ORDER_RETENTION_YEARS],
  );
  return res.rowCount ?? 0;
}
