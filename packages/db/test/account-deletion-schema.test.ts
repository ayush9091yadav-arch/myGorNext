import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// "Delete my account" (migration 076, Rulings 501-510).
let seed: Seeder;
let auth: pg.Client;
let api: pg.Client;
let firm: string;

const FIRMS = JSON.stringify([{ cardCode: 'C00012', role: 'owner' }]);

async function request(person: string, ref: string, over: Record<string, unknown> = {}) {
  const r = await auth.query<{ id: string }>(
    `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms, source)
     VALUES ($1, $2, 'Partner One', '1234', $3::jsonb, $4) RETURNING id`,
    [person, ref, FIRMS, over['source'] ?? 'app'],
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  seed = await Seeder.open();
  auth = await connectAs('AUTH');
  api = await connectAs('API');
  firm = await seed.firm();
});

afterAll(async () => {
  await auth.end();
  await api.end();
  await seed.close();
});

describe('account deletion schema (migration 076)', () => {
  it('portal_auth inserts a request with the defaults the database owns', async () => {
    const p = await seed.person();
    const id = await request(p, `PU-${seed.run}-1`);
    const row = (await seed.sync.query('SELECT * FROM auth.deletion_request WHERE id = $1', [id]))
      .rows[0];
    expect(row).toMatchObject({
      status: 'requested',
      push_state: 'pending',
      push_tries: 0,
      cancel_requested_at: null,
      sc_name: null,
    });
  });

  it('only one open request per person; after a decision a new one may start', async () => {
    const p = await seed.person();
    const first = await request(p, `PU-${seed.run}-2`);
    await expect(request(p, `PU-${seed.run}-2`)).rejects.toMatchObject({ code: '23505' });
    await seed.sync.query(`UPDATE auth.deletion_request SET status = 'in_review' WHERE id = $1`, [
      first,
    ]);
    await expect(request(p, `PU-${seed.run}-2`)).rejects.toMatchObject({ code: '23505' });
    await seed.sync.query(
      `UPDATE auth.deletion_request SET status = 'rejected', partner_reason = 'No' WHERE id = $1`,
      [first],
    );
    await expect(request(p, `PU-${seed.run}-2`)).resolves.toBeTruthy();
  });

  it('a request Sales Connect refused for good is not open: the person may ask again', async () => {
    const p = await seed.person();
    const first = await request(p, `PU-${seed.run}-5`);
    await seed.sync.query(`UPDATE auth.deletion_request SET push_state = 'refused' WHERE id = $1`, [
      first,
    ]);
    await expect(request(p, `PU-${seed.run}-5`)).resolves.toBeTruthy();
    // and now that one is open again
    await expect(request(p, `PU-${seed.run}-5`)).rejects.toMatchObject({ code: '23505' });
  });

  it('a rejection carries a reason and nothing else does; sent carries its name', async () => {
    const p = await seed.person();
    const id = await request(p, `PU-${seed.run}-3`);
    await expect(
      seed.sync.query(`UPDATE auth.deletion_request SET status = 'rejected' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      seed.sync.query(`UPDATE auth.deletion_request SET partner_reason = 'x' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      seed.sync.query(`UPDATE auth.deletion_request SET push_state = 'sent' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('portal_auth may write the request and the cancel press, not the decision', async () => {
    const p = await seed.person();
    const id = await request(p, `PU-${seed.run}-4`);
    await auth.query(`UPDATE auth.deletion_request SET cancel_requested_at = now() WHERE id = $1`, [
      id,
    ]);
    await auth.query(`UPDATE auth.deletion_request SET notice_seen_at = now() WHERE id = $1`, [id]);
    for (const col of ['status', 'status_at', 'push_state', 'partner_reason', 'sc_name']) {
      await expect(
        auth.query(`UPDATE auth.deletion_request SET ${col} = ${col} WHERE id = $1`, [id]),
        col,
      ).rejects.toMatchObject({ code: '42501' });
    }
    await expect(
      auth.query(`DELETE FROM auth.deletion_request WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('the dealer API role cannot see the table', async () => {
    await expect(api.query('SELECT 1 FROM auth.deletion_request')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('a request needs a ref, a 4-digit mobile end and at most 10 firms', async () => {
    const p = await seed.person();
    await expect(request(p, '')).rejects.toMatchObject({ code: '23514' });
    await expect(
      auth.query(
        `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms, source)
         VALUES ($1, 'PU-x', 'N', '12345', '[]', 'app')`,
        [p],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      auth.query(
        `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms, source)
         VALUES ($1, 'PU-x', 'N', '1234', '{}', 'app')`,
        [p],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('an erased person never changes back or joins a firm', async () => {
    const p = await seed.person();
    await seed.sync.query(
      `UPDATE auth.person SET mobile = 'erased:' || id, display_name = 'Former user',
              status = 'blocked', email = NULL, erased_at = now(), version = version + 1
        WHERE id = $1`,
      [p],
    );
    for (const sql of [
      `UPDATE auth.person SET erased_at = NULL, version = version + 1 WHERE id = $1`,
      `UPDATE auth.person SET status = 'active', version = version + 1 WHERE id = $1`,
      `UPDATE auth.person SET mobile = '+9100000000000', version = version + 1 WHERE id = $1`,
      `UPDATE auth.person SET display_name = 'Back', version = version + 1 WHERE id = $1`,
      `UPDATE auth.person SET email = 'a@b.in', version = version + 1 WHERE id = $1`,
    ])
      await expect(seed.sync.query(sql, [p]), sql).rejects.toMatchObject({ code: '23514' });
    await expect(
      seed.sync.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, 'owner', 'active')`,
        [p, firm],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    // other columns (a version bump, the last login) still move
    await seed.sync.query(`UPDATE auth.person SET version = version + 1 WHERE id = $1`, [p]);
  });

  it("erase_login_data removes one person's sign-in history and queue, only for the worker", async () => {
    const p = await seed.person();
    const other = await seed.person();
    const mobile = seed.mobile();
    const keep = seed.mobile();
    const admin = seed.admin;
    await admin.query(
      `INSERT INTO otp.request_log (mobile, ip_key, net_key, trusted, real)
       VALUES ($1, 'ip', 'net', false, true), ($2, 'ip', 'net', false, true)`,
      [mobile, keep],
    );
    await admin.query(
      `INSERT INTO otp.fail_log (mobile, trusted) VALUES ($1, false), ($2, false)`,
      [mobile, keep],
    );
    await admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until, trusted)
       VALUES ($1, now() + interval '1 hour', false), ($2, now() + interval '1 hour', false)`,
      [mobile, keep],
    );
    await admin.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params)
       VALUES ('login_alert', $1, '{}'), ('login_alert', $2, '{}')`,
      [p, other],
    );
    await expect(
      auth.query('SELECT auth.erase_login_data($1, $2)', [p, mobile]),
    ).rejects.toMatchObject({ code: '42501' });
    await seed.sync.query('SELECT auth.erase_login_data($1, $2)', [p, mobile]);
    for (const t of ['request_log', 'fail_log', 'number_lock']) {
      const r = await admin.query(`SELECT mobile FROM otp.${t} WHERE mobile = ANY($1)`, [
        [mobile, keep],
      ]);
      expect(
        r.rows.map((x: { mobile: string }) => x.mobile),
        t,
      ).toEqual([keep]);
    }
    const q = await admin.query(
      'SELECT person_id FROM auth.message_outbox WHERE person_id = ANY($1)',
      [[p, other]],
    );
    expect(q.rows).toEqual([{ person_id: other }]);
    await admin.query('DELETE FROM auth.message_outbox WHERE person_id = ANY($1)', [[p, other]]);
    await admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [keep]);
    await admin.query('DELETE FROM otp.fail_log WHERE mobile = $1', [keep]);
    await admin.query('DELETE FROM otp.number_lock WHERE mobile = $1', [keep]);
  });

  it('schema.ts mirrors the table and the new person column', async () => {
    for (const t of [schema.deletionRequest, schema.person]) {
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

describe('the erase reaches every copy of the number (migration 077, review M2)', () => {
  it('moves a STOP to the hashed list and deletes the keyword time and quarantined events', async () => {
    const p = await seed.person();
    const num = () => `+9177${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const mobile = num();
    const keep = num();
    const ref = `PU-${seed.run}-77`;
    const admin = seed.admin;
    await auth.query(`SELECT core.record_wa_keyword($1, true, now() - interval '1 minute')`, [
      mobile,
    ]);
    await auth.query(`SELECT core.record_wa_keyword($1, true, now() - interval '1 minute')`, [
      keep,
    ]);
    await admin.query(
      `INSERT INTO provisioning.quarantine (event_id, reason, body)
       VALUES ('e77a', 'seq_gap', $1), ('e77b', 'seq_gap', $2), ('e77c', 'seq_gap', $3)`,
      [
        { type: 'user.upsert', personRef: ref, mobile: keep },
        { type: 'user.upsert', personRef: 'PU-other', mobile },
        { type: 'user.upsert', personRef: 'PU-keep', mobile: keep },
      ],
    );
    const stopped = async (m: string) =>
      (await seed.sync.query<{ v: boolean }>('SELECT core.wa_stopped($1) AS v', [m])).rows[0]!.v;
    expect(await stopped(mobile)).toBe(true);

    await seed.sync.query('SELECT auth.erase_login_data($1, $2, $3)', [p, mobile, ref]);

    const plain = await admin.query('SELECT mobile FROM core.wa_stop WHERE mobile = ANY($1)', [
      [mobile, keep],
    ]);
    expect(plain.rows).toEqual([{ mobile: keep }]);
    const seen = await admin.query(
      'SELECT mobile FROM core.wa_keyword_seen WHERE mobile = ANY($1)',
      [[mobile, keep]],
    );
    expect(seen.rows).toEqual([{ mobile: keep }]);
    const hashed = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM core.wa_stop_erased',
    );
    expect(hashed.rows[0]!.n).toBeGreaterThan(0);
    const q = await admin.query(
      `SELECT event_id FROM provisioning.quarantine WHERE event_id LIKE 'e77%' ORDER BY 1`,
    );
    expect(q.rows).toEqual([{ event_id: 'e77c' }]);
    // the opt-out still holds for the number, and a START lifts it
    expect(await stopped(mobile)).toBe(true);
    expect(await stopped(keep)).toBe(true);
    expect(await stopped(num())).toBe(false);
    await auth.query('SELECT core.record_wa_keyword($1, false, now())', [mobile]);
    expect(await stopped(mobile)).toBe(false);
    await admin.query(`DELETE FROM provisioning.quarantine WHERE event_id LIKE 'e77%'`);
    await admin.query('DELETE FROM core.wa_stop WHERE mobile = $1', [keep]);
    await admin.query('DELETE FROM core.wa_stop_erased');
    await admin.query('DELETE FROM core.wa_keyword_seen WHERE mobile = ANY($1)', [[mobile, keep]]);
  });

  it('only the worker may erase or ask the STOP check; nobody may compute a number key', async () => {
    const r = await seed.admin.query<{ r: string; f: string; ok: boolean }>(
      `SELECT r, f, has_function_privilege(r, f, 'EXECUTE') AS ok
         FROM unnest(ARRAY['portal_api', 'portal_auth', 'portal_sync']) r,
              unnest(ARRAY['auth.erase_login_data(uuid, text, text)', 'core.wa_stopped(text)',
                           'core.wa_number_hmac(text)']) f
        ORDER BY 1, 2`,
    );
    const allowed = r.rows.filter((x) => x.ok).map((x) => `${x.r} ${x.f}`);
    expect(allowed).toEqual([
      'portal_sync auth.erase_login_data(uuid, text, text)',
      'portal_sync core.wa_stopped(text)',
    ]);
    await expect(api.query('SELECT * FROM core.wa_stop_erased')).rejects.toThrow(/permission/);
  });
});
