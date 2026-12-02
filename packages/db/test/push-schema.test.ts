import { createHash, randomUUID } from 'node:crypto';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 15 push (migration 065, Rulings 311, 314, 316, 321, 328). Every person, device, token and
// endpoint is synthetic.

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let personA: string;
let personB: string;
let firmA: string;

const P256 = 'B'.repeat(87);
const AUTH_KEY = 'a'.repeat(22);
const hash = (s: string) => createHash('sha256').update(s).digest();
/** An FCM-shaped token (Ruling 328). */
const fcmToken = () =>
  `fcm${randomUUID().replaceAll('-', '')}:APA91b${randomUUID().replaceAll('-', '')}`;
const apnsToken = () => (randomUUID() + randomUUID()).replaceAll('-', '');

async function device(personId: string): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
     VALUES ($1, $2, 'Test phone', 'Android') RETURNING id`,
    [personId, hash(randomUUID())],
  );
  return r.rows[0]?.id ?? '';
}

async function appSub(personId: string, deviceId: string, token = fcmToken()): Promise<string> {
  const r = await auth.query<{ id: string }>(
    `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
     VALUES ($1, $2, 'android', $3, $4) RETURNING id`,
    [personId, deviceId, hash(token), token],
  );
  return r.rows[0]?.id ?? '';
}

async function code(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  personA = await seed.person();
  personB = await seed.person();
  firmA = await seed.firm();
  await seed.membership(personA, firmA, 'owner');
});

afterAll(async () => {
  await api.end();
  await auth.end();
  await seed.close();
});

describe('push schema (migration 065)', () => {
  it('065: portal_auth can insert and delete a subscription and cannot read a token, an endpoint or a key', async () => {
    const d = await device(personA);
    const id = await appSub(personA, d);
    const r = await auth.query<{ id: string; platform: string }>(
      'SELECT id, platform, token_hash, person_id, device_id, created_at FROM auth.push_subscription WHERE id = $1',
      [id],
    );
    expect(r.rows[0]?.platform).toBe('android');
    for (const sql of [
      'SELECT device_token FROM auth.push_subscription',
      'SELECT endpoint FROM auth.push_subscription',
      'SELECT p256dh FROM auth.push_subscription',
      'SELECT auth_key FROM auth.push_subscription',
      'SELECT * FROM auth.push_subscription',
      `UPDATE auth.push_subscription SET platform = 'ios'`,
      `UPDATE auth.push_subscription SET device_token = device_token`,
    ])
      expect(await code(auth.query(sql)), sql).toBe('42501');
    const del = await auth.query('DELETE FROM auth.push_subscription WHERE id = $1', [id]);
    expect(del.rowCount).toBe(1);
  });

  it('065: portal_api cannot touch auth.push_subscription at all', async () => {
    for (const sql of [
      'SELECT id FROM auth.push_subscription',
      'DELETE FROM auth.push_subscription',
      `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash) VALUES ('${personA}', '${personA}', 'ios', '\\x00')`,
    ])
      expect(await code(api.query(sql)), sql).toBe('42501');
  });

  it('065: deleting the trusted device deletes its subscription; deleting the person deletes it', async () => {
    const d = await device(personA);
    const id = await appSub(personA, d);
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [d]);
    const left = await seed.sync.query('SELECT 1 FROM auth.push_subscription WHERE id = $1', [id]);
    expect(left.rowCount).toBe(0);

    const p = await seed.person();
    const d2 = await device(p);
    const id2 = await appSub(p, d2);
    await seed.sync.query('DELETE FROM auth.person WHERE id = $1', [p]);
    const left2 = await seed.sync.query('SELECT 1 FROM auth.push_subscription WHERE id = $1', [
      id2,
    ]);
    expect(left2.rowCount).toBe(0);
  });

  it('065: a device has at most one subscription and a token hash at most one row', async () => {
    const d = await device(personA);
    const token = fcmToken();
    await appSub(personA, d, token);
    expect(await code(appSub(personA, d))).toBe('23505');
    const d2 = await device(personA);
    expect(await code(appSub(personA, d2, token))).toBe('23505');
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = ANY($1)', [[d, d2]]);
  });

  it('065: a subscription cannot name a device of another person', async () => {
    const dB = await device(personB);
    expect(await code(appSub(personA, dB))).toBe('23503');
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [dB]);
  });

  it('065: a web row needs endpoint and both keys and no device token; an app row the reverse; a malformed token, an http endpoint, a short key are refused', async () => {
    const d = await device(personA);
    const ep = (s: string) => `https://fcm.googleapis.com/fcm/send/${s}`;
    const web = (
      endpoint: string | null,
      p256: string | null,
      key: string | null,
      expo: string | null = null,
    ) =>
      auth.query(
        `INSERT INTO auth.push_subscription
           (person_id, device_id, platform, token_hash, device_token, endpoint, p256dh, auth_key)
         VALUES ($1, $2, 'web', $3, $4, $5, $6, $7)`,
        [personA, d, hash(randomUUID()), expo, endpoint, p256, key],
      );
    const app = (platform: string, token: string | null, endpoint: string | null = null) =>
      auth.query(
        `INSERT INTO auth.push_subscription
           (person_id, device_id, platform, token_hash, device_token, endpoint, p256dh, auth_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          personA,
          d,
          platform,
          hash(randomUUID()),
          token,
          endpoint,
          endpoint && P256,
          endpoint && AUTH_KEY,
        ],
      );
    for (const p of [
      web(null, P256, AUTH_KEY),
      web(ep('1'), null, AUTH_KEY),
      web(ep('1'), P256, null),
      web(ep('1'), P256, AUTH_KEY, fcmToken()),
      web('http://fcm.googleapis.com/fcm/send/1', P256, AUTH_KEY),
      web(ep('1'), P256.slice(1), AUTH_KEY),
      web(ep('1'), P256, AUTH_KEY.slice(1)),
      app('ios', null),
      app('ios', 'PushToken[abc]'),
      app('ios', fcmToken()),
      app('ios', apnsToken().toUpperCase()),
      app('android', 'ExponentPushToken[abc]'),
      app('android', fcmToken(), ep('2')),
      app('windows', fcmToken()),
    ])
      expect(await code(p)).toBe('23514');
    await web(ep('ok'), P256, AUTH_KEY);
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [d]);
    const d2 = await device(personA);
    await auth.query(
      `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
       VALUES ($1, $2, 'ios', $3, $4)`,
      [personA, d2, hash(randomUUID()), apnsToken()],
    );
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [d2]);
    await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [d]);
  });

  it('065: core.notify_message takes channel push and a delivered map; an unknown channel is refused', async () => {
    const n = await seed.sync.query<{ id: string }>(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date)
       VALUES ($1, 'invoice', $2, 'IN', '1', '2026-11-22') RETURNING id`,
      [firmA, `IN:${seed.run}`],
    );
    const note = n.rows[0]?.id;
    const r = await seed.sync.query<{ delivered: Record<string, string> }>(
      `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing)
       VALUES ($1, $2, $3, 'push', false) RETURNING delivered`,
      [note, firmA, personA],
    );
    expect(r.rows[0]?.delivered).toEqual({});
    await seed.sync.query(
      `UPDATE core.notify_message SET delivered = delivered || $2::jsonb
        WHERE notification_id = $1 AND channel = 'push'`,
      [note, JSON.stringify({ [randomUUID()]: new Date().toISOString() })],
    );
    expect(
      await code(
        seed.sync.query(
          `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing)
           VALUES ($1, $2, $3, 'sms', false)`,
          [note, firmA, personA],
        ),
      ),
    ).toBe('23514');
  });

  it('065: dealer.notify_pref takes orders; an unknown group is still refused', async () => {
    await seed.sync.query('SELECT 1'); // the API writes settings; the owner role proves the check
    await seed.admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents,orders}')`,
      [firmA, personA],
    );
    expect(
      await code(
        seed.admin.query(
          `UPDATE dealer.notify_pref SET enabled = '{documents,sms}' WHERE firm_id = $1 AND person_id = $2`,
          [firmA, personA],
        ),
      ),
    ).toBe('23514');
  });

  it('065: portal_auth reads core.push_channel and cannot write it; portal_api cannot read it; portal_sync upserts it; a public key on the app row is refused', async () => {
    await seed.sync.query(
      `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
       VALUES ('web', 'fake', $1, now()), ('app', 'off', NULL, now())
       ON CONFLICT (channel) DO UPDATE SET mode = EXCLUDED.mode, public_key = EXCLUDED.public_key,
         seen_at = EXCLUDED.seen_at`,
      [P256],
    );
    const r = await auth.query<{ channel: string }>(
      'SELECT channel, mode, public_key, seen_at FROM core.push_channel ORDER BY channel',
    );
    expect(r.rows.map((x) => x.channel)).toEqual(['app', 'web']);
    expect(await code(auth.query(`UPDATE core.push_channel SET mode = 'live'`))).toBe('42501');
    expect(await code(auth.query(`DELETE FROM core.push_channel`))).toBe('42501');
    expect(await code(api.query('SELECT * FROM core.push_channel'))).toBe('42501');
    expect(
      await code(
        seed.sync.query(`UPDATE core.push_channel SET public_key = $1 WHERE channel = 'app'`, [
          P256,
        ]),
      ),
    ).toBe('23514');
    expect(
      await code(
        seed.sync.query(`UPDATE core.push_channel SET mode = 'expo' WHERE channel = 'app'`),
      ),
    ).toBe('23514');
  });

  it('065: there is no ticket table (Ruling 330: dead tokens come in the answer)', async () => {
    const r = await seed.admin.query(`SELECT to_regclass('core.push_ticket') AS t`);
    expect((r.rows[0] as { t: string | null }).t).toBe(null);
  });

  it('071: portal_auth raises push_token_rebound once per pair a day and 5 an hour in all; portal_api cannot (security review 30-11)', async () => {
    await seed.admin.query(`DELETE FROM audit.alert WHERE code = 'push_token_rebound'`);
    const raise = async (from: string, to: string) =>
      (
        await auth.query<{ ok: boolean }>('SELECT auth.raise_push_token_rebound($1, $2) AS ok', [
          from,
          to,
        ])
      ).rows[0]?.ok;
    const [a, b] = [randomUUID(), randomUUID()];
    expect(await raise(a, b)).toBe(true);
    expect(await raise(a, b)).toBe(false);
    expect(await raise(b, a)).toBe(false);
    for (let i = 0; i < 4; i++) expect(await raise(randomUUID(), randomUUID())).toBe(true);
    expect(await raise(randomUUID(), randomUUID())).toBe(false);
    const rows = await seed.admin.query<{ severity: number; detail: Record<string, string> }>(
      `SELECT severity, detail FROM audit.alert WHERE code = 'push_token_rebound' ORDER BY id`,
    );
    expect(rows.rows.length).toBe(5);
    expect(rows.rows[0]).toEqual({ severity: 2, detail: { fromPersonId: a, toPersonId: b } });
    expect(await code(api.query('SELECT auth.raise_push_token_rebound($1, $2)', [a, b]))).toBe(
      '42501',
    );
    await seed.admin.query(`DELETE FROM audit.alert WHERE code = 'push_token_rebound'`);
  });

  it('schema.ts mirrors the new tables and columns', async () => {
    for (const t of [schema.pushSubscription, schema.pushChannel, schema.notifyMessage]) {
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
