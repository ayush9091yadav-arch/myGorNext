import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { ActivityRequest, type ActivityResponse } from '../src/partner-activity/contract.js';
import { PROVISIONING_HEADERS as H } from '../src/provisioning/contract.js';
import { buildProvisioningServer } from '../src/provisioning/server.js';
import { sign } from '../src/provisioning/signature.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

const KEY = Buffer.alloc(32, 7);
const ALLOWED = '10.0.0.7';
const URL_PATH = '/provisioning/v1/activity';
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let app: FastifyInstance;
let off: FastifyInstance;
let ref: string;
let mobile: string;
let pid: string;
let firmA: string;
let firmB: string;
const cardA = `CA-${randomUUID().slice(0, 6)}`;
const cardB = `CB-${randomUUID().slice(0, 6)}`;

const deps = (extra: Record<string, unknown> = {}) => ({
  pool: sync,
  keys: new Map([['k1', Buffer.alloc(32, 9)]]),
  allowedIps: [ALLOWED],
  log: createLogger({ write: () => undefined }, 'debug'),
  limits: { dailyNewUsers: 10, dailyContactChanges: 3 },
  ...extra,
});

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_pactivity');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
  app = buildProvisioningServer(deps({ activityKeys: new Map([['a1', KEY]]) }));
  off = buildProvisioningServer(deps());
  await Promise.all([app.ready(), off.ready()]);
});

afterAll(async () => {
  await Promise.all([app.close(), off.close()]);
  await admin
    .query('DELETE FROM audit.event WHERE action = $1', ['partner_activity.lookup'])
    .catch(() => undefined);
  await seed.close().catch(() => undefined);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  await admin.query(
    `TRUNCATE analytics.event, audit.event, otp.request_log, otp.fail_log, otp.lock_log,
              dealer.order_change, dealer.order_issue, dealer.order_request, dealer.partner_issue,
              auth.trusted_device, auth.membership, auth.person, core.firm CASCADE`,
  );
  ref = `PU-${randomUUID().slice(0, 8)}`;
  mobile = testMobile();
  firmA = await seed.firm({ cardCode: cardA });
  firmB = await seed.firm({ cardCode: cardB });
  const p = await seed.person({ mobile });
  pid = p.id;
  await admin.query(
    `UPDATE auth.person SET ext_ref = $2, version = version + 1, last_login_at = now() - interval '2 hours',
            privacy_accepted_at = now() - interval '5 days' WHERE id = $1`,
    [pid, ref],
  );
  await seed.membership(pid, firmA, 'owner');
  await seed.membership(pid, firmB, 'purchaser');
});

function req(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    v: 1,
    kind: 'partner_activity_request',
    personRef: ref,
    requestedBy: 'staff@example.com',
    ...over,
  });
}
function signed(raw: string, o: { key?: Buffer; ts?: string } = {}) {
  const eventId = randomUUID();
  const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
  return {
    'content-type': 'application/json',
    [H.keyId]: 'a1',
    [H.timestamp]: ts,
    [H.eventId]: eventId,
    [H.signature]: sign(o.key ?? KEY, 'a1', ts, eventId, Buffer.from(raw)),
  };
}
const post = (payload: string, headers: Record<string, string>, srv = app, remote = ALLOWED) =>
  srv.inject({ method: 'POST', url: URL_PATH, payload, headers, remoteAddress: remote });
const ask = async (over: Record<string, unknown> = {}) => {
  const raw = req(over);
  return post(raw, signed(raw));
};
const ev = (
  kind: string,
  minutesAgo: number,
  firm = firmA,
  props: object = {},
  subj?: [string, string],
) =>
  admin.query(
    `INSERT INTO analytics.event (occurred_at, firm_id, person_id, client, kind, subject_type, subject_id, props)
     VALUES (now() - make_interval(mins => $1), $2, $3, 'app', $4, $5, $6, $7)`,
    [minutesAgo, firm, pid, kind, subj?.[0] ?? null, subj?.[1] ?? null, JSON.stringify(props)],
  );

describe('partner activity read', () => {
  it('matches the golden vector in docs/partner-activity-contract.md', () => {
    const doc = readFileSync(
      new URL('../../../docs/partner-activity-contract.md', import.meta.url),
      'utf8',
    );
    const body = /event id `[^`]+`, body\s+`([^`]+)`/.exec(doc)?.[1] ?? '';
    const want = /gives signature `([^`]+)`/.exec(doc)?.[1];
    const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    expect(
      sign(key, 'a1', '1795000000', '00000000-0000-4000-8000-000000000007', Buffer.from(body)),
    ).toBe(want);
    expect(ActivityRequest.safeParse(JSON.parse(body)).success).toBe(true);
  });

  it('is off (404) without keys, and refuses other source addresses (403)', async () => {
    const raw = req();
    expect((await post(raw, signed(raw), off)).statusCode).toBe(404);
    expect((await post(raw, signed(raw), app, '10.0.0.8')).statusCode).toBe(403);
  });

  it('needs a valid signature: missing, wrong key, stale are 401', async () => {
    const raw = req();
    for (const headers of [
      { 'content-type': 'application/json' },
      signed(raw, { key: Buffer.alloc(32, 1) }),
      signed(raw, { ts: String(Math.floor(Date.now() / 1000) - 301) }),
      { ...signed(raw), [H.keyId]: 'zz' },
    ])
      expect((await post(raw, headers)).statusCode).toBe(401);
    // a body changed after signing
    expect((await post(req({ personRef: 'PU-other' }), signed(raw))).statusCode).toBe(401);
  });

  it('refuses a malformed request (400) and an oversize one (413)', async () => {
    for (const bad of [
      { v: 2 },
      { extra: 1 },
      { personRef: '' },
      { type: 'nope' },
      { before: 'x' },
    ]) {
      expect((await ask(bad)).statusCode).toBe(400);
    }
    const big = req({ requestedBy: 'x'.repeat(3000) });
    expect((await post(big, signed(big))).statusCode).toBe(413);
  });

  it('an unknown person is 404 with the empty-state shape', async () => {
    const res = await ask({ personRef: 'PU-nobody' });
    expect(res.statusCode).toBe(404);
    const j = res.json<ActivityResponse>();
    expect(j.found).toBe(false);
    expect(j.person).toBeNull();
    expect(j.timeline.items).toEqual([]);
    expect(j.stores).toEqual([]);
  });

  it('a person who never logged in is found, with neverLoggedIn', async () => {
    await admin.query('UPDATE auth.person SET last_login_at = NULL WHERE id = $1', [pid]);
    const j = (await ask()).json<ActivityResponse>();
    expect(j.found).toBe(true);
    expect(j.person?.neverLoggedIn).toBe(true);
    expect(j.person?.activeNow).toBe(false);
    expect(j.stores.map((s) => s.cardCode).sort()).toEqual([cardA, cardB].sort());
  });

  it('answers a signed body, masks the mobile, and carries no token or hash', async () => {
    await admin.query(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, city) VALUES ($1, $2, 'My phone', 'Chrome', 'Surat')`,
      [pid, Buffer.alloc(32, 5)],
    );
    const res = await ask();
    expect(res.statusCode).toBe(200);
    const text = res.body;
    // the answer is signed the same way
    const ts = String(res.headers[H.timestamp]);
    expect(res.headers[H.signature]).toBe(
      sign(KEY, 'a1', ts, String(res.headers[H.eventId]), Buffer.from(text)),
    );
    const j = JSON.parse(text) as ActivityResponse;
    expect(j.person?.mobileMasked).toBe(`******${mobile.slice(-4)}`);
    expect(text).not.toContain(mobile);
    expect(text).not.toContain(mobile.slice(-10));
    expect(text).not.toMatch(/token|hash|secret/i);
    expect(j.devices).toHaveLength(1);
    expect(j.devices[0]).toMatchObject({ uaFamily: 'Chrome', city: 'Surat' });
    expect(j.person?.lastLoginAt).not.toBeNull();
    expect(j.person?.privacyAcceptedAt).not.toBeNull();
  });

  it('names app phones from their device report and keeps browser labels (owner 09-12-2026)', async () => {
    const add = async (n: number, ua: string, label: string): Promise<string> =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, city, last_used_at) VALUES ($1, $2, $3, $4, NULL, now() - make_interval(mins => $5)) RETURNING id`,
          [pid, Buffer.alloc(32, 20 + n), label, ua, n],
        )
      ).rows[0]!.id;
    const info = (
      id: string,
      os: string,
      osv: string,
      maker: string | null,
      model: string | null,
    ) =>
      admin.query(
        `INSERT INTO auth.device_info (device_id, app_version, os, os_version, push_capable, push_permission, maker, model) VALUES ($1, '1.0.2', $2, $3, true, 'granted', $4, $5)`,
        [id, os, osv, maker, model],
      );
    await add(0, 'Chrome', 'Chrome on Android');
    await info(await add(1, 'app', 'Unknown device'), 'ios', '18.2', 'Apple', 'iPhone');
    await info(await add(2, 'app', 'Unknown device'), 'android', '34', 'OnePlus', 'KB2001');
    await info(await add(3, 'app', 'Unknown device'), 'android', '35', null, null);
    await add(4, 'app', 'Unknown device');
    const j = (await ask()).json<ActivityResponse>();
    expect(j.devices.map((d) => d.label)).toEqual([
      'Chrome on Android',
      'iPhone · iOS 18.2 · app 1.0.2',
      'OnePlus KB2001 · Android 14 · app 1.0.2',
      'Android phone · Android 15 · app 1.0.2',
      'Phone app (details after next app open)',
    ]);
    expect(j.devices[2]).toMatchObject({
      client: 'app',
      os: 'android',
      osVersion: '34',
      appVersion: '1.0.2',
      model: 'KB2001',
    });
    expect(j.devices[0]).not.toHaveProperty('appVersion');
    expect(j.devices[4]).toMatchObject({
      client: 'app',
      label: 'Phone app (details after next app open)',
    });
  });

  it('shows Active now within five minutes of the last event', async () => {
    await ev('session_resume', 1);
    expect((await ask()).json<ActivityResponse>().person?.activeNow).toBe(true);
    await admin.query('TRUNCATE analytics.event');
    await ev('session_resume', 60);
    await admin.query(
      "UPDATE auth.person SET last_login_at = now() - interval '3 hours' WHERE id = $1",
      [pid],
    );
    await admin.query('DELETE FROM auth.trusted_device');
    expect((await ask()).json<ActivityResponse>().person?.activeNow).toBe(false);
  });

  it('counts the summary, lists search words, orders and the timeline in plain English', async () => {
    await ev('login', 50);
    await ev('search', 40, firmA, { q: 'midea fridge', results: 12, fix: 'none', exact: true });
    await ev('search', 30, firmA, { q: 'midea fridge', results: 12, fix: 'none', exact: true });
    await ev('search', 20, firmB, { q: 'asus laptop', results: 3, fix: 'none', exact: false });
    await ev('document_download', 10, firmA, { doc: 'IN 123' }, ['document', 'IN-123']);
    await admin.query(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count, total_incl_gst,
          ship_to_address, ship_to_lines, confirmed_by_code, partner_ref, sc_name, push_state, pushed_at, created_at)
       VALUES ($1, $2, 'owner', $3, 4, 2, 1000, 'x', ARRAY['x'], false, 'MG-ABC', 'SOA-0001', 'sent', now(), now() - interval '5 minutes')`,
      [firmA, pid, 'a'.repeat(64)],
    );
    await admin.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, at) VALUES
        ($1, $2, 'firm.switch', '{}', now() - interval '45 minutes'),
        ($1, $2, 'notifications.view', '{}', now() - interval '44 minutes')`,
      [pid, firmA],
    );
    const j = (await ask()).json<ActivityResponse>();
    const item = (k: string) => j.summary.items.find((i) => i.key === k);
    expect(item('search')?.count).toBe(3);
    expect(item('login')?.count).toBe(1);
    expect(item('orders')?.count).toBe(1);
    expect(item('cart_add')?.count).toBe(0);
    expect(j.summary.searchTop[0]).toEqual({ q: 'midea fridge', count: 2 });
    expect(j.summary.orders[0]).toMatchObject({
      ref: 'SOA-0001',
      store: cardA,
      state: 'received',
      lines: 2,
    });
    const texts = j.timeline.items.map((i) => i.text);
    expect(texts[0]).toMatch(/Placed order SOA-0001/);
    expect(texts).toContain('Searched for “midea fridge” (12 results)');
    expect(texts).toContain('Downloaded document IN 123');
    expect(texts).toContain('Switched to another store');
    expect(texts.some((t) => t.includes('notifications'))).toBe(false);
    expect(j.timeline.items[0]?.scName).toBe('SOA-0001');
    expect(j.today.searches).toBe(3);
    expect(j.today.orders).toBe(1);
    // newest first
    const times = j.timeline.items.map((i) => Date.parse(i.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('filters by store and by type; an unknown store is 422', async () => {
    await ev('search', 20, firmA, { q: 'a', results: 1, fix: 'none', exact: true });
    await ev('search', 19, firmB, { q: 'b', results: 1, fix: 'none', exact: true });
    await ev('login', 18, firmB);
    const a = (await ask({ store: cardA })).json<ActivityResponse>();
    expect(a.storeFilter).toBe(cardA);
    expect(a.timeline.items).toHaveLength(1);
    expect(a.timeline.items[0]?.store).toBe(cardA);
    const s = (await ask({ type: 'searches' })).json<ActivityResponse>();
    expect(s.timeline.items.map((i) => i.kind)).toEqual(['search', 'search']);
    const l = (await ask({ type: 'logins' })).json<ActivityResponse>();
    expect(l.timeline.items.map((i) => i.kind)).toEqual(['login']);
    expect((await ask({ store: 'NOPE' })).statusCode).toBe(422);
  });

  it('pages with before, refreshes with since, and is bounded', async () => {
    for (let i = 0; i < 60; i++) await ev('product_view', i + 1);
    const first = (await ask()).json<ActivityResponse>();
    expect(first.timeline.items).toHaveLength(50);
    expect(first.timeline.hasMore).toBe(true);
    const last = first.timeline.items.at(-1)!.at;
    const older = (await ask({ before: last })).json<ActivityResponse>();
    expect(older.timeline.items).toHaveLength(10);
    expect(older.timeline.hasMore).toBe(false);
    expect(older.timeline.items.every((i) => i.at < last)).toBe(true);
    // delta: nothing newer, then one new event
    const newest = first.timeline.items[0]!.at;
    const none = (await ask({ since: newest })).json<ActivityResponse>();
    expect(none.mode).toBe('delta');
    expect(none.timeline.items).toEqual([]);
    expect(none.devices).toEqual([]);
    await ev('search', 0, firmA, { q: 'fresh', results: 1, fix: 'none', exact: true });
    const fresh = (await ask({ since: newest })).json<ActivityResponse>();
    expect(fresh.timeline.items).toHaveLength(1);
    expect(fresh.timeline.gap).toBe(false);
    // far behind: a gap tells the panel to reload
    const gap = (
      await ask({ since: new Date(Date.now() - 20 * 86400_000).toISOString() })
    ).json<ActivityResponse>();
    expect(gap.timeline.items).toHaveLength(50);
    expect(gap.timeline.gap).toBe(true);
  });

  it('login history merges sign-ins, code requests, wrong codes and locks (max 30)', async () => {
    const dev = await admin.query<{ id: string }>(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, city) VALUES ($1, $2, 'Chrome on Android', 'Chrome', 'Pune') RETURNING id`,
      [pid, Buffer.alloc(32, 6)],
    );
    await admin.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, at) VALUES ($1, $2, 'login.ok', $3, now() - interval '1 hour')`,
      [pid, firmA, JSON.stringify({ deviceId: dev.rows[0]!.id })],
    );
    await admin.query(
      `INSERT INTO otp.request_log (at, mobile, ip_key, net_key, trusted, real) VALUES (now() - interval '2 hours', $1, 'i', 'n', false, true)`,
      [mobile],
    );
    await admin.query(
      `INSERT INTO otp.fail_log (at, mobile, trusted) VALUES (now() - interval '3 hours', $1, false)`,
      [mobile],
    );
    await admin.query(
      `INSERT INTO otp.lock_log (at, mobile, trusted, seconds) VALUES (now() - interval '4 hours', $1, false, 60)`,
      [mobile],
    );
    // another number's rows never show
    await admin.query(
      `INSERT INTO otp.fail_log (at, mobile, trusted) VALUES (now(), '+919999999999', false)`,
    );
    const j = (await ask()).json<ActivityResponse>();
    expect(j.loginHistory.map((l) => l.result)).toEqual([
      'success',
      'code_sent',
      'wrong_code',
      'locked',
    ]);
    expect(j.loginHistory[0]).toMatchObject({ device: 'Chrome on Android', city: 'Pune' });
    for (let i = 0; i < 40; i++)
      await admin.query(
        `INSERT INTO otp.fail_log (at, mobile, trusted) VALUES (now() - make_interval(mins => $2), $1, false)`,
        [mobile, i + 10],
      );
    expect((await ask()).json<ActivityResponse>().loginHistory).toHaveLength(30);
  });

  it('writes one audit event per opening lookup (none for live refreshes) and is rate limited', async () => {
    await ask();
    await ask({ since: new Date().toISOString() });
    const r = await admin.query(
      `SELECT detail FROM audit.event WHERE action = 'partner_activity.lookup'`,
    );
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].detail).toMatchObject({ personRef: ref, requestedBy: 'staff@example.com' });
    const limited = buildProvisioningServer(deps({ activityKeys: new Map([['a1', KEY]]) }));
    // per-user limit is 20 a minute: the 21st is 429
    let code = 0;
    for (let i = 0; i < 21; i++) {
      const raw = req({ requestedBy: 'heavy@example.com', personRef: 'PU-none' });
      code = (await post(raw, signed(raw), limited)).statusCode;
    }
    expect(code).toBe(429);
    const other = req({ requestedBy: 'other@example.com', personRef: 'PU-none' });
    expect((await post(other, signed(other), limited)).statusCode).toBe(404);
    await limited.close();
  });
});
