import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgeFirmData } from '../src/account/sync.js';
import { runAdmin, type AdminSap, FIRM_SQL } from '../src/cli/admin.js';
import { createLogger } from '../src/logger.js';
import {
  addReport,
  fillFirm,
  firmRowCounts,
  PURGED_TABLES,
  reportCount,
} from './helpers/account-data.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

let auth: pg.Pool;
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let lines: string[] = [];
let errOut: string[] = [];
let stdOut: string[] = [];
const CDN = 'https://cdn.gronext.example';
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

/** SAP stand-in: records every query, never connects anywhere. */
class FakeSap implements AdminSap {
  readonly calls: { text: string; params: Record<string, unknown> }[] = [];
  constructor(private readonly rows: Record<string, { GroupCode: number; CardName: string }>) {}
  async query<T>(text: string, params: Record<string, string | number | Date> = {}): Promise<T[]> {
    this.calls.push({ text, params });
    const r = this.rows[String(params['c'])];
    return (r ? [{ CardCode: params['c'], ...r }] : []) as T[];
  }
}

const NOW = new Date('2026-11-18T08:00:00.000Z');
const run = (argv: string[], sap: AdminSap = new FakeSap({})) =>
  runAdmin(argv, {
    db: sync,
    sap,
    log,
    now: () => NOW,
    stderr: (t) => void errOut.push(t),
    stdout: (t) => void stdOut.push(t),
    slides: { cdnOrigin: CDN, pilotReadOnly: true },
  });

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_admin');
  release = db.release;
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 1 });
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
});

afterAll(async () => {
  await Promise.all([auth.end(), sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  await admin.query(
    `TRUNCATE audit.event, provisioning.membership_block, provisioning.admin_block, otp.request_log,
       otp.challenge, otp.number_lock, otp.burnt_code`,
  );
  await admin.query('DELETE FROM content.login_slide');
  await admin.query('DELETE FROM content.home_banner');
  await admin.query('DELETE FROM content.brand_art');
  await admin.query('UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL');
  lines = [];
  errOut = [];
  stdOut = [];
});

async function audits(action: string) {
  const r = await admin.query<{ detail: Record<string, unknown>; at: Date }>(
    'SELECT detail, at FROM audit.event WHERE action = $1 ORDER BY id',
    [action],
  );
  return r.rows;
}
async function firmRow(cardCode: string) {
  const r = await admin.query<{ id: string; name: string; group_key: string; active: boolean }>(
    'SELECT id, name, group_key, active FROM core.firm WHERE card_code = $1',
    [cardCode],
  );
  return r.rows[0];
}
async function personRow(id: string) {
  const r = await admin.query<{ status: string; version: number }>(
    'SELECT status, version FROM auth.person WHERE id = $1',
    [id],
  );
  return r.rows[0];
}
const code = () => `C-T-${randomUUID().slice(0, 8)}`;

describe('firm:activate', () => {
  it('reads the firm from SAP (one guarded SELECT) and activates it', async () => {
    const c = code();
    const sap = new FakeSap({ [c]: { GroupCode: 101, CardName: 'Shree Traders' } });
    expect(await run(['firm:activate', c, '--group', 'grp-a'], sap)).toBe(0);
    expect(sap.calls).toEqual([{ text: FIRM_SQL, params: { c } }]);
    expect(FIRM_SQL).toBe(
      `SELECT T0."CardCode", T0."CardName", T0."GroupCode" FROM OCRD T0 WHERE T0."CardCode" = @c AND T0."CardType" = 'C'`,
    );
    expect(await firmRow(c)).toMatchObject({
      name: 'Shree Traders',
      group_key: 'grp-a',
      active: true,
    });
    const a = await audits('admin.firm_activate');
    expect(a).toHaveLength(1);
    expect(a[0]?.detail).toMatchObject({ cardCode: c, groupKey: 'grp-a', sapGroup: 101 });
    expect(a[0]?.at.toISOString()).toBe(NOW.toISOString());
  });

  it('re-activates an existing, deactivated firm and refreshes its name', async () => {
    const c = code();
    await seed.firm({ cardCode: c, active: false });
    const sap = new FakeSap({ [c]: { GroupCode: 101, CardName: 'New Name' } });
    expect(await run(['firm:activate', c, '--group', 'g-test'], sap)).toBe(0);
    expect(await firmRow(c)).toMatchObject({ name: 'New Name', active: true });
  });

  it('refuses internal groups 109 and 110, from SAP or as --group', async () => {
    for (const g of [109, 110]) {
      const c = code();
      const sap = new FakeSap({ [c]: { GroupCode: g, CardName: 'Internal' } });
      expect(await run(['firm:activate', c, '--group', 'grp-a'], sap)).toBe(1);
      expect(await firmRow(c)).toBeUndefined();
    }
    const c = code();
    const sap = new FakeSap({ [c]: { GroupCode: 101, CardName: 'X' } });
    expect(await run(['firm:activate', c, '--group', '109'], sap)).toBe(1);
    expect(await firmRow(c)).toBeUndefined();
    expect(await audits('admin.firm_activate')).toEqual([]);
    expect((await audits('admin.firm_activate_refused')).length).toBe(3);
  });

  it('refuses an unknown CardCode', async () => {
    const c = code();
    expect(await run(['firm:activate', c, '--group', 'grp-a'])).toBe(1);
    expect(await firmRow(c)).toBeUndefined();
    expect((await audits('admin.firm_activate_refused'))[0]?.detail).toMatchObject({
      cardCode: c,
      reason: 'unknown_card_code',
    });
  });

  it('a changed group key on an existing firm needs --force, and both values are audited', async () => {
    const c = code();
    await seed.firm({ cardCode: c, group: 'grp-old' });
    const sap = new FakeSap({ [c]: { GroupCode: 101, CardName: 'Shree Traders' } });
    expect(await run(['firm:activate', c, '--group', 'grp-new'], sap)).toBe(1);
    expect((await firmRow(c))?.group_key).toBe('grp-old');
    expect((await audits('admin.firm_activate_refused'))[0]?.detail).toMatchObject({
      cardCode: c,
      reason: 'group_changed',
      oldGroupKey: 'grp-old',
      groupKey: 'grp-new',
    });
    expect(await run(['firm:activate', c, '--group', 'grp-new', '--force'], sap)).toBe(0);
    expect((await firmRow(c))?.group_key).toBe('grp-new');
    expect((await audits('admin.firm_activate'))[0]?.detail).toMatchObject({
      oldGroupKey: 'grp-old',
      groupKey: 'grp-new',
      forced: true,
    });
    // The same group again needs no --force.
    expect(await run(['firm:activate', c, '--group', 'grp-new'], sap)).toBe(0);
  });

  it('needs --group', async () => {
    expect(await run(['firm:activate', code()])).toBe(2);
  });
});

describe('firm:deactivate', () => {
  it('sets active = false, which the API access check reads (Ruling 15)', async () => {
    const c = code();
    const f = await seed.firm({ cardCode: c });
    const p = await seed.person();
    await seed.membership(p.id, f, 'owner');
    expect(await run(['firm:deactivate', c])).toBe(0);
    expect((await firmRow(c))?.active).toBe(false);
    // The same join the API's PersonVersionCache uses: membership active AND firm active.
    const access = await admin.query<{ active: boolean }>(
      `SELECT (m.status = 'active' AND f.active) AS active FROM auth.membership m
         JOIN core.firm f ON f.id = m.firm_id WHERE m.person_id = $1`,
      [p.id],
    );
    expect(access.rows).toEqual([{ active: false }]);
    expect((await audits('admin.firm_deactivate'))[0]?.detail).toMatchObject({
      cardCode: c,
      firmId: f,
    });
  });

  it('deactivate purges every dealer table of that firm only', async () => {
    const c = code();
    const f = await seed.firm({ cardCode: c });
    const otherCode = code();
    const other = await seed.firm({ cardCode: otherCode });
    await fillFirm(sync, f, c, admin);
    await fillFirm(sync, other, otherCode, admin);
    await addReport(admin, f);
    await addReport(admin, other);
    const full = await firmRowCounts(admin, other);
    expect(Object.values(await firmRowCounts(admin, f)).every((n) => n > 0)).toBe(true);
    const before = Object.values(await firmRowCounts(admin, f)).reduce((a, n) => a + n, 0);

    expect(await run(['firm:deactivate', c])).toBe(0);
    expect(await firmRowCounts(admin, f)).toEqual(
      Object.fromEntries(PURGED_TABLES.map((t) => [t, 0])),
    );
    // The other firm keeps every row.
    expect(await firmRowCounts(admin, other)).toEqual(full);
    // Partner reports stay, the deactivated firm's too (Rulings 157, 176).
    expect(await reportCount(admin, f)).toBe(1);
    expect(await reportCount(admin, other)).toBe(1);
    expect((await audits('admin.firm_deactivate'))[0]?.detail).toEqual({
      cardCode: c,
      firmId: f,
      purged: true,
      rows: before,
    });
    // Reactivation starts from an empty firm.
    const sap = new FakeSap({ [c]: { GroupCode: 100, CardName: 'Test Firm' } });
    expect(await run(['firm:activate', c, '--group', 'g-test'], sap)).toBe(0);
    expect(Object.values(await firmRowCounts(admin, f)).every((n) => n === 0)).toBe(true);
    await purgeFirmData(sync, other);
  });

  it('an unknown firm exits 1', async () => {
    expect(await run(['firm:deactivate', code()])).toBe(1);
  });
});

describe('person:block (kill switch 4)', () => {
  it('blocks with a version bump, logs Owner losses and cancels a pending unblock', async () => {
    const f = await seed.firm();
    const g = await seed.firm();
    const p = await seed.person();
    const ref = `PU-T-${randomUUID().slice(0, 8)}`;
    await sync.query('UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1', [
      p.id,
      ref,
    ]);
    await seed.membership(p.id, f, 'owner');
    await seed.membership(p.id, g, 'viewer');
    await sync.query(
      `INSERT INTO provisioning.held_change (person_ref, change, apply_after)
       VALUES ($1, '{"kind":"unblock"}', now() + interval '1 day')`,
      [ref],
    );
    const before = await personRow(p.id);
    expect(await run(['person:block', ref])).toBe(0);
    expect(await personRow(p.id)).toEqual({
      status: 'blocked',
      version: (before?.version ?? 0) + 1,
    });
    const logged = await admin.query<{ firm_id: string; role: string; reason: string; at: Date }>(
      'SELECT firm_id, role, reason, at FROM provisioning.membership_block WHERE person_id = $1 ORDER BY role',
      [p.id],
    );
    expect(logged.rows).toEqual([
      { firm_id: f, role: 'owner', reason: 'block', at: NOW },
      { firm_id: g, role: 'viewer', reason: 'block', at: NOW },
    ]);
    const held = await admin.query<{ cancelled: boolean }>(
      'SELECT cancelled_at IS NOT NULL AS cancelled FROM provisioning.held_change WHERE person_ref = $1',
      [ref],
    );
    expect(held.rows).toEqual([{ cancelled: true }]);
    expect((await audits('admin.person_block'))[0]?.detail).toMatchObject({
      personRef: ref,
      personId: p.id,
    });
    // Again: nothing changes, exit 0, still audited.
    expect(await run(['person:block', ref])).toBe(0);
    expect((await personRow(p.id))?.version).toBe((before?.version ?? 0) + 1);
    expect(await audits('admin.person_block')).toHaveLength(2);
  });

  it('an unknown person exits 1', async () => {
    expect(await run(['person:block', 'PU-NOPE'])).toBe(1);
    expect(await run(['person:unblock', 'PU-NOPE'])).toBe(1);
  });

  it('records the admin block, also on a person already blocked; person:unblock lifts only that', async () => {
    const p = await seed.person({ status: 'blocked' });
    const ref = `PU-T-${randomUUID().slice(0, 8)}`;
    await sync.query('UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1', [
      p.id,
      ref,
    ]);
    expect(await run(['person:block', ref])).toBe(0);
    const ab = await admin.query<{ person_id: string; at: Date }>(
      'SELECT person_id, at FROM provisioning.admin_block',
    );
    expect(ab.rows).toEqual([{ person_id: p.id, at: NOW }]);
    const v = (await personRow(p.id))?.version;
    expect(await run(['person:unblock', ref])).toBe(0);
    expect((await admin.query('SELECT 1 FROM provisioning.admin_block')).rowCount).toBe(0);
    // Only the admin block goes: the status is Sales Connect's to change.
    expect(await personRow(p.id)).toEqual({ status: 'blocked', version: v });
    expect((await audits('admin.person_unblock'))[0]?.detail).toMatchObject({
      personRef: ref,
      personId: p.id,
      hadAdminBlock: true,
    });
  });
});

describe('number:unlock (Ruling 57)', () => {
  /** Both lanes locked, with burnt codes, as verify_otp leaves a number after 3 burns. */
  async function lock(mobile: string) {
    await admin.query(
      `INSERT INTO otp.number_lock (mobile, trusted, locked_until)
       VALUES ($1, false, now() + interval '20 hours'), ($1, true, now() + interval '2 hours')`,
      [mobile],
    );
    await admin.query(
      `INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
       SELECT gen_random_uuid(), now(), $1, g % 2 = 0 FROM generate_series(1, 4) g`,
      [mobile],
    );
  }
  async function requestOtp(mobile: string): Promise<string | undefined> {
    const r = await auth.query<{ outcome: string }>(
      'SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)',
      [mobile, `ip-${randomUUID()}`, `net-${randomUUID()}`, randomBytes(32)],
    );
    return r.rows[0]?.outcome;
  }

  it('clears the lock and the burnt codes, and audits the last 4 digits only', async () => {
    const mobile = testMobile();
    await lock(mobile);
    expect(await requestOtp(mobile)).toBe('locked');
    // Typed as a person would: 10 digits with a space.
    const typed = `${mobile.slice(3, 8)} ${mobile.slice(8)}`;
    expect(await run(['number:unlock', typed])).toBe(0);
    expect(
      (await admin.query('SELECT 1 FROM otp.number_lock WHERE mobile = $1', [mobile])).rowCount,
    ).toBe(0);
    expect(
      (await admin.query('SELECT 1 FROM otp.burnt_code WHERE mobile = $1', [mobile])).rowCount,
    ).toBe(0);
    expect(await requestOtp(mobile)).toBe('accepted');
    expect((await audits('admin.number_unlock'))[0]?.detail).toEqual({
      mobileLast4: mobile.slice(-4),
      wasLocked: true,
      burnt: 4,
    });
    expect(lines.join('\n')).not.toContain(mobile.slice(3));
    // Code M5: says what the unlock does not lift.
    expect(stdOut.join('')).toContain(
      'The request limits (3 codes in 15 minutes, 10 in 24 hours) still apply for up to 24 hours.',
    );
  });

  it('accepts +91 and a leading 0; a number not locked is a no-op that is still audited', async () => {
    const mobile = testMobile();
    expect(await run(['number:unlock', mobile])).toBe(0);
    expect(await run(['number:unlock', `0${mobile.slice(3)}`])).toBe(0);
    expect((await audits('admin.number_unlock')).map((a) => a.detail)).toEqual([
      { mobileLast4: mobile.slice(-4), wasLocked: false, burnt: 0 },
      { mobileLast4: mobile.slice(-4), wasLocked: false, burnt: 0 },
    ]);
  });

  it('refuses anything that is not an Indian mobile (exit 2, nothing written)', async () => {
    for (const bad of ['12345', '5876543210', 'abc', '+1 415 555 0100']) {
      expect(await run(['number:unlock', bad])).toBe(2);
    }
    expect(await run(['number:unlock'])).toBe(2);
    expect((await admin.query('SELECT 1 FROM audit.event')).rowCount).toBe(0);
    expect(errOut.join('')).toContain('admin number:unlock <mobile>');
  });
});

describe('slides:set, slides:disable, slides:list (Task 12c)', () => {
  async function slideRows() {
    const r = await admin.query<{
      sort_order: number;
      image_url: string;
      alt: string;
      active: boolean;
    }>('SELECT sort_order, image_url, alt, active FROM content.login_slide ORDER BY sort_order');
    return r.rows;
  }

  it('set stores an active slide and audits it; setting the same order again replaces it', async () => {
    expect(await run(['slides:set', '2', `${CDN}/s/2.webp`, 'Live offers and cashback'])).toBe(0);
    expect(await run(['slides:disable', '2'])).toBe(0);
    expect(await run(['slides:set', '2', `${CDN}/s/2b.webp`, 'New launches as they land'])).toBe(0);
    expect(await slideRows()).toEqual([
      {
        sort_order: 2,
        image_url: `${CDN}/s/2b.webp`,
        alt: 'New launches as they land',
        active: true,
      },
    ]);
    expect((await audits('admin.slides_set')).map((a) => a.detail)).toEqual([
      { order: 2, imageUrl: `${CDN}/s/2.webp`, alt: 'Live offers and cashback', replaced: false },
      { order: 2, imageUrl: `${CDN}/s/2b.webp`, alt: 'New launches as they land', replaced: true },
    ]);
  });

  it('set refuses another host, http, another file type, a pilot word or no CDN (exit 1, audited)', async () => {
    const bad: [string, string][] = [
      ['https://evil.example/s/1.png', 'All our brands, one partner'],
      ['http://cdn.gronext.example/s/1.png', 'All our brands, one partner'],
      [`${CDN}/s/1.svg`, 'All our brands, one partner'],
      [`${CDN}/s/1.png`, 'Order in one tap'],
      [`${CDN}/s/1.png`, '  '],
    ];
    for (const [url, alt] of bad)
      expect(await run(['slides:set', '1', url, alt]), url + alt).toBe(1);
    const none = await runAdmin(['slides:set', '1', `${CDN}/s/1.png`, 'Live offers'], {
      db: sync,
      sap: new FakeSap({}),
      log,
      now: () => NOW,
      slides: { cdnOrigin: undefined, pilotReadOnly: true },
    });
    expect(none).toBe(1);
    expect(await slideRows()).toEqual([]);
    const refused = await audits('admin.slides_set_refused');
    expect(refused).toHaveLength(bad.length + 1);
    expect(refused[3]?.detail).toMatchObject({ order: 1, reason: expect.stringMatching(/pilot/) });
  });

  it('order must be 1 to 5; missing arguments are usage errors (exit 2)', async () => {
    for (const o of ['0', '6', 'x', '1.5'])
      expect(await run(['slides:set', o, `${CDN}/s/1.png`, 'Live offers'])).toBe(2);
    expect(await run(['slides:set', '1', `${CDN}/s/1.png`])).toBe(2);
    expect(await run(['slides:disable'])).toBe(2);
    expect(errOut.join('')).toContain('admin slides:set <order> <image_url> <alt>');
    expect(await slideRows()).toEqual([]);
  });

  it('disable keeps the row (history) and refuses an order with no slide', async () => {
    await run(['slides:set', '1', `${CDN}/s/1.png`, 'All our brands, one partner']);
    expect(await run(['slides:disable', '1'])).toBe(0);
    expect((await slideRows())[0]?.active).toBe(false);
    expect((await audits('admin.slides_disable'))[0]?.detail).toEqual({ order: 1 });
    expect(await run(['slides:disable', '4'])).toBe(1);
  });

  it('list prints every slide, active or not, and flags rows the API would leave out', async () => {
    await run(['slides:set', '1', `${CDN}/s/1.png`, 'All our brands, one partner']);
    await run(['slides:set', '3', `${CDN}/s/3.webp`, 'New launches as they land']);
    await run(['slides:disable', '3']);
    // Written before the pilot rule existed (or by hand): the API leaves it out.
    await admin.query(
      `INSERT INTO content.login_slide (sort_order, image_url, alt) VALUES (5, $1, 'Track orders')`,
      [`${CDN}/s/5.png`],
    );
    expect(await run(['slides:list'])).toBe(0);
    const out = stdOut.join('');
    expect(out).toContain(`1  active    All our brands, one partner  ${CDN}/s/1.png`);
    expect(out).toContain(`3  disabled  New launches as they land  ${CDN}/s/3.webp`);
    expect(out).toMatch(/5 {2}active {4}Track orders .*\n {3}left out: the pilot is read-only/);
  });
});

describe('otp:pause and otp:resume (kill switch 1)', () => {
  async function requestOtp(): Promise<string | undefined> {
    const r = await auth.query<{ outcome: string }>(
      'SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)',
      [testMobile(), `ip-${randomUUID()}`, `net-${randomUUID()}`, randomBytes(32)],
    );
    return r.rows[0]?.outcome;
  }

  it('pause (default far future) makes request_otp answer paused for a new device; resume clears it', async () => {
    expect(await run(['otp:pause'])).toBe(0);
    const lc = await admin.query<{ otp_paused_until: Date; pause_reason: string }>(
      'SELECT otp_paused_until, pause_reason FROM auth.login_control',
    );
    expect(lc.rows[0]?.pause_reason).toBe('admin');
    expect(lc.rows[0]?.otp_paused_until.getTime()).toBeGreaterThan(
      Date.now() + 5 * 365 * 86_400_000,
    );
    expect(await requestOtp()).toBe('paused');
    expect(await run(['otp:resume'])).toBe(0);
    expect(await requestOtp()).not.toBe('paused');
    expect(await audits('admin.otp_pause')).toHaveLength(1);
    expect(await audits('admin.otp_resume')).toHaveLength(1);
  });

  it("resume also lifts the spray breaker's network pauses, with the count audited (security review 30-11)", async () => {
    const net = `net-${randomUUID()}`;
    await admin.query(
      `INSERT INTO otp.network_pause (net_key, paused_until) VALUES ($1, now() + interval '15 minutes')`,
      [net],
    );
    const ask = async () =>
      (
        await auth.query<{ outcome: string }>(
          'SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)',
          [testMobile(), `ip-${randomUUID()}`, net, randomBytes(32)],
        )
      ).rows[0]?.outcome;
    expect(await ask()).toBe('limited');
    expect(await run(['otp:resume'])).toBe(0);
    expect(await ask()).toBe('accepted');
    const left = await admin.query('SELECT 1 FROM otp.network_pause WHERE paused_until > now()');
    expect(left.rowCount).toBe(0);
    expect((await audits('admin.otp_resume')).at(-1)?.detail).toMatchObject({
      networksResumed: 1,
    });
  });

  it('--minutes N pauses until now + N minutes', async () => {
    expect(await run(['otp:pause', '--minutes', '30'])).toBe(0);
    const lc = await admin.query<{ otp_paused_until: Date }>(
      'SELECT otp_paused_until FROM auth.login_control',
    );
    expect(lc.rows[0]?.otp_paused_until.toISOString()).toBe(
      new Date(NOW.getTime() + 30 * 60_000).toISOString(),
    );
    expect((await audits('admin.otp_pause'))[0]?.detail).toMatchObject({ minutes: 30 });
  });

  it('--minutes never shortens a longer running pause', async () => {
    expect(await run(['otp:pause'])).toBe(0);
    const before = await admin.query<{ otp_paused_until: Date }>(
      'SELECT otp_paused_until FROM auth.login_control',
    );
    expect(await run(['otp:pause', '--minutes', '5'])).toBe(0);
    const after = await admin.query<{ otp_paused_until: Date }>(
      'SELECT otp_paused_until FROM auth.login_control',
    );
    expect(after.rows[0]?.otp_paused_until).toEqual(before.rows[0]?.otp_paused_until);
    expect((await audits('admin.otp_pause'))[1]?.detail).toMatchObject({
      minutes: 5,
      keptLongerPause: true,
    });
  });

  it('rejects a bad --minutes', async () => {
    for (const m of ['0', '-5', 'x', '1.5'])
      expect(await run(['otp:pause', '--minutes', m])).toBe(2);
  });
});

describe('sessions:logout-everyone (kill switch 2)', () => {
  it('raises every person version', async () => {
    const a = await seed.person();
    const b = await seed.person({ status: 'blocked' });
    const va = (await personRow(a.id))?.version ?? 0;
    const vb = (await personRow(b.id))?.version ?? 0;
    expect(await run(['sessions:logout-everyone'])).toBe(0);
    expect((await personRow(a.id))?.version).toBe(va + 1);
    expect((await personRow(b.id))?.version).toBe(vb + 1);
    const n = await admin.query<{ n: string }>('SELECT count(*) AS n FROM auth.person');
    expect((await audits('admin.logout_everyone'))[0]?.detail).toEqual({
      persons: Number(n.rows[0]?.n),
    });
  });
});

describe('cache:clear-everyone (Ruling 455)', () => {
  it('raises the cache value by one each time and audits it; sessions stay', async () => {
    const e0 = Number(
      (
        await admin.query<{ e: number }>(
          'SELECT cache_epoch AS e FROM auth.login_control WHERE id = 1',
        )
      ).rows[0]?.e,
    );
    const a = await seed.person();
    const va = (await personRow(a.id))?.version ?? 0;
    expect(await run(['cache:clear-everyone'])).toBe(0);
    expect(await run(['cache:clear-everyone'])).toBe(0);
    const e = await admin.query<{ e: number }>(
      'SELECT cache_epoch AS e FROM auth.login_control WHERE id = 1',
    );
    expect(e.rows[0]?.e).toBe(e0 + 2);
    expect((await personRow(a.id))?.version).toBe(va);
    expect((await audits('admin.cache_clear')).map((x) => x.detail)).toEqual([
      { epoch: e0 + 1 },
      { epoch: e0 + 2 },
    ]);
    expect(await run(['cache:clear-everyone', 'x'])).toBe(2);
  });
});

describe('usage', () => {
  it('unknown command or missing argument exits 2 and writes nothing', async () => {
    expect(await run([])).toBe(2);
    expect(await run(['nope'])).toBe(2);
    expect(await run(['person:block'])).toBe(2);
    expect(await run(['firm:deactivate'])).toBe(2);
    const r = await admin.query('SELECT 1 FROM audit.event');
    expect(r.rowCount).toBe(0);
    // Plain text on stderr for a person at a console, not pino JSON.
    expect(errOut.join('')).toContain('admin person:unblock <personRef>');
    expect(errOut.join('')).toContain('unknown command nope');
    expect(errOut.join('')).not.toContain('{"');
    expect(lines.join('')).not.toContain('usage');
  });

  it('logs never carry a mobile', async () => {
    await run(['otp:pause']);
    expect(lines.join('\n')).not.toMatch(/\+91\d{10}/);
  });
});

describe('banners:set, banners:disable, banners:list (Ruling 419)', () => {
  async function bannerRows() {
    const r = await admin.query<Record<string, unknown>>(
      `SELECT slot, headline, sub, image_url, photo_item, target, audience,
              to_char(active_from, 'YYYY-MM-DD') AS active_from,
              to_char(active_to, 'YYYY-MM-DD') AS active_to, active
         FROM content.home_banner ORDER BY slot`,
    );
    return r.rows;
  }

  it('set stores an active banner with a catalogue photo and audits it; the same slot again replaces it', async () => {
    const set = [
      'banners:set',
      '2',
      '--headline',
      'Laptops for every desk',
      '--photo',
      'I0002043',
      '--target',
      'category:IT',
    ];
    expect(await run(set)).toBe(0);
    expect(
      await run([
        'banners:set',
        '2',
        '--headline',
        'Big screens',
        '--sub',
        'Televisions from 32 to 75 inch',
        '--image',
        `${CDN}/b/2.webp`,
        '--target',
        'offers:testavision',
        '--audience',
        'CE',
        '--from',
        '2026-11-25',
        '--to',
        '2026-12-10',
      ]),
    ).toBe(0);
    expect(await bannerRows()).toEqual([
      {
        slot: 2,
        headline: 'Big screens',
        sub: 'Televisions from 32 to 75 inch',
        image_url: `${CDN}/b/2.webp`,
        photo_item: null,
        target: 'offers:testavision',
        audience: 'CE',
        active_from: '2026-11-25',
        active_to: '2026-12-10',
        active: true,
      },
    ]);
    const done = await audits('admin.banners_set');
    expect(done.map((a) => (a.detail as { replaced: boolean }).replaced)).toEqual([false, true]);
  });

  it('set refuses a bad picture, target, audience, dates or a pilot word (exit 1, audited)', async () => {
    const base = ['--headline', 'Laptops', '--photo', 'I0002043', '--target', 'category:IT'];
    const bad: string[][] = [
      ['--headline', 'Laptops', '--image', 'https://evil.example/b.png', '--target', 'new'],
      ['--headline', 'Laptops', '--photo', 'I1', '--image', `${CDN}/b.png`, '--target', 'new'],
      ['--headline', 'Laptops', '--photo', 'I1', '--target', 'shop'],
      [...base, '--audience', 'OTHER'],
      [...base, '--from', '2026-12-02', '--to', '2026-12-01'],
      ['--headline', 'Order in one tap', '--photo', 'I1', '--target', 'new'],
    ];
    for (const b of bad) expect(await run(['banners:set', '1', ...b]), b.join(' ')).toBe(1);
    expect(await bannerRows()).toEqual([]);
    expect(await audits('admin.banners_set_refused')).toHaveLength(bad.length);
  });

  it('slot must be 1 to 8; missing flags are usage errors (exit 2)', async () => {
    for (const o of ['0', '9', 'x'])
      expect(
        await run(['banners:set', o, '--headline', 'A', '--photo', 'I1', '--target', 'new']),
      ).toBe(2);
    expect(await run(['banners:set', '1', '--photo', 'I1', '--target', 'new'])).toBe(2);
    expect(await run(['banners:set', '1', '--headline', 'A', '--photo', 'I1'])).toBe(2);
    expect(await run(['banners:set', '1', '--headline', 'A', '--colour', 'red'])).toBe(2);
    expect(errOut.join('')).toContain('admin banners:set <slot> --headline');
    expect(await bannerRows()).toEqual([]);
  });

  it('disable keeps the row; list prints every banner and flags rows the API would leave out', async () => {
    await run(['banners:set', '1', '--headline', 'Laptops', '--photo', 'I1', '--target', 'new']);
    expect(await run(['banners:disable', '1'])).toBe(0);
    expect((await bannerRows())[0]?.active).toBe(false);
    expect(await run(['banners:disable', '4'])).toBe(1);
    await admin.query(
      `INSERT INTO content.home_banner (slot, headline, photo_item, target)
       VALUES (3, 'Track your orders', 'I2', 'bundles')`,
    );
    expect(await run(['banners:list'])).toBe(0);
    const out = stdOut.join('');
    expect(out).toContain('1  disabled  Laptops  -> new  [all, … to …]  photo of I1');
    expect(out).toMatch(
      /3 {2}active {4}Track your orders .*\n {3}left out: the pilot is read-only/,
    );
  });
});

describe('brand-art:set, brand-art:clear, brand-art:list (Ruling 423)', () => {
  async function artRows() {
    const r = await admin.query<Record<string, unknown>>(
      'SELECT kit, logo_url, slides, active FROM content.brand_art ORDER BY kit',
    );
    return r.rows;
  }
  const slidesFile = async (slides: unknown) => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'brand-art-'));
    const f = join(dir, 'slides.json');
    await writeFile(f, JSON.stringify(slides));
    return f;
  };

  it("set stores a kit's logo and slides (audited); again replaces them", async () => {
    expect(await run(['brand-art:set', 'hp', '--logo', `${CDN}/hp/logo.png`])).toBe(0);
    const f = await slidesFile([
      { image: `${CDN}/hp/1.webp`, headline: 'HP laptops', group: 'laptop' },
      { image: `${CDN}/hp/2.jpg`, headline: 'HP Victus', group: null },
    ]);
    expect(await run(['brand-art:set', 'hp', '--slides', f])).toBe(0);
    expect(await artRows()).toEqual([
      {
        kit: 'hp',
        logo_url: null,
        slides: [
          { image: `${CDN}/hp/1.webp`, headline: 'HP laptops', group: 'laptop' },
          { image: `${CDN}/hp/2.jpg`, headline: 'HP Victus', group: null },
        ],
        active: true,
      },
    ]);
    const done = await audits('admin.brand_art_set');
    expect(done.map((a) => (a.detail as { replaced: boolean }).replaced)).toEqual([false, true]);
  });

  it('set refuses an unknown kit, a picture off the CDN, an SVG, a pilot word or a bad file (exit 1, audited)', async () => {
    const bad: string[][] = [
      ['brand-art:set', 'nobody', '--logo', `${CDN}/x.png`],
      ['brand-art:set', 'hp', '--logo', 'https://evil.example/x.png'],
      ['brand-art:set', 'hp', '--logo', `${CDN}/x.svg`],
      [
        'brand-art:set',
        'hp',
        '--slides',
        await slidesFile([{ image: `${CDN}/1.webp`, headline: 'Order now', group: null }]),
      ],
      ['brand-art:set', 'hp', '--slides', await slidesFile({ not: 'a list' })],
    ];
    for (const b of bad) expect(await run(b), b.join(' ')).toBe(1);
    expect(await artRows()).toEqual([]);
    expect(await audits('admin.brand_art_set_refused')).toHaveLength(bad.length);
  });

  it('set needs a kit and --logo or --slides (exit 2)', async () => {
    expect(await run(['brand-art:set', 'hp'])).toBe(2);
    expect(await run(['brand-art:set', '--logo', `${CDN}/x.png`])).toBe(2);
    expect(await run(['brand-art:set', 'hp', '--colour', 'red'])).toBe(2);
    expect(errOut.join('')).toContain('admin brand-art:set <kit>');
  });

  it('clear keeps the row as history; list prints rows and flags any the API would leave out', async () => {
    await run(['brand-art:set', 'hp', '--logo', `${CDN}/hp.png`]);
    expect(await run(['brand-art:clear', 'hp'])).toBe(0);
    expect((await artRows())[0]?.active).toBe(false);
    expect(await run(['brand-art:clear', 'asus'])).toBe(1);
    await admin.query(
      `INSERT INTO content.brand_art (kit, logo_url) VALUES ('midea', 'https://evil.example/m.png')`,
    );
    expect(await run(['brand-art:list'])).toBe(0);
    const out = stdOut.join('');
    expect(out).toContain(`hp  cleared  logo ${CDN}/hp.png  0 slides`);
    expect(out).toMatch(
      /midea {2}active {3}logo https:\/\/evil\.example\/m\.png {2}0 slides\n {3}left out: logo/,
    );
  });
});

describe('whatsapp-alerts:stop / :start (Ruling 531)', () => {
  const stopped = async (m: string) =>
    (await admin.query('SELECT 1 FROM core.wa_stop WHERE mobile = $1', [m])).rowCount === 1;
  const sender = async (m: string) =>
    (await sync.query<{ s: boolean }>('SELECT core.wa_stopped($1) AS s', [m])).rows[0]?.s;

  it('stops and restarts alerts for one number, audited with the last 4 digits only', async () => {
    const mobile = testMobile();
    expect(await run(['whatsapp-alerts:stop', `${mobile.slice(3, 8)} ${mobile.slice(8)}`])).toBe(0);
    expect(await stopped(mobile)).toBe(true);
    expect(await sender(mobile)).toBe(true);
    expect(await run(['whatsapp-alerts:stop', mobile])).toBe(0);
    expect(await run(['whatsapp-alerts:start', `0${mobile.slice(3)}`])).toBe(0);
    expect(await stopped(mobile)).toBe(false);
    expect(await sender(mobile)).toBe(false);
    expect((await audits('admin.whatsapp_alerts_stop')).map((a) => a.detail)).toEqual([
      { mobileLast4: mobile.slice(-4), changed: true },
      { mobileLast4: mobile.slice(-4), changed: false },
    ]);
    expect((await audits('admin.whatsapp_alerts_start'))[0]?.detail).toEqual({
      mobileLast4: mobile.slice(-4),
      changed: true,
    });
    expect(lines.join('\n')).not.toContain(mobile.slice(3));
  });

  it('refuses anything that is not an Indian mobile (exit 2, nothing written)', async () => {
    for (const bad of ['12345', '5876543210', '+1 415 555 0100'])
      expect(await run(['whatsapp-alerts:stop', bad])).toBe(2);
    expect(await run(['whatsapp-alerts:start'])).toBe(2);
    expect((await admin.query('SELECT 1 FROM audit.event')).rowCount).toBe(0);
  });
});
