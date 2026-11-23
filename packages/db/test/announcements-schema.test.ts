import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { USAGE_EVENT_KINDS } from '@mygronext/shared';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 411: the announcement bar (migration 052). Content in catalogue, audience and the × per
// firm under forced RLS; another firm's announcement is invisible to the database itself.
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let forAll: string;
let forA: string;
const tag = `T${Date.now().toString(36)}`;

async function asApi<T>(dealerId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return await fn(api);
  } finally {
    await api.query('ROLLBACK');
  }
}

const insert = async (code: string, over: Record<string, unknown> = {}): Promise<string> => {
  const v = {
    text: 'Surat branch: orders after 6 PM are processed next working day',
    priority: 'normal',
    link_target: null,
    link_ref: null,
    valid_from: '2026-11-30',
    valid_till: '2026-12-07',
    audience_all: true,
    ...over,
  };
  const r = await seed.admin.query<{ id: string }>(
    `INSERT INTO catalogue.announcement (code, text, priority, link_target, link_ref, valid_from,
       valid_till, published_at, audience_all)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8) RETURNING id`,
    [
      code,
      v.text,
      v.priority,
      v.link_target,
      v.link_ref,
      v.valid_from,
      v.valid_till,
      v.audience_all,
    ],
  );
  return r.rows[0]!.id;
};

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  await seed.membership(personA, firmA);
  forAll = await insert(`${tag}-ALL`);
  forA = await insert(`${tag}-A`, { audience_all: false, priority: 'urgent' });
  await seed.admin.query(
    'INSERT INTO dealer.announcement_firm (announcement_id, firm_id) VALUES ($1, $2)',
    [forA, firmA],
  );
});

afterAll(async () => {
  await seed.admin.query('DELETE FROM catalogue.announcement WHERE code LIKE $1', [`${tag}-%`]);
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

describe('announcements schema (migration 052, Ruling 411)', () => {
  it('every table is forced-RLS', async () => {
    for (const t of [
      'catalogue.announcement',
      'dealer.announcement_firm',
      'dealer.announcement_dismissal',
    ]) {
      const meta = await seed.admin.query<{ r: boolean; f: boolean }>(
        `SELECT relrowsecurity AS r, relforcerowsecurity AS f FROM pg_class WHERE oid = $1::regclass`,
        [t],
      );
      expect(meta.rows[0], t).toEqual({ r: true, f: true });
    }
  });

  it("a firm sees the all-firm one and its own; never another firm's; no key sees nothing", async () => {
    const codes = (firm: string | null) =>
      asApi(firm, async (c) =>
        (
          await c.query<{ code: string }>(
            'SELECT code FROM catalogue.announcement WHERE code LIKE $1 ORDER BY code',
            [`${tag}-%`],
          )
        ).rows.map((r) => r.code),
      );
    expect(await codes(firmA)).toEqual([`${tag}-A`, `${tag}-ALL`]);
    expect(await codes(firmB)).toEqual([`${tag}-ALL`]);
    expect(await codes(null)).toEqual([]);
  });

  it('grants: the API reads and inserts its own dismissals; the sync writes content, purges dismissals', async () => {
    const want: Record<string, { api: string[]; sync: string[] }> = {
      'catalogue.announcement': { api: ['SELECT'], sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
      'dealer.announcement_firm': {
        api: ['SELECT'],
        sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      'dealer.announcement_dismissal': { api: ['SELECT'], sync: ['SELECT', 'DELETE'] },
    };
    for (const [t, w] of Object.entries(want)) {
      const r = await seed.admin.query<{ p: string; api: boolean; sync: boolean; auth: boolean }>(
        `SELECT p, has_table_privilege('portal_api', $1, p) AS api,
                has_table_privilege('portal_sync', $1, p) AS sync,
                has_table_privilege('portal_auth', $1, p) AS auth
           FROM unnest($2::text[]) p`,
        [t, PRIVS],
      );
      for (const row of r.rows) {
        expect(row.api, `${t} api ${row.p}`).toBe(w.api.includes(row.p));
        expect(row.sync, `${t} sync ${row.p}`).toBe(w.sync.includes(row.p));
        expect(row.auth, `${t} auth ${row.p}`).toBe(false);
      }
    }
    // INSERT on dismissals is a column grant (no dismissed_at from the API).
    const col = await seed.admin.query<{ ok: boolean }>(
      `SELECT has_column_privilege('portal_api', 'dealer.announcement_dismissal', 'person_id', 'INSERT')
          AND NOT has_column_privilege('portal_api', 'dealer.announcement_dismissal', 'dismissed_at', 'INSERT') AS ok`,
    );
    expect(col.rows[0]?.ok).toBe(true);
  });

  it('a dismissal is per person within the firm, for a visible announcement; another firm cannot write one', async () => {
    const DISMISS = `INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id)
      VALUES ($1, $2, $3)`;
    await asApi(firmA, async (c) => {
      await c.query(DISMISS, [forAll, firmA, personA]);
      const seen = await c.query('SELECT 1 FROM dealer.announcement_dismissal');
      expect(seen.rowCount).toBe(1);
    });
    await expect(asApi(firmA, (c) => c.query(DISMISS, [forAll, firmB, personA]))).rejects.toThrow(
      /row-level security/,
    );
  });

  it('withdrawn (deleted) takes its audience and dismissals with it', async () => {
    const id = await insert(`${tag}-GONE`, { audience_all: false });
    await seed.admin.query(
      'INSERT INTO dealer.announcement_firm (announcement_id, firm_id) VALUES ($1, $2)',
      [id, firmA],
    );
    await seed.admin.query(
      'INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id) VALUES ($1, $2, $3)',
      [id, firmA, personA],
    );
    await seed.admin.query('DELETE FROM catalogue.announcement WHERE id = $1', [id]);
    for (const t of ['dealer.announcement_firm', 'dealer.announcement_dismissal']) {
      const r = await seed.admin.query(`SELECT 1 FROM ${t} WHERE announcement_id = $1`, [id]);
      expect(r.rowCount, t).toBe(0);
    }
  });

  it('checks: 140 characters, priority, at most 30 days, link target and ref agree', async () => {
    const bad: Record<string, unknown>[] = [
      { text: 'x'.repeat(141) },
      { text: '' },
      { priority: 'high' },
      { valid_from: '2026-11-01', valid_till: '2026-12-02' },
      { valid_from: '2026-12-02', valid_till: '2026-12-01' },
      { link_target: 'web', link_ref: 'x' },
      { link_target: 'product', link_ref: null },
      { link_target: 'orders', link_ref: 'x' },
      { link_target: null, link_ref: 'x' },
    ];
    let n = 0;
    for (const over of bad) {
      n += 1;
      await expect(insert(`${tag}-BAD${n}`, over), JSON.stringify(over)).rejects.toThrow(
        /check constraint/,
      );
    }
    const ok = await insert(`${tag}-OK`, {
      valid_from: '2026-11-01',
      valid_till: '2026-12-01',
      link_target: 'help',
      link_ref: 'report',
    });
    expect(ok).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('the usage kinds and subject are accepted by analytics.event', async () => {
    for (const k of ['announcement_view', 'announcement_dismiss'])
      expect(USAGE_EVENT_KINDS).toContain(k);
    for (const k of USAGE_EVENT_KINDS) {
      await seed.admin.query('BEGIN');
      try {
        await seed.admin.query(
          `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES ($1, $2, 'web', $3)`,
          [firmA, personA, k],
        );
      } finally {
        await seed.admin.query('ROLLBACK');
      }
    }
    await seed.admin.query('BEGIN');
    try {
      await seed.admin.query(
        `INSERT INTO analytics.event (firm_id, person_id, client, kind, subject_type, subject_id)
         VALUES ($1, $2, 'web', 'announcement_view', 'announcement', $3)`,
        [firmA, personA, forAll],
      );
    } finally {
      await seed.admin.query('ROLLBACK');
    }
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [
      schema.catalogueAnnouncement,
      schema.announcementFirm,
      schema.announcementDismissal,
      schema.catalogueAnnouncementSyncState,
    ]) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema ?? 'public', cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});
