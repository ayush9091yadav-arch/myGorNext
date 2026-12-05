import { DATA_START, LAUNCH_DAILY_CAP, NOTIFY_RECENT_DAYS, istToday } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';

/**
 * Notifications from the existing syncs (plan 10, Rulings 184-187). No SAP query: every event is
 * read from rows the account, delivery, catalogue and offers syncs already wrote.
 *
 * Per firm, one transaction: every current event key is recorded in core.notify_seen; a key seen
 * for the first time becomes a dealer.notification, unless this is the firm's first run (the
 * baseline: everything that exists is recorded silently) or its date is older than 7 IST days
 * (an old row that turns up late). Keys are unique per firm, so a resync or a full refresh never
 * repeats one (R6).
 *
 * Offers and launches are the same for every firm: seen once in core.notify_global_seen, each
 * feed with its own silent baseline taken on the first run that sees it fresh (Ruling 201: a feed
 * that was stale or empty when the worker first ran never floods the day it arrives), then fanned
 * out to the firms that were already baselined and buy the
 * category (all categories when the firm's team row gives none), at most 10 launches a firm a day.
 */

export interface DeriveDeps {
  /** portal_sync */
  pool: pg.Pool;
  log: Logger;
  /** Delivery events only while the worker's delivery source is on (Ruling 92). */
  deliveries: boolean;
  now?: () => Date;
}

export interface DeriveResult {
  firms: number;
  baselined: number;
  created: number;
}

const INTERNAL_GROUPS = ['109', '110'];
const STALE_MS = 24 * 60 * 60 * 1000;
const DOC_NUMBER = '^[A-Za-z0-9/-]{1,20}$';
/**
 * Ruling 203: only a row dealer.notification can hold becomes an event (a code of 1-64
 * characters with no space, a brand and a name that are not blank). One odd catalogue row is
 * skipped; without this its failed insert would stop every offer and launch notice for everyone.
 */
const STORABLE = (code: string, brand: string, name: string): string =>
  `${code} ~ '^\\S{1,64}$' AND btrim(${brand}) <> '' AND btrim(${name}) <> ''`;
const lockSql = `SELECT pg_advisory_xact_lock(hashtext('notify_derive:' || $1))`;

const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The firm's current events: (event_key, kind, doc_id, doc_code, doc_number, doc_date). $1 firm,
 * $2 IST today; a row dated after today is not an event yet (a post-dated receipt counts from its
 * date). Cancelled documents and lines never notify.
 */
function firmEventsSql(deliveries: boolean): string {
  const parts = [
    `SELECT d.code || ':' || d.doc_entry AS event_key,
            CASE WHEN d.code = 'IN' THEN 'invoice' ELSE 'credit_note' END AS kind,
            d.id AS doc_id, d.code AS doc_code, d.number AS doc_number, d.doc_date
       FROM dealer.document d
      WHERE d.firm_id = $1 AND NOT d.cancelled AND d.doc_date >= '${DATA_START}'
        AND d.doc_date <= $2::date AND d.number ~ '${DOC_NUMBER}'`,
    `SELECT DISTINCT ON (l.number) 'RCT:' || l.number, 'receipt', NULL::uuid, 'RCT', l.number,
            l.posted_on
       FROM dealer.ledger_line l
      WHERE l.firm_id = $1 AND l.code = 'RCT' AND NOT l.cancelled
        AND l.posted_on >= '${DATA_START}' AND l.posted_on <= $2::date
        AND l.number ~ '${DOC_NUMBER}'`,
  ];
  if (deliveries)
    parts.push(
      `SELECT 'dispatched:' || d.doc_entry, 'dispatched', d.id, 'IN', d.number, d.lr_date
         FROM dealer.document d
        WHERE d.firm_id = $1 AND d.code = 'IN' AND NOT d.cancelled AND d.lr_date IS NOT NULL
          AND d.lr_date >= '${DATA_START}' AND d.lr_date <= $2::date
          AND d.number ~ '${DOC_NUMBER}'`,
      `SELECT 'delivered:' || d.doc_entry, 'delivered', d.id, 'IN', d.number, s.state_on
         FROM dealer.delivery_state s JOIN dealer.document d ON d.id = s.document_id
        WHERE s.firm_id = $1 AND s.state = 'delivered' AND NOT d.cancelled
          AND s.state_on >= '${DATA_START}' AND s.state_on <= $2::date
          AND d.number ~ '${DOC_NUMBER}'`,
    );
  return parts.join('\n UNION ALL \n');
}

export class NotificationDeriver {
  private readonly now: () => Date;

  constructor(private readonly deps: DeriveDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<DeriveResult> {
    const now = this.now();
    const { rows } = await this.deps.pool.query<{ id: string }>(
      `SELECT f.id FROM core.firm f
        WHERE f.active AND NOT (f.group_key = ANY($1::text[]))
          AND EXISTS (SELECT 1 FROM dealer.account a WHERE a.firm_id = f.id)
        ORDER BY f.card_code`,
      [INTERNAL_GROUPS],
    );
    const out: DeriveResult = { firms: rows.length, baselined: 0, created: 0 };
    for (const { id } of rows) {
      try {
        const r = await this.firm(id, now);
        if (r === 'baseline') out.baselined++;
        else out.created += r;
      } catch (err) {
        this.deps.log.warn(
          {
            job: 'notify_derive',
            firm_id: id,
            reason: err instanceof Error ? err.constructor.name : 'unknown',
          },
          'notification derive failed for a firm, retried next run',
        );
      }
    }
    out.created += await this.global(now);
    return out;
  }

  /** One firm: 'baseline' on its first run, else the number of new notifications. */
  async firm(firmId: string, now: Date): Promise<number | 'baseline'> {
    const today = istToday(now);
    const since = addDays(today, -NOTIFY_RECENT_DAYS);
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(lockSql, [firmId]);
      const state = await c.query<{ deliveries_from: string | null }>(
        `SELECT to_char(deliveries_from, 'YYYY-MM-DD') AS deliveries_from
           FROM core.notify_firm_state WHERE firm_id = $1`,
        [firmId],
      );
      const baseline = state.rowCount === 0;
      // Ruling 202: delivery notices start on the day the source is first seen on for the firm
      // (again after it was off): an earlier dispatch or delivery is recorded, never announced.
      const had = state.rows[0]?.deliveries_from ?? null;
      const deliveriesFrom = this.deps.deliveries ? (had ?? today) : null;
      const r = await c.query(
        `WITH ev AS (${firmEventsSql(this.deps.deliveries)}),
              fresh AS (
                INSERT INTO core.notify_seen (firm_id, event_key, seen_at)
                SELECT $1, event_key, $5 FROM ev
                ON CONFLICT (firm_id, event_key) DO NOTHING
                RETURNING event_key)
         INSERT INTO dealer.notification (firm_id, kind, event_key, doc_id, doc_code, doc_number,
                                          doc_date, created_at)
         SELECT $1, ev.kind, ev.event_key, ev.doc_id, ev.doc_code, ev.doc_number, ev.doc_date, $5
           FROM ev JOIN fresh USING (event_key)
          WHERE NOT $3::boolean AND ev.doc_date >= $4::date
            AND (ev.kind NOT IN ('dispatched', 'delivered') OR ev.doc_date >= $6::date)
         ON CONFLICT (firm_id, event_key) DO NOTHING`,
        [firmId, today, baseline, since, now, deliveriesFrom ?? today],
      );
      if (baseline)
        await c.query(
          `INSERT INTO core.notify_firm_state (firm_id, baseline_at, deliveries_from)
           VALUES ($1, $2, $3)`,
          [firmId, now, deliveriesFrom],
        );
      else if (had !== deliveriesFrom)
        await c.query('UPDATE core.notify_firm_state SET deliveries_from = $2 WHERE firm_id = $1', [
          firmId,
          deliveriesFrom,
        ]);
      await c.query('COMMIT');
      return baseline ? 'baseline' : (r.rowCount ?? 0);
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  /**
   * Offers and launches. Offers: live today, covering a listed product (decision 121, as the
   * API's coverSql), only while the offers feed is fresh (Ruling 123). Launches: a listed item
   * of IT, CE or SDA created within the last 7 days, only while the catalogue is fresh.
   */
  async global(now: Date): Promise<number> {
    const today = istToday(now);
    const since = addDays(today, -NOTIFY_RECENT_DAYS);
    const fresh = new Date(now.getTime() - STALE_MS);
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(lockSql, ['global']);
      // Ruling 201: which feed is fresh now, and which already has its baseline. Read once, so
      // the events below and the baseline written after them agree.
      const feeds = (
        await c.query<{ offers: boolean; launches: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM catalogue.offer_sync_state s
                           WHERE s.id AND s.synced_at > $1) AS offers,
                  EXISTS (SELECT 1 FROM catalogue.sync_state s
                           WHERE s.id AND s.synced_at > $1) AS launches`,
          [fresh],
        )
      ).rows[0]!;
      const done = (
        await c.query<{ offers: boolean; launches: boolean }>(
          `SELECT offers_baseline_at IS NOT NULL AS offers,
                  launches_baseline_at IS NOT NULL AS launches
             FROM core.notify_global_state WHERE id`,
        )
      ).rows[0] ?? { offers: false, launches: false };
      const offersBaseline = feeds.offers && !done.offers;
      const launchesBaseline = feeds.launches && !done.launches;
      const r = await c.query(
        `WITH ev AS (
           SELECT 'offer:' || o.code AS event_key, 'offer' AS kind, o.code AS ref,
                  left(btrim(b.name), 40) AS brand, left(btrim(o.title), 200) AS name, o.category, o.valid_to AS doc_date,
                  NULL::date AS created_on
             FROM catalogue.offer o JOIN catalogue.brand b ON b.code = o.brand_code
            WHERE o.valid_from <= $1::date AND o.valid_to >= $1::date
              AND $3::boolean
              AND ${STORABLE('o.code', 'b.name', 'o.title')}
              AND EXISTS (
                SELECT 1 FROM catalogue.offer_line l
                  JOIN catalogue.item i ON i.brand_id = b.id
                  JOIN catalogue.item_group g ON g.id = i.group_id
                 WHERE l.offer_id = o.id
                   AND (l.line_from IS NULL OR (l.line_from <= $1::date AND l.line_to >= $1::date))
                   AND CASE l.applies_to
                         WHEN 'brand' THEN true
                         WHEN 'group' THEN g.code = l.group_code
                         ELSE EXISTS (SELECT 1 FROM catalogue.offer_line_item li
                                       WHERE li.line_id = l.id AND li.item_code = i.code)
                       END)
           UNION ALL
           SELECT 'launch:' || i.code, 'launch', i.code, left(btrim(b.name), 40),
                  left(btrim(i.name), 200),
                  COALESCE(i.category, g.category), $1::date, i.created_on
             FROM catalogue.item i
             JOIN catalogue.brand b ON b.id = i.brand_id
             JOIN catalogue.item_group g ON g.id = i.group_id
            WHERE COALESCE(i.category, g.category) IN ('IT', 'CE', 'SDA')
              AND i.created_on >= $2::date AND i.created_on <= $1::date
              AND ${STORABLE('i.code', 'b.name', 'i.name')}
              AND $8::boolean),
         seen AS (
           INSERT INTO core.notify_global_seen (event_key, seen_at)
           SELECT event_key, $4 FROM ev
           ON CONFLICT (event_key) DO NOTHING
           RETURNING event_key),
         new AS (
           SELECT ev.* FROM ev JOIN seen USING (event_key)
            WHERE NOT CASE ev.kind WHEN 'offer' THEN $5::boolean ELSE $9::boolean END),
         firms AS (
           SELECT f.id, f.card_code, t.buys,
                  (SELECT count(*) FROM dealer.notification n
                    WHERE n.firm_id = f.id AND n.kind = 'launch'
                      AND n.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata'))::int
                    AS launches_today
             FROM core.firm f
             JOIN core.notify_firm_state s ON s.firm_id = f.id
             LEFT JOIN dealer.team_contact t ON t.firm_id = f.id
            WHERE f.active AND NOT (f.group_key = ANY($6::text[]))),
         pairs AS (
           SELECT f.id AS firm_id, new.*,
                  row_number() OVER (PARTITION BY f.id, new.kind
                                     ORDER BY new.created_on DESC NULLS LAST, new.event_key)
                    AS nth,
                  f.launches_today
             FROM new JOIN firms f
               ON (f.buys IS NULL OR cardinality(f.buys) = 0 OR new.category = ANY(f.buys))
              -- per-store targeting: an offer is notified only to a store that may see a line of it
              AND (new.kind <> 'offer' OR EXISTS (
                SELECT 1 FROM catalogue.offer xo
                  JOIN catalogue.offer_line l ON l.offer_id = xo.id
                  JOIN catalogue.brand xb ON xb.code = xo.brand_code
                  JOIN catalogue.item i ON i.brand_id = xb.id
                  JOIN catalogue.item_group g ON g.id = i.group_id
                 WHERE xo.code = new.ref
                   AND (NOT l.selected_only OR EXISTS (
                         SELECT 1 FROM catalogue.offer_line_store ls
                          WHERE ls.line_id = l.id AND ls.card_code = f.card_code))
                   AND (l.line_from IS NULL OR (l.line_from <= $1::date AND l.line_to >= $1::date))
                   AND CASE l.applies_to
                         WHEN 'brand' THEN true
                         WHEN 'group' THEN g.code = l.group_code
                         ELSE EXISTS (SELECT 1 FROM catalogue.offer_line_item li
                                       WHERE li.line_id = l.id AND li.item_code = i.code)
                       END)))
         INSERT INTO dealer.notification (firm_id, kind, event_key, ref, brand, name, category,
                                          doc_date, created_at)
         SELECT firm_id, kind, event_key, ref, brand, name, category, doc_date, $4 FROM pairs
          WHERE kind <> 'launch' OR launches_today + nth <= $7
         ON CONFLICT (firm_id, event_key) DO NOTHING`,
        [
          today,
          since,
          feeds.offers,
          now,
          offersBaseline,
          INTERNAL_GROUPS,
          LAUNCH_DAILY_CAP,
          feeds.launches,
          launchesBaseline,
        ],
      );
      if (offersBaseline || launchesBaseline)
        await c.query(
          `INSERT INTO core.notify_global_state AS g
                  (id, baseline_at, offers_baseline_at, launches_baseline_at)
           VALUES (true, $1, CASE WHEN $2 THEN $1::timestamptz END,
                   CASE WHEN $3 THEN $1::timestamptz END)
           ON CONFLICT (id) DO UPDATE
             SET offers_baseline_at = COALESCE(g.offers_baseline_at, EXCLUDED.offers_baseline_at),
                 launches_baseline_at =
                   COALESCE(g.launches_baseline_at, EXCLUDED.launches_baseline_at)`,
          [now, offersBaseline, launchesBaseline],
        );
      await c.query('COMMIT');
      return r.rowCount ?? 0;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}

/**
 * Ruling 196: notifications older than 90 days and finished messages older than 30 days are
 * deleted (daily, as portal_sync). Seen keys stay, so an old event is never notified again.
 */
export async function purgeOldNotifications(
  pool: pg.Pool,
  now: Date,
): Promise<{ notifications: number; messages: number }> {
  const m = await pool.query(
    `DELETE FROM core.notify_message
      WHERE state <> 'pending' AND created_at < $1::timestamptz - interval '30 days'`,
    [now],
  );
  const n = await pool.query(
    `DELETE FROM dealer.notification WHERE created_at < $1::timestamptz - interval '90 days'`,
    [now],
  );
  return { notifications: n.rowCount ?? 0, messages: m.rowCount ?? 0 };
}
