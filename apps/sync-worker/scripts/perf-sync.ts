/**
 * Times the sync worker's bulk writes at event scale on the seeded perf database. The account
 * sync REPLACES each store's rows with the synthetic SAP rows (window from 2026-04-01, as in
 * production), so the stores it touches lose their older seeded documents: run it on a database
 * you can reseed, never on one you still need for the load test.
 *
 *   node apps/sync-worker/scripts/perf-sync.ts        (build first: pnpm build)
 *   env: DATABASE_URL_ADMIN (superuser), DATABASE_URL_SYNC (portal_sync), same host as the seed
 *        PERF_SYNC_FIRMS=5000   stores in the account sync (from PERF_SYNC_OFFSET=0)
 *        PERF_FAN_NOTICES=2000  notices to fan out
 *
 * 1. notification derive, first run (silent baseline of every store) and a steady-state run;
 * 2. account sync of N stores, full refresh each (synthetic SAP rows, three shapes, from the dev
 *    account fixture generator), sequential as the worker runs it;
 * 3. notification fan-out (message rows for every person of the store) of N notices.
 * Fake data only; no SAP, no sender, no network.
 */
import pg from 'pg';
import { pino } from 'pino';
import { istToday } from '@mygronext/shared';
import type { AccountSource } from '../src/account/sap-source.ts';
import type * as AccountSyncModule from '../src/account/sync.ts';
import type * as DeriveModule from '../src/notify/derive.ts';
import type * as MessagesModule from '../src/notify/messages.ts';
import { devAccountData } from './dev-account-fixtures.ts';

// The built worker (pnpm build), loaded by path: the sources import each other as .js.
const built = <T>(path: string): Promise<T> => import(path) as Promise<T>;
const { AccountSync } = await built<typeof AccountSyncModule>('../dist/account/sync.js');
const { NotificationDeriver } = await built<typeof DeriveModule>('../dist/notify/derive.js');
const { NotificationMessages } = await built<typeof MessagesModule>('../dist/notify/messages.js');

const env = (k: string, d: string): string => process.env[k] ?? d;
const FIRMS = Number(env('PERF_SYNC_FIRMS', '5000'));
const FAN = Number(env('PERF_FAN_NOTICES', '2000'));
const OFFSET = Number(env('PERF_SYNC_OFFSET', '0'));
const t = () => performance.now();

const adminUrl = env('DATABASE_URL_ADMIN', '');
const syncUrl = env('DATABASE_URL_SYNC', '');
if (!adminUrl || !syncUrl) throw new Error('DATABASE_URL_ADMIN and DATABASE_URL_SYNC are required');

const log = pino({ level: 'silent' });
const pool = new pg.Pool({ connectionString: syncUrl, max: 8 });
const admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
const rowsOut: { phase: string; what: string; time: string; rate: string }[] = [];
const report = (phase: string, what: string, t0: number, n: number, unit: string) => {
  const s = (performance.now() - t0) / 1000;
  rowsOut.push({
    phase,
    what,
    time: s.toFixed(1) + ' s',
    rate: `${(n / s).toFixed(0)} ${unit}/s, ${((s / Math.max(n, 1)) * 1000).toFixed(1)} ms each`,
  });
  console.log(rowsOut.at(-1));
};

// ---- 1. derive --------------------------------------------------------------------------------------
let t0 = 0;
if (env('PERF_SKIP_DERIVE', '0') !== '1') {
  await admin.query(
    'TRUNCATE core.notify_firm_state, core.notify_seen, core.notify_global_state, core.notify_global_seen',
  );
  const deriver = new NotificationDeriver({ pool, log, deliveries: true });
  t0 = t();
  const first = await deriver.run();
  report(
    'notification derive',
    `first run (baseline of ${first.firms} stores)`,
    t0,
    first.firms,
    'stores',
  );
  t0 = t();
  const again = await deriver.run();
  report(
    'notification derive',
    `steady run (${again.firms} stores, ${again.created} new)`,
    t0,
    again.firms,
    'stores',
  );
}

// ---- 2. account sync --------------------------------------------------------------------------------
const today = istToday(new Date());
const shapes = devAccountData(today);
const source: AccountSource = {
  async rows(cardCode) {
    const k = Number(cardCode.slice(1)) % shapes.length;
    const base = shapes[k]!.rows;
    return { ...base, party: base.party.map((p) => ({ ...p, CardCode: cardCode })) };
  },
};
const { rows: ids } = await admin.query<{ id: string }>(
  'SELECT id FROM core.firm ORDER BY card_code OFFSET $1 LIMIT $2',
  [OFFSET, FIRMS],
);
const sync = new AccountSync({ pool, source, log, mode: 'full' });
t0 = t();
let ok = 0;
let failed = 0;
for (const { id } of ids) {
  if ((await sync.runFirm(id)) === 'ok') ok++;
  else failed++;
}
report(
  'account sync',
  `${ok} ok, ${failed} failed (full refresh each, one at a time)`,
  t0,
  ids.length,
  'stores',
);

// ---- 3. notification fan-out ------------------------------------------------------------------------
await admin.query(
  `UPDATE dealer.notification SET fanned_out = false
    WHERE id IN (SELECT id FROM dealer.notification ORDER BY created_at DESC LIMIT $1)`,
  [FAN],
);
await admin.query(`UPDATE dealer.notification SET created_at = now() WHERE NOT fanned_out`);
const sender = {
  channel: 'fcm' as const,
  send: async (targets: readonly unknown[]) => targets.map(() => ({ status: 'ok' as const })),
};
const fan = new NotificationMessages({
  pool,
  log,
  push: { app: sender as never },
  deliveries: true,
});
t0 = t();
let fanned = 0;
for (;;) {
  const n = await fan.fanOut();
  fanned += n;
  if (n === 0) break;
}
report('notification fan-out', `${fanned} notices -> message rows (push)`, t0, fanned, 'notices');
const msgs = await admin.query('SELECT count(*)::int AS n FROM core.notify_message');
console.log(`notify_message rows now: ${msgs.rows[0].n}`);

console.table(rowsOut);
await pool.end();
await admin.end();
