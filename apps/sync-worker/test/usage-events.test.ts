import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runAdmin } from '../src/cli/admin.js';
import { createLogger } from '../src/logger.js';
import {
  csvCell,
  exportUsageCsv,
  purgeOldUsageEvents,
  USAGE_CSV_COLUMNS,
} from '../src/usage/usage.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 398: usage events retention and the owner's CSV export, as portal_sync.
const NOW = new Date('2026-11-23T06:30:00.000Z');
const DAY = 86_400_000;
let sync: pg.Pool;
let admin: pg.Pool;
let api: pg.Pool;
let release: () => Promise<void>;
let dir: string;
const firmId = randomUUID();
const personId = randomUUID();
const tag = randomUUID().slice(0, 6);

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_usage');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  api = new pg.Pool({ connectionString: db.urls.API, max: 1 });
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active)
     VALUES ($1, $2, 'Synthetic Traders', 'g', true)`,
    [firmId, `UE-${tag}`],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'P', 'active')`,
    [personId, `+9100${Date.now() % 1e8}`],
  );
  dir = await mkdtemp(join(tmpdir(), 'usage-export-'));
});
afterAll(async () => {
  await admin.query('DELETE FROM analytics.event WHERE firm_id = $1', [firmId]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personId]);
  await sync.query('DELETE FROM core.firm WHERE id = $1', [firmId]);
  await Promise.all([sync.end(), admin.end(), api.end()]);
  await rm(dir, { recursive: true, force: true });
  await release();
});
beforeEach(async () => {
  await admin.query('DELETE FROM analytics.event');
});

/** An event as the API writes it (portal_api may only INSERT). */
async function ev(daysAgo: number, kind = 'search', props: Record<string, unknown> = {}) {
  await api.query(
    `INSERT INTO analytics.event (occurred_at, firm_id, person_id, client, kind, props)
     VALUES ($1, $2, $3, 'app', $4, $5)`,
    [new Date(NOW.getTime() - daysAgo * DAY), firmId, personId, kind, props],
  );
}
const count = async () =>
  Number((await admin.query('SELECT count(*) AS n FROM analytics.event')).rows[0]?.n);

describe('usage events retention (Ruling 398)', () => {
  it('deletes events older than the months set, as portal_sync, in slices', async () => {
    await ev(735); // over 24 months
    await ev(740);
    await ev(700);
    await ev(1);
    expect(await purgeOldUsageEvents(sync, 24, NOW, 1)).toBe(2);
    expect(await count()).toBe(2);
    expect(await purgeOldUsageEvents(sync, 1, NOW)).toBe(1);
    expect(await count()).toBe(1);
  });
});

describe('usage events CSV export (Ruling 398)', () => {
  it('writes the last N days, mode 600, Excel-safe, with firm code and name', async () => {
    await ev(2, 'search', { q: '=cmd|calc', results: 0, fix: 'none', exact: false });
    await ev(3, 'cart_add', { units: 2 });
    await ev(40, 'login');
    const out = join(dir, 'events.csv');
    await writeFile(out, 'old', { mode: 0o644 }); // an existing file is made 600 too
    expect(await exportUsageCsv(sync, 30, out, NOW)).toBe(2);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    const text = await readFile(out, 'utf8');
    const lines = text
      .replace(/^\uFEFF/u, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe(USAGE_CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`UE-${tag},Synthetic Traders,${personId},app,cart_add`);
    expect(lines[2]).toContain(`'=cmd|calc,0`);
    expect(text).not.toMatch(/price|stock|cost/i);
  });

  it('pages through more rows than one read', async () => {
    for (let i = 0; i < 30; i++) await ev(1 + i / 1000, 'login');
    const out = join(dir, 'many.csv');
    expect(await exportUsageCsv(sync, 30, out, NOW)).toBe(30);
  });

  it('admin usage:export writes the file and audits the count; bad arguments are usage errors', async () => {
    await ev(1, 'login');
    const out = join(dir, 'cli.csv');
    const lines: string[] = [];
    const deps = {
      db: sync,
      sap: { query: async () => [] },
      log: createLogger({ write: (s: string) => void lines.push(s) }, 'info'),
      now: () => NOW,
      stderr: () => undefined,
    };
    expect(await runAdmin(['usage:export', '--days', '7', '--out', out], deps)).toBe(0);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    const a = await admin.query(
      `SELECT detail FROM audit.event WHERE action = 'admin.usage_export' ORDER BY id DESC LIMIT 1`,
    );
    expect(a.rows[0]?.detail).toEqual({ days: 7, rows: 1 });
    expect(await runAdmin(['usage:export', '--days', '0', '--out', out], deps)).toBe(2);
    expect(await runAdmin(['usage:export', '--days', '7'], deps)).toBe(2);
  });

  it('csv cells: quotes and formula guards', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "x"')).toBe('"say ""x"""');
    expect(csvCell('+91')).toBe("'+91");
    expect(csvCell(null)).toBe('');
  });
});
