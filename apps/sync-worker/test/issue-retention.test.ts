import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgeResolvedIssues } from '../src/issues/retention.js';
import { useIsolatedDatabase } from './helpers/db.js';

const NOW = new Date('2026-11-22T00:00:00.000Z');
const DAY = 86_400_000;
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const firmId = randomUUID();
const personId = randomUUID();
const tag = randomUUID().slice(0, 6);

beforeAll(async () => {
  const db = await useIsolatedDatabase('issue_retention');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', true)`,
    [firmId, `RT-${tag}`],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'P', 'active')`,
    [personId, `+9100${Date.now() % 1e8}`],
  );
});
afterAll(async () => {
  await admin.query('DELETE FROM dealer.partner_issue WHERE firm_id = $1', [firmId]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personId]);
  await sync.query('DELETE FROM core.firm WHERE id = $1', [firmId]);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('DELETE FROM dealer.partner_issue');
});

async function report(status: string, statusDaysAgo: number): Promise<string> {
  const at = new Date(NOW.getTime() - statusDaysAgo * DAY);
  const r = await admin.query<{ id: string }>(
    `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body, status, created_at, status_at)
     VALUES ($1, $2, 'owner', 'other', 'Something is not right here.', $3, $4, $4) RETURNING id`,
    [firmId, personId, status, at],
  );
  return r.rows[0]!.id;
}
const left = async () =>
  (await admin.query<{ id: string }>('SELECT id FROM dealer.partner_issue ORDER BY id')).rows
    .map((r) => r.id)
    .sort();

describe('partner report retention (Ruling 157)', () => {
  it('deletes resolved reports older than the period, as portal_sync', async () => {
    const old = await report('resolved', 731);
    const recent = await report('resolved', 729);
    expect(await purgeResolvedIssues(sync, 730, NOW)).toBe(1);
    expect(await left()).toEqual([recent]);
    expect(await left()).not.toContain(old);
  });

  it('never deletes an open or in-progress report, however old', async () => {
    const open = await report('open', 2000);
    const working = await report('in_progress', 2000);
    expect(await purgeResolvedIssues(sync, 30, NOW)).toBe(0);
    expect(await left()).toEqual([open, working].sort());
  });

  it('refuses a period under 30 days', async () => {
    await expect(purgeResolvedIssues(sync, 7, NOW)).rejects.toThrow(/30/);
  });
});
