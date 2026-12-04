/* global process, console */
// Runs the API's real read queries (the repo functions of the built dist, not copies) for a few
// seeded stores as portal_api under RLS, EXPLAIN (ANALYZE, BUFFERS) on each statement, and prints
// time, buffers and scan types per scenario. Use it before/after an index or query change.
//
//   node apps/api/scripts/perf-explain.mjs [--assert] [--json out.json] [--plans]
//   env: DATABASE_URL_API, DATABASE_URL_ADMIN (to pick stores), PERF_DATA_START=2021-01-01
//        (what-if: the API's DATA_START moved back so the full 5 years are reachable)
//
// --assert: exit 1 when a scenario reads a big table with a Seq Scan (the CI plan guard; it runs
//           with enable_seqscan = off so it holds on any data size, empty tables included).
// --plans:  print every statement's plan text.
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { DATA_START, istToday } from '@mygronext/shared';
import { AccountRepo } from '../dist/account/account.repo.js';
import { listOrders, orderDetail } from '../dist/orders/orders.repo.js';
import { VISIBLE, visibleParams } from '../dist/notifications/notifications.controller.js';
import * as cat from '../dist/catalogue/catalogue.repo.js';
import * as offers from '../dist/catalogue/offers.repo.js';

const args = process.argv.slice(2);
const ASSERT = args.includes('--assert');
const PLANS = args.includes('--plans');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const fakeStart = process.env.PERF_DATA_START ?? null;
const apiUrl = process.env.DATABASE_URL_API ?? '';
const adminUrl = process.env.DATABASE_URL_ADMIN ?? '';
if (!apiUrl || !adminUrl) throw new Error('DATABASE_URL_API and DATABASE_URL_ADMIN are required');

/** Tables that are small by nature (catalogue and settings): a Seq Scan on them is fine. */
const SMALL = new Set([
  'catalogue.brand',
  'catalogue.item_group',
  'catalogue.sync_state',
  'catalogue.offer_sync_state',
  'catalogue.offer',
  'catalogue.offer_line',
  'catalogue.bundle',
  'catalogue.bundle_add_on',
  'catalogue.announcement',
  'catalogue.letter',
  'catalogue.bestseller',
  'catalogue.item_presence',
  'catalogue.item_sales',
  'catalogue.contact_settings',
  'catalogue.notify_settings',
  'catalogue.offer_line_item',
  'catalogue.item',
  'catalogue.photo',
]);

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
const pick = async (rank) =>
  (
    await admin.query(
      `WITH c AS (SELECT firm_id, count(*) n FROM dealer.document GROUP BY 1)
     SELECT c.firm_id, c.n, (SELECT person_id FROM auth.membership m WHERE m.firm_id = c.firm_id AND m.role = 'owner' LIMIT 1) AS person_id,
            (SELECT o.id FROM dealer.order_request o WHERE o.firm_id = c.firm_id ORDER BY o.created_at DESC LIMIT 1) AS order_id
       FROM c ORDER BY n DESC OFFSET $1 LIMIT 1`,
      [rank],
    )
  ).rows[0];
const nFirms = Number(
  (await admin.query('SELECT count(DISTINCT firm_id) n FROM dealer.document')).rows[0].n,
);
const firms =
  nFirms === 0
    ? []
    : [
        { name: 'busiest store', ...(await pick(0)) },
        { name: 'median store', ...(await pick(Math.floor(nFirms / 2))) },
      ];
await admin.end();

const walk = (n, out) => {
  out.push(n);
  for (const c of n.Plans ?? []) walk(c, out);
  return out;
};

async function main() {
  const db = new pg.Client({ connectionString: apiUrl });
  await db.connect();
  const today = istToday(new Date());
  const results = [];
  for (const f of firms) {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query(`SELECT set_config('app.dealer_id', $1, true)`, [f.firm_id]);
    if (ASSERT) await db.query('SET LOCAL enable_seqscan = off');
    let sink;
    let current = '';
    const tx = {
      async query(text, params) {
        let p = params;
        if (fakeStart !== null && p) p = p.map((x) => (x === DATA_START ? fakeStart : x));
        if (typeof text === 'string' && /^\s*(WITH|SELECT)/i.test(text)) {
          const ex = await db.query(`EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON) ${text}`, p);
          const root = ex.rows[0]['QUERY PLAN'][0];
          const nodes = walk(root.Plan, []);
          const rel = (n) => (n['Relation Name'] ? `${n['Schema']}.${n['Relation Name']}` : null);
          if (PLANS) {
            const t = await db.query(
              `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) ${text}`,
              p,
            );
            console.log(`--- ${current}\n${t.rows.map((r) => r['QUERY PLAN']).join('\n')}`);
          }
          sink.push({
            ms: root['Execution Time'] + root['Planning Time'],
            exec: root['Execution Time'],
            hit: root.Plan['Shared Hit Blocks'] ?? 0,
            read: root.Plan['Shared Read Blocks'] ?? 0,
            seq: nodes.filter((n) => n['Node Type'] === 'Seq Scan').map(rel),
            idx: [...new Set(nodes.map((n) => n['Index Name']).filter(Boolean))],
            sort: nodes.some((n) => /Sort/.test(n['Node Type'])),
            text: text.replace(/\s+/g, ' ').slice(0, 90),
          });
        }
        return db.query(text, p);
      },
    };
    const repo = new AccountRepo({ run: async () => undefined }, { now: () => Date.now() });
    const ctx = { today, firmId: f.firm_id };
    const range = (a, b) => ({
      from: new Date(Date.now() - a * 86400000).toISOString().slice(0, 10),
      to: new Date(Date.now() - b * 86400000).toISOString().slice(0, 10),
    });
    const noticeParams = visibleParams(
      { firmId: f.firm_id, personId: f.person_id, role: 'owner' },
      { features: { deliveries: true, ordering: true } },
      new Date(),
    );
    const scenarios = {
      'documents: IN, first page': async () => {
        const p = await repo.documents(tx, f.firm_id, { type: 'IN' }, today, true, null, {
          lines: true,
          shop: true,
        });
        ctx.cursor = p.last;
        ctx.doc = p.items[0]?.id;
      },
      'documents: IN, next page (keyset)': async () => {
        if (ctx.cursor)
          await repo.documents(
            tx,
            f.firm_id,
            { type: 'IN', after: ctx.cursor },
            today,
            true,
            null,
            { lines: true, shop: true },
          );
      },
      'documents: CN list': () =>
        repo.documents(tx, f.firm_id, { type: 'CN' }, today, true, null, {
          lines: true,
          shop: true,
        }),
      'documents: date range (30 days, 60 days back)': () =>
        repo.documents(tx, f.firm_id, range(90, 60), today, true, null, {
          lines: true,
          shop: true,
        }),
      'documents: status overdue': () =>
        repo.documents(tx, f.firm_id, { status: 'overdue' }, today, true, null, {
          lines: true,
          shop: true,
        }),
      'documents: number prefix search': () =>
        repo.documents(tx, f.firm_id, { q: String(6000 + 1) }, today, true, null, {
          lines: true,
          shop: true,
        }),
      'documents: summary (60 days)': () =>
        repo.documentsSummary(tx, f.firm_id, range(60, 0), today),
      'documents: detail (lines, ship-to, related)': async () => {
        if (ctx.doc) await repo.documentDetail(tx, f.firm_id, ctx.doc, today, true, true);
      },
      'account: outstanding list': () => repo.outstanding(tx, f.firm_id, today),
      'account: summary (credit tiles)': () => repo.summary(tx, f.firm_id, today),
      'deliveries (60 days)': () => repo.deliveries(tx, f.firm_id, range(60, 0), today),
      'notifications: list': () =>
        tx.query(
          `SELECT n.id, n.kind, n.doc_code, n.doc_number, n.created_at, (r.person_id IS NOT NULL) AS read, o.id AS offer_id, i.id AS item_id, lt.id AS letter_id, n.order_id, n.order_state, n.issue_event, n.body, n.opens, n.broadcast_type ${VISIBLE} ORDER BY n.created_at DESC, n.id LIMIT 100`,
          noticeParams,
        ),
      'notifications: unread count': () =>
        tx.query(
          `SELECT count(*)::int AS n FROM (SELECT 1 ${VISIBLE} AND r.person_id IS NULL LIMIT 100) x`,
          noticeParams,
        ),
      'orders: list': () =>
        listOrders(tx, { deliveries: true, today, names: async () => new Map() }),
      'orders: detail': async () => {
        if (f.order_id)
          await orderDetail(tx, f.order_id, {
            deliveries: true,
            today,
            names: async () => new Map(),
          });
      },
      'catalogue: home tiles': () => cat.categoryTiles(tx, today),
      'catalogue: new launches': () => cat.newLaunches(tx, today),
      'catalogue: bought before': () => cat.boughtBefore(tx, f.firm_id, today),
      'catalogue: products page': () =>
        cat.productsPage(
          tx,
          {
            plan: null,
            groups: [],
            brands: [],
            sort: 'relevance',
            offers: { live: true, has: undefined, bundles: false },
          },
          today,
        ),
      'catalogue: search "laptop"': async () => {
        const t = cat.searchTerms('laptop');
        await cat.productsPage(
          tx,
          {
            plan: cat.searchPlan(t.tokens, await cat.searchNames(tx), false),
            groups: [],
            brands: [],
            sort: 'relevance',
            offers: { live: true, has: undefined, bundles: false },
          },
          today,
        );
      },
      'offers: list': () => offers.offersList(tx, today, {}),
      'offers: rail (home)': () => offers.offersRail(tx, today),
    };
    for (const [name, fn] of Object.entries(scenarios)) {
      if (only !== null && !name.includes(only)) continue;
      current = `${f.name}: ${name}`;
      sink = [];
      try {
        await fn();
      } catch (e) {
        sink.push({
          ms: 0,
          exec: 0,
          hit: 0,
          read: 0,
          seq: [],
          idx: [],
          sort: false,
          text: `ERROR ${String(e.message).slice(0, 80)}`,
        });
      }
      const seq = [...new Set(sink.flatMap((s) => s.seq))];
      const bigSeq = seq.filter((t) => !SMALL.has(t));
      results.push({
        store: f.name,
        scenario: name,
        stmts: sink.length,
        ms: +sink.reduce((a, s) => a + s.ms, 0).toFixed(2),
        buffers: sink.reduce((a, s) => a + s.hit + s.read, 0),
        seqScans: seq.join(', '),
        bigSeq: bigSeq.join(', '),
        indexes: [...new Set(sink.flatMap((s) => s.idx))].join(', '),
      });
    }
    await db.query('ROLLBACK');
  }
  await db.end();
  console.table(
    results.map(({ store, scenario, stmts, ms, buffers, seqScans }) => ({
      store,
      scenario,
      stmts,
      ms,
      buffers,
      seqScans,
    })),
  );
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 1));
  if (ASSERT) {
    const offenders = results.filter((r) => r.bigSeq !== '');
    if (offenders.length > 0) {
      console.error('Seq Scan on a big table with enable_seqscan = off (no usable index):');
      for (const o of offenders) console.error(`  ${o.scenario}: ${o.bigSeq}`);
      process.exit(1);
    }
    console.log('plan guard ok: no big-table Seq Scan');
  }
}
await main();
