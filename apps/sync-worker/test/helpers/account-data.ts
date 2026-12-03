/** Fills one firm's every account table (for the purge tests) and counts its rows per table. */
import pg from 'pg';
import type { SapAccountRows } from '../../src/account/queries.js';
import { AccountSync } from '../../src/account/sync.js';
import { createLogger } from '../../src/logger.js';
import { sapRows } from '../fixtures/account-sap.js';

export const PURGED_TABLES = [
  'core.notify_message',
  'dealer.notification_read',
  'dealer.notification',
  'dealer.notify_pref',
  'core.notify_seen',
  'core.notify_firm_state',
  'dealer.delivery_state',
  'dealer.document_pdf',
  'dealer.document_line',
  'dealer.document',
  'dealer.ledger_line',
  'dealer.open_item',
  'dealer.credit_snapshot',
  'dealer.account',
  'dealer.bought_item',
  'dealer.price_view',
  'dealer.team_contact',
  'dealer.cart_line',
  'dealer.cart',
  // Ruling 400: the Wish List and Saved for later go with the cart.
  'dealer.wish_item',
  'dealer.saved_line',
  // Ruling 401: the firm's letter read marks and audience rows (the letters stay).
  'dealer.letter_read',
  'dealer.letter_firm',
  // Ruling 411: a person's × on the announcement bar.
  'dealer.announcement_dismissal',
  // Schemes: progress, ledger and pop-up records go with the account.
  'dealer.scheme_line',
  'dealer.scheme_progress',
  'dealer.scheme_seen',
  // Ruling 406: the person's recent views and searches go with the cart.
  'dealer.recent_view',
  'dealer.search_history',
  'dealer.ship_to',
  'core.account_sync_state',
] as const;

/** Plan 13 (Ruling 267): the order tables are kept when a firm's account data is purged. */
export const KEPT_TABLES = [
  'dealer.partner_issue',
  'dealer.order_request',
  'dealer.order_line',
  'dealer.order_event',
  'dealer.order_invoice',
  'dealer.order_change',
  // Ruling 405: requests for help go with their order (kept as orders are, Ruling 267).
  'dealer.order_issue',
  'dealer.order_issue_photo',
  'dealer.order_issue_reply',
  // Ruling 411: the announcements feed's audience, not account data: rewritten every 5 minutes
  // from Sales Connect, which names active myGroNext firms only.
  'dealer.announcement_firm',
] as const;

/** A full sync of the fixture rows under `card`, then a PDF, a delivery state, a served price,
 *  a team card and sync state. */
export async function fillFirm(
  sync: pg.Pool,
  firmId: string,
  card: string,
  /** A role that may write dealer.price_view (the API's table; portal_sync only deletes). */
  admin: pg.Pool,
): Promise<void> {
  const rows: SapAccountRows = sapRows();
  rows.party = rows.party.map((p) => ({ ...p, CardCode: card }));
  const source = { rows: () => Promise.resolve(structuredClone(rows)) };
  const log = createLogger({ write: () => undefined }, 'silent');
  const s = new AccountSync({
    pool: sync,
    source,
    log,
    now: () => new Date('2026-07-01T06:00:00Z'),
  });
  if ((await s.runFirm(firmId)) !== 'ok') throw new Error('fixture sync failed');
  const doc = (
    await sync.query<{ id: string }>(
      `SELECT id FROM dealer.document WHERE firm_id = $1 AND sap_type = 13 ORDER BY doc_entry LIMIT 1`,
      [firmId],
    )
  ).rows[0]!.id;
  await sync.query(
    `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
     VALUES ($1, $2, '\\x25504446', 'x', 'k', now())`,
    [doc, firmId],
  );
  await sync.query(
    `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
     VALUES ($1, $2, 'delivered', '2026-06-01', now())`,
    [doc, firmId],
  );
  // A served price (plan 6) and a team card (plan 9): one shared catalogue item for the tests.
  await sync.query(
    `WITH b AS (INSERT INTO catalogue.brand (code, slug, name) VALUES ('PURGE-B', 'purge-b', 'B')
                ON CONFLICT (code) DO UPDATE SET name = 'B' RETURNING id),
          g AS (INSERT INTO catalogue.item_group (code, slug, name, category)
                VALUES ('PURGE-G', 'purge-g', 'G', 'IT')
                ON CONFLICT (code) DO UPDATE SET name = 'G' RETURNING id)
     INSERT INTO catalogue.item (code, name, brand_id, group_id, created_on, nlc_incl_gst, search,
                                 synced_at)
     SELECT 'PURGE-1', 'Item', b.id, g.id, '2026-06-01', 0, 'item', now() FROM b, g
     ON CONFLICT (code) DO NOTHING`,
  );
  await admin.query(
    `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
     SELECT $1, id, '2026-07-01' FROM catalogue.item WHERE code = 'PURGE-1'`,
    [firmId],
  );
  await sync.query(
    `INSERT INTO dealer.team_contact (firm_id, buys, has_map, synced_at)
     VALUES ($1, ARRAY['IT'], false, now())`,
    [firmId],
  );
  await sync.query(
    `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at)
     VALUES ($1, 'f', now(), now())`,
    [firmId],
  );
  // Notifications (plan 10): a notice on the invoice, a read mark, settings, a message and the
  // deriver's bookkeeping, for one synthetic person.
  const person = (
    await sync.query<{ id: string }>(
      `INSERT INTO auth.person (mobile, display_name, status)
       VALUES ('+9100' || lpad((floor(random() * 1e8))::bigint::text, 8, '0'), 'Notify Person',
               'active') RETURNING id`,
    )
  ).rows[0]!.id;
  const note = (
    await sync.query<{ id: string }>(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_id, doc_code, doc_number,
                                        doc_date)
       SELECT firm_id, 'invoice', 'IN:' || doc_entry, id, 'IN', number, doc_date
         FROM dealer.document WHERE id = $1 RETURNING id`,
      [doc],
    )
  ).rows[0]!.id;
  await admin.query(
    `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)`,
    [note, firmId, person],
  );
  await admin.query(
    `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents}')`,
    [firmId, person],
  );
  await sync.query(
    `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing)
     VALUES ($1, $2, $3, 'whatsapp', false)`,
    [note, firmId, person],
  );
  await sync.query(`INSERT INTO core.notify_seen (firm_id, event_key) VALUES ($1, 'IN:1')`, [
    firmId,
  ]);
  await sync.query(`INSERT INTO core.notify_firm_state (firm_id, baseline_at) VALUES ($1, now())`, [
    firmId,
  ]);
  // A cart with one line (plan 13; the API's table, so written as admin).
  await admin.query(
    `WITH c AS (INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2) RETURNING id)
     INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units)
     SELECT c.id, $1, 'PURGE-1', 2 FROM c`,
    [firmId, person],
  );
  // Ruling 400: a Wish List row and a saved line (the API's tables, so written as admin).
  await admin.query(
    `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name)
     VALUES ($1, $2, 'PURGE-1', 'Purge item')`,
    [firmId, person],
  );
  await admin.query(
    `INSERT INTO dealer.saved_line (firm_id, person_id, item_code, item_name, units)
     VALUES ($1, $2, 'PURGE-2', 'Purge item', 3)`,
    [firmId, person],
  );
  // Ruling 401: a letter for this firm, its audience row and a read mark.
  const l = await admin.query<{ id: string }>(
    `INSERT INTO catalogue.letter (code, kind, title, letter_date, published_at, audience_all, ready)
     VALUES ('PURGE-' || substr(md5($1::text), 1, 12), 'policy', 'Purge letter', '2026-11-20',
             now(), false, true) RETURNING id`,
    [firmId],
  );
  const letter = l.rows[0]!.id;
  await admin.query('INSERT INTO dealer.letter_firm (letter_id, firm_id) VALUES ($1, $2)', [
    letter,
    firmId,
  ]);
  await admin.query(
    'INSERT INTO dealer.letter_read (letter_id, firm_id, person_id) VALUES ($1, $2, $3)',
    [letter, firmId, person],
  );
  // Ruling 411: an announcement this person closed (the API's table, so written as admin).
  await admin.query(
    `WITH a AS (INSERT INTO catalogue.announcement (code, text, priority, valid_from, valid_till,
                  published_at, audience_all)
                VALUES ('PURGE-' || replace($1::text, '-', ''), 'Purge test', 'normal',
                        current_date, current_date, now(), true)
                ON CONFLICT (code) DO UPDATE SET text = EXCLUDED.text RETURNING id)
     INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id)
     SELECT a.id, $1::uuid, $2 FROM a`,
    [firmId, person],
  );
  // Schemes: a progress row with a ledger line, and a pop-up record (the API's table).
  const sc = await admin.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ('PURGE-' || substr(md5($1::text), 1, 12), 'Purge scheme', 'price_support', 'active',
             current_date, current_date) RETURNING id`,
    [firmId],
  );
  const sp = await admin.query<{ id: string }>(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())
     RETURNING id`,
    [firmId, sc.rows[0]!.id],
  );
  await admin.query(
    `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units, effect)
     VALUES ($1, $2, 0, current_date, 'IN 1', 1, 'counted')`,
    [sp.rows[0]!.id, firmId],
  );
  await admin.query(
    `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind)
     SELECT $1, $2, code, 'intro' FROM catalogue.scheme WHERE id = $3`,
    [firmId, person, sc.rows[0]!.id],
  );
  // Ruling 406: a recent view and a search (the API's tables, so written as admin).
  await admin.query(
    `INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref) VALUES ($1, $2, 'product', 'PURGE-1')`,
    [firmId, person],
  );
  await admin.query(
    `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'purge words')`,
    [firmId, person],
  );
}

/**
 * One "Report a problem" row for the firm (plan 9), from a synthetic person. The purge must
 * leave it: partner reports follow their own retention (Rulings 157, 176).
 */
export async function addReport(admin: pg.Pool, firmId: string): Promise<void> {
  const mobile = `+9179${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  await admin.query(
    `WITH p AS (INSERT INTO auth.person (mobile, display_name, status)
                VALUES ($2, 'Test Person', 'active') RETURNING id)
     INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body)
     SELECT $1, p.id, 'owner', 'other', 'A synthetic report for the purge test' FROM p`,
    [firmId, mobile],
  );
}

export async function reportCount(admin: pg.Pool, firmId: string): Promise<number> {
  const r = await admin.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM dealer.partner_issue WHERE firm_id = $1',
    [firmId],
  );
  return r.rows[0]!.n;
}

/** Rows per purged table for one firm (read with a role that sees every row). */
export async function firmRowCounts(
  pool: pg.Pool,
  firmId: string,
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of PURGED_TABLES)
    out[t] = Number(
      (
        await pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${t} WHERE firm_id = $1`, [
          firmId,
        ])
      ).rows[0]!.n,
    );
  return out;
}
