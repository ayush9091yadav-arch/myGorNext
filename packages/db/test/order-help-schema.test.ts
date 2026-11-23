import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// "Help with this order" (migration 049, Ruling 405).
const TABLES = ['order_issue', 'order_issue_photo', 'order_issue_reply'] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;
let orderA: string;
let orderB: string;
let issueA: string;
let issueB: string;

async function asApi<T>(firm: string | null, fn: (c: pg.Client) => Promise<T>, commit = false) {
  await api.query('BEGIN');
  try {
    if (firm !== null) await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    const out = await fn(api);
    await api.query(commit ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

async function order(firm: string, person: string, h: string): Promise<string> {
  return asApi(
    firm,
    async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
           line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
         VALUES ($1, $2, 'owner', $3, 1, 1, '100.00', 'Main', ARRAY['Shop'], false) RETURNING id`,
        [firm, person, h.repeat(64).slice(0, 64)],
      );
      return r.rows[0]!.id;
    },
    true,
  );
}

async function issue(firm: string, person: string, orderId: string): Promise<string> {
  return asApi(
    firm,
    async (c) => {
      // the API cannot RETURN the id it does not read... it reads id (column grant), so it can.
      const r = await c.query<{ id: string }>(
        `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type, body, photo_count)
         VALUES ($1, $2, $3, 'owner', 'damaged_item', 'Box torn', 1) RETURNING id`,
        [orderId, firm, person],
      );
      const id = r.rows[0]!.id;
      await c.query(
        `INSERT INTO dealer.order_issue_photo (issue_id, firm_id, n, content_type, bytes)
         VALUES ($1, $2, 1, 'image/jpeg', $3)`,
        [id, firm, JPEG],
      );
      return id;
    },
    true,
  );
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  await seed.membership(personA, firmA);
  await seed.membership(personB, firmB);
  orderA = await order(firmA, personA, 'a');
  orderB = await order(firmB, personB, 'b');
  issueA = await issue(firmA, personA, orderA);
  issueB = await issue(firmB, personB, orderB);
  await seed.sync.query(
    `INSERT INTO dealer.order_issue_reply (issue_id, firm_id, sc_id, body, at)
     VALUES ($1, $2, 'c1', 'We are sending a replacement', now()), ($3, $4, 'c1', 'Done', now())`,
    [issueA, firmA, issueB, firmB],
  );
});

afterAll(async () => {
  await api.end();
  await seed.close();
});

describe('order help schema (migration 049, Ruling 405)', () => {
  it('every table is forced RLS: a firm reads its own rows only, none without a firm', async () => {
    const r = await seed.admin.query<{ relname: string; on: boolean; forced: boolean }>(
      `SELECT relname, relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class
        WHERE relnamespace = 'dealer'::regnamespace AND relname = ANY($1)`,
      [TABLES],
    );
    expect(r.rows).toHaveLength(3);
    for (const t of r.rows) expect([t.on, t.forced], t.relname).toEqual([true, true]);
    const seen = await asApi(firmA, async (c) => ({
      issues: (await c.query<{ id: string }>('SELECT id FROM dealer.order_issue')).rows.map(
        (x) => x.id,
      ),
      replies: (
        await c.query<{ issue_id: string }>('SELECT issue_id FROM dealer.order_issue_reply')
      ).rows.map((x) => x.issue_id),
    }));
    expect(seen).toEqual({ issues: [issueA], replies: [issueA] });
    expect(
      await asApi(null, async (c) => (await c.query('SELECT id FROM dealer.order_issue')).rowCount),
    ).toBe(0);
  });

  it('the API cannot raise an issue on another firm’s order, nor under another firm', async () => {
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type)
           VALUES ($1, $2, $3, 'owner', 'other')`,
          [orderB, firmA, personA],
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type)
           VALUES ($1, $2, $3, 'owner', 'other')`,
          [orderB, firmB, personA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('the API never reads photos back, never sets status or push columns, never writes replies', async () => {
    await expect(
      asApi(firmA, (c) => c.query('SELECT bytes FROM dealer.order_issue_photo')),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApi(firmA, (c) => c.query(`UPDATE dealer.order_issue SET status = 'closed'`)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type, status)
           VALUES ($1, $2, $3, 'owner', 'other', 'closed')`,
          [orderA, firmA, personA],
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApi(firmA, (c) => c.query('SELECT push_tries, sc_name FROM dealer.order_issue')),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.order_issue_reply (issue_id, firm_id, sc_id, body, at)
           VALUES ($1, $2, 'x', 'forged', now())`,
          [issueA, firmA],
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('grants are exactly as designed', async () => {
    const r = await seed.admin.query<{ role: string; t: string; priv: string; ok: boolean }>(
      `SELECT r AS role, t, p AS priv, has_table_privilege(r, 'dealer.' || t, p) AS ok
         FROM unnest(ARRAY['portal_api','portal_sync','portal_auth']) r,
              unnest($1::text[]) t, unnest($2::text[]) p`,
      [TABLES, PRIVS],
    );
    const want: Record<string, string[]> = {
      // column grants (SELECT, INSERT) on order_issue are not table privileges
      'portal_api order_issue': [],
      'portal_sync order_issue': ['SELECT', 'DELETE'],
      'portal_api order_issue_photo': ['INSERT'],
      'portal_sync order_issue_photo': ['SELECT', 'DELETE'],
      'portal_api order_issue_reply': ['SELECT'],
      'portal_sync order_issue_reply': ['SELECT', 'INSERT', 'DELETE'],
    };
    for (const row of r.rows)
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(
        (want[`${row.role} ${row.t}`] ?? []).includes(row.priv),
      );
  });

  it('checks: types, roles, note length, photo count and type, a sent push has a name', async () => {
    const bad = [
      [`UPDATE dealer.order_issue SET status = 'resolved' WHERE id = $1`, [issueA]],
      [`UPDATE dealer.order_issue SET push_state = 'sent' WHERE id = $1`, [issueA]],
      [
        `INSERT INTO dealer.order_issue_photo (issue_id, firm_id, n, content_type, bytes)
         VALUES ($1, $2, 2, 'image/gif', '\\x47')`,
        [issueA, firmA],
      ],
      [
        `INSERT INTO dealer.order_issue_photo (issue_id, firm_id, n, content_type, bytes)
         VALUES ($1, $2, 5, 'image/jpeg', '\\xffd8ff')`,
        [issueA, firmA],
      ],
    ] as const;
    for (const [sql, args] of bad)
      await expect(seed.admin.query(sql, [...args]), sql).rejects.toThrow(/check constraint/);
    for (const [col, val] of [
      ['type', 'return'],
      ['role', 'viewer'],
      ['body', ''],
      ['photo_count', '5'],
    ])
      await expect(
        asApi(firmA, (c) =>
          c.query(
            `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type, ${col === 'type' || col === 'role' ? 'body' : col})
             VALUES ($1, $2, $3, ${col === 'role' ? `'viewer'` : `'owner'`}, ${col === 'type' ? `'return'` : `'other'`}, $4)`,
            [orderA, firmA, personA, col === 'type' || col === 'role' ? 'ok' : val],
          ),
        ),
        col,
      ).rejects.toThrow(/check constraint/);
  });

  it('an issue notice names the order and the event; the kinds stay exact', async () => {
    const s = seed.sync;
    await s.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_id, issue_event)
       VALUES ($1, 'issue', $2, $3, $4, 'reply')`,
      [firmA, `issue:${issueA}:c1`, orderA, issueA],
    );
    const bad: [string, unknown[]][] = [
      // an issue notice without its issue
      [
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_event)
         VALUES ($1, 'issue', 'issue:bad1', $2, 'reply')`,
        [firmA, orderA],
      ],
      // an issue notice with an order state
      [
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state, issue_id, issue_event)
         VALUES ($1, 'issue', 'issue:bad2', $2, 'received', $3, 'reply')`,
        [firmA, orderA, issueA],
      ],
      // an order notice that carries an issue
      [
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state, issue_id)
         VALUES ($1, 'order', 'order:bad3', $2, 'received', $3)`,
        [firmA, orderA, issueA],
      ],
      // an unknown event
      [
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_id, issue_event)
         VALUES ($1, 'issue', 'issue:bad4', $2, $3, 'seen')`,
        [firmA, orderA, issueA],
      ],
    ];
    for (const [sql, args] of bad)
      await expect(s.query(sql, args), sql).rejects.toThrow(/check constraint/);
  });

  it('deleting an order removes its issues, photos, replies and notices', async () => {
    const o = await order(firmA, personA, 'c');
    const i = await issue(firmA, personA, o);
    await seed.sync.query(
      `INSERT INTO dealer.order_issue_reply (issue_id, firm_id, sc_id, body, at) VALUES ($1, $2, 'c9', 'x', now())`,
      [i, firmA],
    );
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_id, issue_event)
       VALUES ($1, 'issue', $2, $3, $4, 'closed')`,
      [firmA, `issue:${i}:closed`, o, i],
    );
    await seed.sync.query('DELETE FROM dealer.order_request WHERE id = $1', [o]);
    const left = await seed.admin.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM dealer.order_issue WHERE id = $1)
            + (SELECT count(*) FROM dealer.order_issue_photo WHERE issue_id = $1)
            + (SELECT count(*) FROM dealer.order_issue_reply WHERE issue_id = $1)
            + (SELECT count(*) FROM dealer.notification WHERE issue_id = $1) AS n`,
      [i],
    );
    expect(Number(left.rows[0]!.n)).toBe(0);
  });

  it('issue_raised is a usage kind now', async () => {
    const r = await seed.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'analytics.event'::regclass AND conname = 'event_kind_check'`,
    );
    expect(r.rows[0]?.def).toContain('issue_raised');
    expect(r.rows[0]?.def).toContain('order_placed');
  });

  it('schema.ts mirrors the tables', async () => {
    for (const t of [
      schema.orderIssue,
      schema.orderIssuePhoto,
      schema.orderIssueReply,
      schema.notification,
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
