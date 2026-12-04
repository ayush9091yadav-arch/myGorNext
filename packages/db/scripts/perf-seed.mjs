/* global process, console */
// Event-scale fake data for the performance check (docs/db-performance.md).
//
//   node packages/db/scripts/perf-seed.mjs            (DATABASE_URL_ADMIN must be a superuser URL)
//   env: PERF_FIRMS=5000 PERF_ITEMS=1500 PERF_YEARS=5 PERF_RATE=1 PERF_WORKERS=8
//
// Fake data only: card codes C0000001.., mobiles +91 9xxxxxxxx, no real dealer, no SAP. Run it on a
// migrated, empty database (infra/perf/compose.yml). Idempotent guard: refuses a database that
// already holds firms. Rows are generated server side (INSERT .. SELECT), one slice of firms per
// worker connection, with FK triggers off (session_replication_role = replica; the SQL is consistent
// by construction). PERF_RATE scales the document/order volume (1 = ~12 invoices per store per
// month on average, a few stores far busier).
import pg from 'pg';

const env = (k, d) => process.env[k] ?? d;
const FIRMS = Number(env('PERF_FIRMS', '5000'));
const ITEMS = Number(env('PERF_ITEMS', '1500'));
const YEARS = Number(env('PERF_YEARS', '5'));
const RATE = Number(env('PERF_RATE', '1'));
const WORKERS = Number(env('PERF_WORKERS', '8'));
const url = env('DATABASE_URL_ADMIN', '');
if (!url) throw new Error('DATABASE_URL_ADMIN is not set');
const DAYS = Math.round(YEARS * 365.25);

const pool = new pg.Pool({ connectionString: url, max: WORKERS + 1 });
const t0 = Date.now();
const lap = (what, t) =>
  console.log(`${((Date.now() - t) / 1000).toFixed(1).padStart(7)}s  ${what}`);

async function one(sql, params) {
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query('SET synchronous_commit = off');
    return await c.query(sql, params);
  } finally {
    c.release();
  }
}

/** Runs `sql` once per slice of firms ($1 = slice, $2 = slice count) on parallel connections. */
async function sliced(what, sql) {
  const t = Date.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      const c = await pool.connect();
      try {
        await c.query('SET session_replication_role = replica');
        await c.query('SET synchronous_commit = off');
        await c.query("SET work_mem = '64MB'");
        for (;;) {
          const k = next++;
          if (k >= WORKERS * 2) return;
          for (const stmt of sql.split(/;\n\s+(?=INSERT)/)) await c.query(stmt, [k, WORKERS * 2]);
        }
      } finally {
        c.release();
      }
    }),
  );
  lap(what, t);
}

const have = await one('SELECT count(*)::int AS n FROM core.firm');
if (have.rows[0].n > 0) throw new Error('core.firm is not empty: seed an empty, migrated database');

// ---- profile: one row per store with its volume knobs -------------------------------------------
await one('CREATE SCHEMA IF NOT EXISTS perf_seed');
await one('DROP TABLE IF EXISTS perf_seed.profile');
let t = Date.now();
await one(
  `CREATE TABLE perf_seed.profile AS
   SELECT n, gen_random_uuid() AS firm_id,
          -- invoices per month: most stores a handful, a long tail of busy ones (mean ~12 x RATE),
          -- and 1 store in 100 a whale (120-200 invoices a month, 7,000-12,000 documents in 5 years)
          (CASE WHEN random() < 0.01 THEN 120 + random() * 80 ELSE 2 + power(random(), 3) * 40 END) * $2::numeric AS inv_month,
          -- orders per month: mean ~3
          (1 + power(random(), 2) * 6) * $2::numeric AS ord_month,
          1 + (hashint4(n) & 7) % 5 AS persons
     FROM generate_series(1, $1::int) n`,
  [FIRMS, RATE],
);
await one(`ALTER TABLE perf_seed.profile ADD COLUMN n_in int, ADD COLUMN n_orders int`);
await one(
  `UPDATE perf_seed.profile SET n_in = round(inv_month * $1::numeric * 12)::int,
                               n_orders = round(ord_month * $1::numeric * 12)::int`,
  [YEARS],
);
await one('CREATE UNIQUE INDEX ON perf_seed.profile (n)');
lap('profile', t);

// ---- firms, persons, memberships, devices ----------------------------------------------------------
t = Date.now();
await one(
  `INSERT INTO core.firm (id, card_code, name, group_key, active, demo)
   SELECT firm_id, 'C' || lpad(n::text, 7, '0'), 'Test Store ' || n, '100', true, false FROM perf_seed.profile`,
);
await one(
  `CREATE TABLE perf_seed.person AS
   SELECT p.n AS firm_n, k AS ix, gen_random_uuid() AS person_id, p.firm_id, gen_random_uuid() AS device_id,
          (p.n - 1) * 5 + k AS person_n
     FROM perf_seed.profile p, generate_series(1, p.persons) k`,
);
await one(
  `INSERT INTO auth.person (id, mobile, display_name, status, created_at, last_login_at, privacy_version, privacy_accepted_at)
   SELECT person_id, '+919' || lpad(person_n::text, 9, '0'), 'Person ' || person_n, 'active',
          now() - interval '200 days', now() - (random() * interval '3 days'), '1', now() - interval '100 days'
     FROM perf_seed.person`,
);
await one(
  `INSERT INTO auth.membership (person_id, firm_id, role, status)
   SELECT person_id, firm_id, (ARRAY['owner','purchaser','accounts','viewer','purchaser'])[ix], 'active' FROM perf_seed.person`,
);
await one(
  `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family, city, created_at, last_used_at)
   SELECT device_id, person_id, decode(md5(device_id::text) || md5(person_id::text), 'hex'), 'Android phone', 'app',
          'Ahmedabad', now() - interval '100 days', now() - random() * interval '2 days'
     FROM perf_seed.person`,
);
await one(
  `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token, created_at)
   SELECT person_id, device_id, 'android', decode(md5(device_id::text) || md5(person_n::text), 'hex'),
          'tok' || md5(person_id::text) || md5(device_id::text), now() - interval '90 days'
     FROM perf_seed.person WHERE person_n % 10 < 6`,
);
await one(
  `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, updated_at)
   SELECT firm_id, person_id, ARRAY['documents','orders','offers'], now() FROM perf_seed.person WHERE person_n % 4 = 0`,
);
lap('firms, persons, memberships, devices', t);

// ---- catalogue -----------------------------------------------------------------------------------------
t = Date.now();
await one(
  `INSERT INTO catalogue.brand (code, slug, name)
   SELECT 'B' || lpad(k::text, 3, '0'), 'brand-' || k, (ARRAY['Aster','Borealis','Cobalt','Dune','Ember','Fjord','Garnet','Helix'])[1 + k % 8] || ' ' || k
     FROM generate_series(1, 40) k`,
);
await one(
  `INSERT INTO catalogue.item_group (code, slug, name, category)
   SELECT 'G' || lpad(k::text, 3, '0'), 'group-' || k,
          (ARRAY['Laptop','Printer','Monitor','Refrigerator','Washing Machine','Air Conditioner','Television','Mixer Grinder','Router','Keyboard'])[1 + k % 10] || ' ' || k,
          (ARRAY['IT','CE','SDA'])[1 + k % 3]
     FROM generate_series(1, 60) k`,
);
await one(
  `INSERT INTO catalogue.item (code, name, model, part_no, warranty, brand_id, group_id, created_on, nlc_incl_gst, nlc_from, search, synced_at, category, specs)
   SELECT 'ITM' || lpad(k::text, 5, '0'),
          b.name || ' ' || g.name || ' model ' || k,
          'M' || (1000 + k), 'P' || (50000 + k), '1 year',
          b.id, g.id, current_date - (CASE WHEN k % 10 = 0 THEN (k % 25) ELSE 30 + (k * 7) % 900 END),
          (1500 + (k * 37) % 90000)::numeric(14,2), NULL,
          lower(b.name || ' ' || g.name || ' model ' || k || ' m' || (1000 + k) || ' p' || (50000 + k) || ' itm' || lpad(k::text, 5, '0')),
          now(), g.category, CASE WHEN k % 3 = 0 THEN '{"ram":"8 GB","storage":"512 GB"}'::jsonb END
     FROM generate_series(1, $1::int) k
     JOIN LATERAL (SELECT id, name FROM catalogue.brand ORDER BY code OFFSET (k % 40) LIMIT 1) b ON true
     JOIN LATERAL (SELECT id, name, category FROM catalogue.item_group ORDER BY code OFFSET (k % 60) LIMIT 1) g ON true`,
  [ITEMS],
);
// photos: 1-4 per item (some items none), ~24 KB full + ~4 KB thumb of random bytes
await one(
  `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height, white_edge)
   SELECT i.id, o, md5(i.id::text || o::text) || md5(o::text || i.id::text),
          decode(repeat(md5(random()::text), 750), 'hex'), decode(repeat(md5(random()::text), 125), 'hex'),
          1200, 1200, 0.99
     FROM catalogue.item i, generate_series(0, (hashtext(i.code) & 3)) o
    WHERE hashtext(i.code) % 20 <> 0`,
);
await one(`INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, now(), $1)`, [
  ITEMS,
]);
await one(
  `INSERT INTO catalogue.sales_state (id, computed_at, since, items) VALUES (true, now(), current_date - 90, $1)`,
  [Math.round(ITEMS * 0.4)],
);
await one(
  `INSERT INTO catalogue.item_sales (item_code, units, buyers) SELECT code, 10 + (hashtext(code) & 255), 1 + (hashtext(code) & 63) FROM catalogue.item WHERE hashtext(code) % 5 < 2`,
);
await one(
  `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at)
   SELECT code, row_number() OVER (PARTITION BY group_id ORDER BY code), now() FROM catalogue.item WHERE hashtext(code) % 8 = 0`,
);
await one(
  `INSERT INTO catalogue.item_presence (code, gone_at, back_at) SELECT code, now() - interval '20 days', now() - interval '3 days' FROM catalogue.item WHERE hashtext(code) % 25 = 0`,
);
// offers: 60 live offers with two lines each
await one(
  `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience, valid_from, valid_to, partner_note)
   SELECT 'OFF' || lpad(k::text, 4, '0'), 'B' || lpad((1 + k % 40)::text, 3, '0'), (ARRAY['IT','CE','SDA'])[1 + k % 3],
          'Festival offer ' || k, (ARRAY['card_cashback','upi_cashback','emi','exchange','other'])[1 + k % 5], 'customers',
          current_date - 10, current_date + 20 + k % 30, 'Fake offer ' || k
     FROM generate_series(1, 60) k`,
);
await one(
  `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, group_code, benefit_text, card_cashback, partner_only)
   SELECT o.id, l, CASE WHEN l = 0 THEN 'group' ELSE 'items' END,
          CASE WHEN l = 0 THEN 'G' || lpad(((abs(hashtext(o.code)) % 60) + 1)::text, 3, '0') END,
          'Cashback ' || o.code, 500, false
     FROM catalogue.offer o, generate_series(0, 1) l`,
);
await one(
  `INSERT INTO catalogue.offer_line_item (line_id, item_code)
   SELECT l.id, i.code FROM catalogue.offer_line l
     JOIN catalogue.offer o ON o.id = l.offer_id
     JOIN LATERAL (SELECT code FROM catalogue.item ORDER BY code OFFSET (abs(hashtext(o.code)) % $1::int) LIMIT 8) i ON true
    WHERE l.applies_to = 'items'`,
  [Math.max(1, ITEMS - 10)],
);
await one(
  `INSERT INTO catalogue.offer_sync_state (id, synced_at, offers, bundles) VALUES (true, now(), 60, 0)`,
);
lap('catalogue', t);

// ---- account rows ------------------------------------------------------------------------------------------
t = Date.now();
await one(
  `INSERT INTO dealer.account (firm_id, card_name, gstin, window_start, opening, sap_balance, synced_at, card_code, ledger_today, os_ties)
   SELECT firm_id, 'Test Store ' || n, '24AAAAA' || lpad(n::text, 4, '0') || 'A1Z5', date '2026-04-01', 0,
          (n * 137 % 900000)::numeric, now(), 'C' || lpad(n::text, 7, '0'), 0, true FROM perf_seed.profile`,
);
await one(
  `INSERT INTO dealer.credit_snapshot (firm_id, outstanding, overdue, synced_at)
   SELECT firm_id, (n * 137 % 900000)::numeric, (n * 31 % 90000)::numeric, now() FROM perf_seed.profile`,
);
await one(
  `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at) SELECT firm_id, md5(n::text), now(), now() FROM perf_seed.profile`,
);
await one(
  `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
   SELECT firm_id, a, ARRAY['Shop ' || n, 'Market Road', 'Ahmedabad 380001'], a = 'Main' FROM perf_seed.profile, unnest(ARRAY['Main','Godown']) a`,
);
lap('accounts, ship-to', t);

// ---- documents (the big ones): IN / CN / GR over PERF_YEARS ---------------------------------------------------
// gs = 1..n_total per store; every 12th is a CN, gs % 50 = 7 a GR, the rest invoices; doc_entry = gs.
// A store's documents are spread evenly over the period, oldest first.
const DOCDAY = (gsExpr) =>
  `current_date - ((nt.n_total - ${gsExpr}) * ${DAYS}.0 / nt.n_total)::int`;
await sliced(
  'documents',
  `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, due_on, total, cancelled,
                               lr_number, lr_date, taxable, discount, other_charges, cgst, sgst, igst, round_off,
                               transporter, own_vehicle, ship_to_name)
   SELECT p.firm_id,
          CASE WHEN gs % 12 = 0 THEN 'CN' WHEN gs % 50 = 7 THEN 'GR' ELSE 'IN' END,
          CASE WHEN gs % 12 = 0 OR gs % 50 = 7 THEN 14 ELSE 13 END,
          gs,
          (p.n * 6000 + gs)::text,
          ${DOCDAY('gs')}, ${DOCDAY('gs')} + 30,
          t.total, (gs % 97 = 0),
          CASE WHEN gs % 12 <> 0 AND gs % 3 <> 0 THEN 'LR' || (p.n * 6000 + gs) END,
          CASE WHEN gs % 12 <> 0 AND gs % 3 <> 0 THEN ${DOCDAY('gs')} END,
          round(t.total / 1.18, 2), 0, 0, round(t.total / 1.18 * 0.09, 2), round(t.total / 1.18 * 0.09, 2), 0, 0,
          CASE WHEN gs % 3 = 1 THEN 'Fast Cargo' END, false, CASE WHEN gs % 5 = 0 THEN 'Godown' END
     FROM perf_seed.profile p
     CROSS JOIN LATERAL (SELECT (p.n_in * 1.11)::int AS n_total) nt
     CROSS JOIN LATERAL generate_series(1, nt.n_total) gs
     CROSS JOIN LATERAL (SELECT round((3000 + random() * 120000)::numeric, 2) AS total) t
    WHERE p.n % $2 = $1`,
);

await sliced(
  'document lines (1-6 each)',
  `INSERT INTO dealer.document_line (document_id, firm_id, line_no, item_code, item_name, units, rate, discount_pct, taxable, gst_pct, gst_amount, line_total)
   SELECT d.id, d.firm_id, l, 'ITM' || lpad((1 + (abs(hashtext(d.id::text || l)) % ${ITEMS}))::text, 5, '0'),
          'Item line ' || l, 1 + l % 4, round((d.taxable / (1 + (d.doc_entry % 6)))::numeric / (1 + l % 4), 2), 0,
          round(d.taxable / (1 + (d.doc_entry % 6)), 2), 18, round(d.taxable / (1 + (d.doc_entry % 6)) * 0.18, 2),
          round(d.taxable / (1 + (d.doc_entry % 6)) * 1.18, 2)
     FROM dealer.document d
     JOIN perf_seed.profile p ON p.firm_id = d.firm_id
     CROSS JOIN LATERAL generate_series(1, 1 + (d.doc_entry % 6)) l
    WHERE p.n % $2 = $1`,
);

// delivery state for invoices of the last 120 days; PDFs for ~2% of the last year's documents
await sliced(
  'delivery state, PDFs',
  `WITH ds AS (
     INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
     SELECT d.id, d.firm_id, CASE WHEN d.doc_entry % 4 = 0 THEN 'out_for_delivery' ELSE 'delivered' END, d.doc_date + 2, now()
       FROM dealer.document d JOIN perf_seed.profile p ON p.firm_id = d.firm_id
      WHERE p.n % $2 = $1 AND d.code = 'IN' AND d.doc_date >= current_date - 120
     RETURNING 1)
   INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
   SELECT d.id, d.firm_id, decode(repeat(md5(d.id::text), 250), 'hex'), md5(d.id::text) || md5(d.number), 'docs/' || d.number || '.pdf', now()
     FROM dealer.document d JOIN perf_seed.profile p ON p.firm_id = d.firm_id
    WHERE p.n % $2 = $1 AND d.doc_date >= current_date - 365 AND d.doc_entry % 50 = 3`,
);

// ledger: one line per document, plus receipts (one per ~1.4 invoices), seq unique per store
await sliced(
  'ledger lines',
  `INSERT INTO dealer.ledger_line (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
   SELECT d.firm_id, d.doc_entry, d.doc_date, d.code, d.number,
          CASE WHEN d.code = 'IN' THEN 'Sales' ELSE 'Against IN ' || (p.n * 6000 + d.doc_entry - 1) END,
          CASE WHEN d.code = 'IN' THEN d.total ELSE 0 END, CASE WHEN d.code = 'IN' THEN 0 ELSE d.total END, 0, d.cancelled
     FROM dealer.document d JOIN perf_seed.profile p ON p.firm_id = d.firm_id WHERE p.n % $2 = $1
   UNION ALL
   SELECT p.firm_id, 1000000 + r, current_date - ((p.n_in - r) * ${DAYS}.0 / p.n_in)::int, 'RCT', (p.n * 6000 + r)::text,
          'Receipt', 0, round((3000 + random() * 100000)::numeric, 2), 0, false
     FROM perf_seed.profile p CROSS JOIN LATERAL generate_series(1, (p.n_in / 1.4)::int) r WHERE p.n % $2 = $1`,
);

// open items: ~half the invoices of the last 75 days are unpaid, plus 0-2 cheques per store
await sliced(
  'open items',
  `INSERT INTO dealer.open_item (firm_id, kind, code, number, posted_on, due_on, amount, open, seq)
   SELECT d.firm_id, 'document', 'IN', d.number, d.doc_date, d.due_on, d.total,
          CASE WHEN d.doc_entry % 5 = 0 THEN round(d.total / 2, 2) ELSE d.total END,
          row_number() OVER (PARTITION BY d.firm_id ORDER BY d.doc_date, d.doc_entry)
     FROM dealer.document d JOIN perf_seed.profile p ON p.firm_id = d.firm_id
    WHERE p.n % $2 = $1 AND d.code = 'IN' AND NOT d.cancelled AND d.doc_date >= current_date - 75 AND d.doc_entry % 2 = 0
   UNION ALL
   SELECT p.firm_id, 'cheque', 'RCT', 'CHQ' || p.n || '-' || k, current_date - k * 3, NULL, 25000, 25000, 100000 + k
     FROM perf_seed.profile p CROSS JOIN LATERAL generate_series(1, p.n % 3) k WHERE p.n % $2 = $1`,
);

// ---- orders: request, lines, events, invoices ------------------------------------------------------------------
await sliced(
  'orders',
  `INSERT INTO dealer.order_request (id, firm_id, person_id, role, payload_hash, units, line_count, total_incl_gst, ship_to_address,
                                    ship_to_lines, confirmed_by_code, created_at, state, state_at, push_state, pushed_at, sc_name, fulfilment)
   SELECT gen_random_uuid(), p.firm_id, o.person_id, 'owner', md5(p.n::text || ':' || gs) || md5(gs || ':' || p.n),
          5 + gs % 20, 1 + gs % 5, round((8000 + random() * 150000)::numeric, 2), 'Main', ARRAY['Shop ' || p.n], false,
          now() - ((p.n_orders - gs) * ${DAYS}.0 / p.n_orders) * interval '1 day',
          CASE WHEN gs % 10 < 7 THEN 'billed' WHEN gs % 10 = 7 THEN 'approved' WHEN gs % 10 = 8 THEN 'received' ELSE 'cancelled' END,
          now() - ((p.n_orders - gs) * ${DAYS}.0 / p.n_orders) * interval '1 day' + interval '2 hours',
          'sent', now() - ((p.n_orders - gs) * ${DAYS}.0 / p.n_orders) * interval '1 day' + interval '5 minutes', 'SO' || (p.n * 4000 + gs), 'delivery'
     FROM perf_seed.profile p
     JOIN perf_seed.person o ON o.firm_id = p.firm_id AND o.ix = 1
     CROSS JOIN LATERAL generate_series(1, p.n_orders) gs
    WHERE p.n % $2 = $1`,
);
await sliced(
  'order lines, events, invoices',
  `WITH l AS (
     INSERT INTO dealer.order_line (order_id, firm_id, line_no, item_code, item_name, brand, category, units, unit_price_incl_gst)
     SELECT o.id, o.firm_id, k, 'ITM' || lpad((1 + (abs(hashtext(o.id::text || k)) % ${ITEMS}))::text, 5, '0'), 'Order item ' || k, 'Aster', 'IT',
            1 + k % 5, round((1500 + random() * 40000)::numeric, 2)
       FROM dealer.order_request o JOIN perf_seed.profile p ON p.firm_id = o.firm_id
       CROSS JOIN LATERAL generate_series(1, o.line_count) k WHERE p.n % $2 = $1
     RETURNING 1),
   e AS (
     INSERT INTO dealer.order_event (order_id, firm_id, state, at)
     SELECT o.id, o.firm_id, s, o.created_at + CASE s WHEN 'received' THEN interval '0' ELSE interval '2 hours' END
       FROM dealer.order_request o JOIN perf_seed.profile p ON p.firm_id = o.firm_id
       CROSS JOIN LATERAL unnest(CASE WHEN o.state = 'received' THEN ARRAY['received'] ELSE ARRAY['received', o.state] END) s
      WHERE p.n % $2 = $1
     RETURNING 1)
   INSERT INTO dealer.order_invoice (order_id, firm_id, doc_num, doc_date)
   SELECT o.id, o.firm_id, d.number, d.doc_date
     FROM dealer.order_request o JOIN perf_seed.profile p ON p.firm_id = o.firm_id
     JOIN dealer.document d ON d.firm_id = o.firm_id AND d.code = 'IN' AND d.doc_entry = 1 + (abs(hashtext(o.id::text)) % GREATEST(1, p.n_in))
    WHERE p.n % $2 = $1 AND o.state = 'billed'`,
);

// ---- notifications (90 days, as the purge keeps) and read marks ---------------------------------------------------
await sliced(
  'notifications',
  `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_id, doc_code, doc_number, doc_date, ref, created_at, fanned_out)
   SELECT d.firm_id, CASE d.code WHEN 'IN' THEN 'invoice' ELSE 'credit_note' END, 'doc:' || d.id, d.id, d.code, d.number, d.doc_date,
          NULL, d.doc_date + interval '2 hours', true
     FROM dealer.document d JOIN perf_seed.profile p ON p.firm_id = d.firm_id
    WHERE p.n % $2 = $1 AND d.doc_date >= current_date - 90 AND d.code IN ('IN','CN') AND NOT d.cancelled
   UNION ALL
   SELECT l.firm_id, 'receipt', 'rct:' || l.id, NULL, 'RCT', l.number, l.posted_on, NULL, l.posted_on + interval '3 hours', true
     FROM dealer.ledger_line l JOIN perf_seed.profile p ON p.firm_id = l.firm_id
    WHERE p.n % $2 = $1 AND l.code = 'RCT' AND l.posted_on >= current_date - 90
   UNION ALL
   SELECT p.firm_id, 'offer', 'offer:OFF' || lpad(k::text, 4, '0'), NULL, NULL, NULL, NULL, 'OFF' || lpad(k::text, 4, '0'),
          now() - k * interval '2 days', true
     FROM perf_seed.profile p CROSS JOIN LATERAL generate_series(1, 5) k WHERE p.n % $2 = $1`,
);
// order notices need order_id/order_state columns; add them separately
await sliced(
  'order notifications',
  `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state, created_at, fanned_out)
   SELECT o.firm_id, 'order', 'ord:' || o.id || ':' || o.state, o.id, o.state, o.created_at + interval '2 hours', true
     FROM dealer.order_request o JOIN perf_seed.profile p ON p.firm_id = o.firm_id
    WHERE p.n % $2 = $1 AND o.created_at >= now() - interval '90 days' AND o.state IN ('billed','approved','received','cancelled')`,
);
await sliced(
  'read marks, alert messages',
  `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id, read_at)
   SELECT n.id, n.firm_id, pe.person_id, n.created_at + interval '1 day'
     FROM dealer.notification n JOIN perf_seed.profile p ON p.firm_id = n.firm_id
     JOIN perf_seed.person pe ON pe.firm_id = n.firm_id
    WHERE p.n % $2 = $1 AND (hashtext(n.id::text || pe.person_id::text) & 255) < 100;
   INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, state, marketing, created_at, sent_at)
   SELECT n.id, n.firm_id, pe.person_id, 'push', 'sent', false, n.created_at, n.created_at + interval '1 minute'
     FROM dealer.notification n JOIN perf_seed.profile p ON p.firm_id = n.firm_id
     JOIN perf_seed.person pe ON pe.firm_id = n.firm_id AND pe.person_n % 10 < 6
    WHERE p.n % $2 = $1 AND n.kind IN ('invoice','credit_note') AND (hashtext(n.id::text) & 7) = 0`,
);

// ---- per-person and per-store shopping state ------------------------------------------------------------------------
await sliced(
  'price views, bought items, wishlist, recents, searches, carts',
  `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
   SELECT p.firm_id, i.id, current_date - d
     FROM perf_seed.profile p CROSS JOIN LATERAL generate_series(0, 29) d
     CROSS JOIN LATERAL (SELECT id FROM catalogue.item ORDER BY code OFFSET (abs(hashtext(p.n::text || d)) % ${Math.max(1, ITEMS - 8)}) LIMIT 8) i
    WHERE p.n % $2 = $1 ON CONFLICT DO NOTHING;
   INSERT INTO dealer.bought_item (firm_id, item_code, last_on)
   SELECT p.firm_id, 'ITM' || lpad((1 + (abs(hashtext(p.n::text || k)) % ${ITEMS}))::text, 5, '0'), current_date - (k % 300)
     FROM perf_seed.profile p CROSS JOIN LATERAL generate_series(1, 80) k WHERE p.n % $2 = $1
   ON CONFLICT DO NOTHING;
   INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name, brand, added_at)
   SELECT pe.firm_id, pe.person_id, 'ITM' || lpad((1 + (abs(hashtext(pe.person_id::text || k)) % ${ITEMS}))::text, 5, '0'), 'Wish item', 'Aster', now() - k * interval '1 day'
     FROM perf_seed.person pe CROSS JOIN LATERAL generate_series(1, 3) k WHERE pe.firm_n % $2 = $1 ON CONFLICT DO NOTHING;
   INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref, viewed_at)
   SELECT pe.firm_id, pe.person_id, 'product', 'ITM' || lpad((1 + (abs(hashtext(pe.person_id::text || k)) % ${ITEMS}))::text, 5, '0'), now() - k * interval '3 hours'
     FROM perf_seed.person pe CROSS JOIN LATERAL generate_series(1, 10) k WHERE pe.firm_n % $2 = $1 ON CONFLICT DO NOTHING;
   INSERT INTO dealer.search_history (firm_id, person_id, q, searched_at)
   SELECT pe.firm_id, pe.person_id, (ARRAY['laptop','printer','aster','washing machine','router','monitor'])[1 + k % 6] || ' ' || k, now() - k * interval '1 day'
     FROM perf_seed.person pe CROSS JOIN LATERAL generate_series(1, 5) k WHERE pe.firm_n % $2 = $1 ON CONFLICT DO NOTHING;
   INSERT INTO dealer.cart (id, firm_id, person_id, version, updated_at)
   SELECT gen_random_uuid(), pe.firm_id, pe.person_id, 1, now() FROM perf_seed.person pe WHERE pe.firm_n % $2 = $1 AND pe.ix <= 2;
   INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units, price_at_add, added_at)
   SELECT c.id, c.firm_id, 'ITM' || lpad((1 + (abs(hashtext(c.id::text || k)) % ${ITEMS}))::text, 5, '0'), 1 + k, 4999, now()
     FROM dealer.cart c JOIN perf_seed.profile p ON p.firm_id = c.firm_id CROSS JOIN LATERAL generate_series(1, 2) k WHERE p.n % $2 = $1 ON CONFLICT DO NOTHING`,
);
await sliced(
  'usage events (90 days)',
  `INSERT INTO analytics.event (occurred_at, firm_id, person_id, device_id, client, kind, props)
   SELECT now() - random() * interval '90 days', pe.firm_id, pe.person_id, pe.device_id, 'app', (ARRAY['login','session_resume','search','product_view'])[1 + k % 4], '{}'
     FROM perf_seed.person pe CROSS JOIN LATERAL generate_series(1, 60) k WHERE pe.firm_n % $2 = $1`,
);

// ---- finish: statistics ---------------------------------------------------------------------------------------------------
t = Date.now();
const vac = await pool.connect();
await vac.query('VACUUM (ANALYZE)');
vac.release();
lap('vacuum analyze', t);

const counts = await one(
  `SELECT s.schemaname || '.' || s.relname AS tbl, s.n_live_tup::bigint AS rows,
          pg_size_pretty(pg_total_relation_size(s.relid)) AS total, pg_total_relation_size(s.relid) AS bytes
     FROM pg_stat_user_tables s WHERE s.schemaname IN ('dealer','core','auth','catalogue','analytics')
    ORDER BY bytes DESC LIMIT 25`,
);
console.table(counts.rows.map(({ tbl, rows, total }) => ({ table: tbl, rows, total })));
console.log(`seeded ${FIRMS} stores in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
await pool.end();
