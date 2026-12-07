import {
  NOTICE_IN_APP_ON_SQL,
  NOTIFY_COUNT_CAP,
  NOTIFY_LIST_DAYS,
  type Role,
  istToday,
  kindsFor,
} from '@mygronext/shared';
import type pg from 'pg';

/**
 * Ruling 458: the unread count the bell shows, worked out at send time for the app icon badge.
 * It is the API's rule (`VISIBLE` in apps/api/src/notifications/notifications.controller.ts) and
 * must stay equal to it: the person's firm, the kinds of the role, the last 90 days, only while the
 * thing itself is still there, and not read by this person; capped as the bell is.
 */
const COVER = `
  SELECT l.offer_id
    FROM catalogue.offer o
    JOIN catalogue.offer_line l ON l.offer_id = o.id
    JOIN catalogue.brand b ON b.code = o.brand_code
    JOIN catalogue.item i ON i.brand_id = b.id
    JOIN catalogue.item_group g ON g.id = i.group_id
   WHERE o.valid_from <= $4::date AND o.valid_to >= $4::date
     AND (NOT l.selected_only OR EXISTS (
           SELECT 1 FROM catalogue.offer_line_store ls JOIN core.firm sf ON sf.card_code = ls.card_code
            WHERE ls.line_id = l.id AND sf.id = $1::uuid))
     AND (l.line_from IS NULL OR (l.line_from <= $4::date AND l.line_to >= $4::date))
     AND CASE l.applies_to
           WHEN 'brand' THEN true
           WHEN 'group' THEN g.code = l.group_code
           ELSE EXISTS (SELECT 1 FROM catalogue.offer_line_item li
                         WHERE li.line_id = l.id AND li.item_code = i.code)
         END`;

const OFFERS_STALE_MS = 24 * 60 * 60 * 1000;

/** The person's unread count for one firm at `now` (push channel: order notices count). */
export async function unreadCount(
  pool: pg.Pool,
  o: { firmId: string; personId: string; role: Role; deliveries: boolean; now: Date },
): Promise<number> {
  const r = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT 1
         FROM dealer.notification n
         LEFT JOIN dealer.notification_read r ON r.notification_id = n.id AND r.person_id = $2
         LEFT JOIN dealer.document d ON d.id = n.doc_id
         LEFT JOIN catalogue.offer o ON n.kind = 'offer' AND o.code = n.ref
         LEFT JOIN catalogue.item i ON n.kind = 'launch' AND i.code = n.ref
         LEFT JOIN catalogue.letter lt ON n.kind = 'letter' AND lt.code = n.ref AND lt.ready
        WHERE n.firm_id = $1 AND n.kind = ANY($3::text[])
          AND ${NOTICE_IN_APP_ON_SQL}
          AND n.created_at >= $5::timestamptz - make_interval(days => ${NOTIFY_LIST_DAYS})
          AND CASE n.kind
                WHEN 'receipt' THEN EXISTS (
                  SELECT 1 FROM dealer.ledger_line l
                   WHERE l.firm_id = n.firm_id AND l.code = 'RCT' AND l.number = n.doc_number
                     AND NOT l.cancelled)
                WHEN 'offer' THEN o.id IS NOT NULL
                  AND EXISTS (SELECT 1 FROM catalogue.offer_sync_state s
                               WHERE s.id AND s.synced_at > $6)
                  AND o.id IN (SELECT c.offer_id FROM (${COVER}) c)
                WHEN 'launch' THEN i.id IS NOT NULL
                WHEN 'order' THEN n.order_id IS NOT NULL
                WHEN 'issue' THEN n.issue_id IS NOT NULL
                WHEN 'letter' THEN lt.id IS NOT NULL
                WHEN 'broadcast' THEN true
         WHEN 'scheme' THEN EXISTS (
                  SELECT 1 FROM catalogue.scheme sc
                    JOIN dealer.scheme_progress sp ON sp.scheme_id = sc.id AND sp.firm_id = n.firm_id
                   WHERE sc.code = n.ref AND sc.valid_to >= $4::date)
                  AND EXISTS (SELECT 1 FROM catalogue.scheme_sync_state ss WHERE ss.id AND ss.synced_at > $6)
                ELSE d.id IS NOT NULL AND NOT d.cancelled
              END
          AND r.person_id IS NULL
        LIMIT ${NOTIFY_COUNT_CAP}) x`,
    [
      o.firmId,
      o.personId,
      kindsFor(o.role, { deliveries: o.deliveries, ordering: true }),
      istToday(o.now),
      o.now,
      new Date(o.now.getTime() - OFFERS_STALE_MS),
    ],
  );
  return r.rows[0]?.n ?? 0;
}
