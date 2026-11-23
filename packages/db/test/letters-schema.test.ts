import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 401 letters (migration 045): a firm sees only the letters of its audience, through RLS.
let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let forA: string;
let forB: string;
let forAll: string;
const tag = Math.random().toString(36).slice(2, 8);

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

async function letter(code: string, all: boolean, firms: string[]): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.letter (code, kind, title, letter_date, published_at, audience_all, ready)
     VALUES ($1, 'policy', 'A policy letter', '2026-11-23', now(), $2, true) RETURNING id`,
    [code, all],
  );
  const id = r.rows[0]?.id ?? '';
  for (const f of firms)
    await seed.sync.query('INSERT INTO dealer.letter_firm (letter_id, firm_id) VALUES ($1, $2)', [
      id,
      f,
    ]);
  await seed.sync.query(
    `INSERT INTO dealer.letter_file (letter_id, ord, sha256, name, type, bytes, content, fetched_at)
     VALUES ($1, 0, $2, 'letter.pdf', 'pdf', 5, '\\x255044462d'::bytea, now())`,
    [id, 'a'.repeat(64)],
  );
  return id;
}

const ids = (c: pg.Client, sql: string) =>
  c.query<{ id: string }>(sql).then((r) => r.rows.map((x) => x.id).sort());

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  forA = await letter(`T-${tag}-A`, false, [firmA]);
  forB = await letter(`T-${tag}-B`, false, [firmB]);
  forAll = await letter(`T-${tag}-ALL`, true, []);
});

afterAll(async () => {
  await seed.sync.query('DELETE FROM dealer.letter WHERE code LIKE $1', [`T-${tag}-%`]);
  await api.end();
  await seed.close();
});

describe('letters schema (migration 045, Ruling 401)', () => {
  it("firm A never sees firm B's letter, its files or its audience rows", async () => {
    const mine = [forA, forAll].sort();
    expect(await asApi(firmA, (c) => ids(c, 'SELECT id FROM dealer.letter'))).toEqual(
      expect.arrayContaining(mine),
    );
    const seenA = await asApi(firmA, (c) => ids(c, 'SELECT id FROM dealer.letter'));
    expect(seenA).not.toContain(forB);
    const filesA = await asApi(firmA, (c) =>
      c
        .query<{ letter_id: string }>('SELECT letter_id FROM dealer.letter_file')
        .then((r) => r.rows.map((x) => x.letter_id)),
    );
    expect(filesA).not.toContain(forB);
    expect(filesA).toEqual(expect.arrayContaining(mine));
    const firmsA = await asApi(firmA, (c) =>
      c
        .query<{ firm_id: string }>('SELECT DISTINCT firm_id FROM dealer.letter_firm')
        .then((r) => r.rows.map((x) => x.firm_id)),
    );
    expect(firmsA).toEqual([firmA]);
    const seenB = await asApi(firmB, (c) => ids(c, 'SELECT id FROM dealer.letter'));
    expect(seenB).toContain(forB);
    expect(seenB).toContain(forAll);
    expect(seenB).not.toContain(forA);
  });

  it('without a firm key nothing is visible, not even a letter for every firm', async () => {
    expect(await asApi(null, (c) => ids(c, 'SELECT id FROM dealer.letter'))).toEqual([]);
    expect(await asApi(null, (c) => ids(c, 'SELECT id FROM dealer.letter_file'))).toEqual([]);
  });

  it('the api marks its own reads only, for letters it may see; it writes nothing else', async () => {
    await asApi(firmA, (c) =>
      c.query(
        'INSERT INTO dealer.letter_read (letter_id, firm_id, person_id) VALUES ($1, $2, $3)',
        [forA, firmA, personA],
      ),
    );
    await expect(
      asApi(firmA, (c) =>
        c.query(
          'INSERT INTO dealer.letter_read (letter_id, firm_id, person_id) VALUES ($1, $2, $3)',
          [forB, firmA, personA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          'INSERT INTO dealer.letter_read (letter_id, firm_id, person_id) VALUES ($1, $2, $3)',
          [forA, firmB, personA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    for (const sql of [
      `UPDATE dealer.letter SET title = 'x'`,
      `DELETE FROM dealer.letter`,
      `INSERT INTO dealer.letter_firm (letter_id, firm_id) VALUES ('${forB}', '${firmA}')`,
      `UPDATE dealer.letter_file SET name = 'x'`,
      `DELETE FROM dealer.letter_read`,
      `SELECT * FROM dealer.letter_sync_state`,
    ])
      await expect(
        asApi(firmA, (c) => c.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
  });

  it('notices and usage events accept the letter kinds', async () => {
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name)
         VALUES ($1, 'letter', $2, 'PL-1', 'A policy letter')`,
        [firmA, `letter:T-${tag}`],
      ),
    ).resolves.toBeDefined();
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key) VALUES ($1, 'letter', $2)`,
        [firmA, `letter:T2-${tag}`],
      ),
    ).rejects.toThrow(/check constraint/);
    await seed.sync.query('DELETE FROM dealer.notification WHERE event_key = $1', [
      `letter:T-${tag}`,
    ]);
    const kinds = await seed.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'`,
    );
    const defs = kinds.rows.map((r) => r.def).join('\n');
    expect(defs).toContain('letter_view');
    expect(defs).toContain('letter_download');
    expect(defs).toContain("'letter'::text");
    // migration 044's Wish List kinds stay (Ruling 400)
    for (const k of ['wishlist_add', 'wishlist_remove', 'save_for_later', 'move_to_cart'])
      expect(defs).toContain(k);
  });
});
