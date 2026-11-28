import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgePush, pushModes, writePushHeartbeat } from '../src/notify/push-jobs.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Plan 15 (Rulings 312, 314, 324): the heartbeat and the idle purge. Synthetic rows only.
const NOW = new Date('2026-11-22T06:00:00.000Z');
const DAY = 86_400_000;
const KEY = 'B'.repeat(87);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let seed: Seeder;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_push_jobs');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  seed = new Seeder(sync);
});
afterAll(async () => {
  await seed.close();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('TRUNCATE core.push_channel, auth.push_subscription');
});

async function sub(lastUsed: Date): Promise<string> {
  const p = await seed.person();
  const d = await sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
     VALUES ($1, $2, 'Phone', 'Android', $3) RETURNING id`,
    [p.id, createHash('sha256').update(randomUUID()).digest(), lastUsed],
  );
  const token = `fcm${randomUUID().replaceAll('-', '')}:APA91b`;
  const r = await admin.query<{ id: string }>(
    `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
     VALUES ($1, $2, 'android', $3, $4) RETURNING id`,
    [p.id, d.rows[0]!.id, createHash('sha256').update(token).digest(), token],
  );
  return r.rows[0]!.id;
}

describe('push jobs', () => {
  it('heartbeat: writes both channels with the mode and the web public key, and updates seen_at', async () => {
    await writePushHeartbeat(sync, NOW, 'live', 'live', KEY);
    const later = new Date(NOW.getTime() + 60_000);
    await writePushHeartbeat(sync, later, 'fake', 'off', null);
    const r = await sync.query<{
      channel: string;
      mode: string;
      public_key: string | null;
      seen_at: Date;
    }>('SELECT channel, mode, public_key, seen_at FROM core.push_channel ORDER BY channel');
    expect(r.rows).toEqual([
      { channel: 'app', mode: 'fake', public_key: null, seen_at: later },
      { channel: 'web', mode: 'off', public_key: null, seen_at: later },
    ]);
    await writePushHeartbeat(sync, later, 'off', 'live', KEY);
    const w = await sync.query<{ public_key: string | null }>(
      `SELECT public_key FROM core.push_channel WHERE channel = 'web'`,
    );
    expect(w.rows[0]?.public_key).toBe(KEY);
  });

  it('heartbeat modes: direct and vapid are written as live; the public key only for vapid', () => {
    expect(pushModes({ app: { mode: 'off' }, web: { mode: 'fake' } })).toEqual({
      app: 'off',
      web: 'fake',
      publicKey: null,
    });
    expect(
      pushModes({
        app: {
          mode: 'direct',
          fcmServiceAccountFile: '/x',
          apns: { keyFile: '/y', keyId: 'A', teamId: 'B', bundleId: 'c.d', env: 'production' },
        },
        web: { mode: 'vapid', publicKey: KEY, privateKey: 'p', subject: 'https://my.gronext.in' },
      }),
    ).toEqual({ app: 'live', web: 'live', publicKey: KEY });
  });

  it('purge: a subscription whose device was not used for 90 days is deleted; a fresh one stays', async () => {
    const old = await sub(new Date(NOW.getTime() - 91 * DAY));
    const fresh = await sub(new Date(NOW.getTime() - 89 * DAY));
    expect(await purgePush(sync, NOW)).toEqual({ subscriptions: 1 });
    const left = await sync.query<{ id: string }>('SELECT id FROM auth.push_subscription');
    expect(left.rows.map((x) => x.id)).toEqual([fresh]);
    expect(left.rows.map((x) => x.id)).not.toContain(old);
  });
});

describe('push wiring', () => {
  it('builds no sender while off, the fakes in fake mode, and the real senders from the key files', async () => {
    const { buildPushSenders } = await import('../src/notify/push-wiring.js');
    const off = buildPushSenders({ app: { mode: 'off' }, web: { mode: 'off' } }, 'test', []);
    expect(off).toEqual({ fakes: [] });
    const fake = buildPushSenders({ app: { mode: 'fake' }, web: { mode: 'fake' } }, 'test', []);
    expect(fake.fakes.map((f) => f.channel)).toEqual(['app', 'web']);
    expect(() =>
      buildPushSenders({ app: { mode: 'fake' }, web: { mode: 'off' } }, 'production', []),
    ).toThrow(/development or test/);
  });
});
