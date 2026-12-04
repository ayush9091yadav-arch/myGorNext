import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runAdmin } from '../src/cli/admin.js';
import { createLogger } from '../src/logger.js';
import { FakePushSender } from '../src/notify/push-sender.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// admin push:test <mobile>: one test push to every device of the person with that number.
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let out: string[] = [];
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const NOW = new Date('2026-12-04T06:00:00.000Z');
const TOKENS: string[] = [];

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_admin_push');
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
  out = [];
  lines.length = 0;
  await admin.query('TRUNCATE auth.push_subscription, audit.event CASCADE');
});

const hash = (s: string) => createHash('sha256').update(s).digest();
async function sub(
  personId: string,
  platform: 'android' | 'ios' | 'web' = 'android',
): Promise<string> {
  const d = await sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
     VALUES ($1, $2, 'Phone', 'Android', now()) RETURNING id`,
    [personId, hash(randomUUID())],
  );
  const token =
    platform === 'web'
      ? `https://fcm.googleapis.com/fcm/send/SECRET${randomUUID()}`
      : platform === 'ios'
        ? (randomUUID() + randomUUID()).replaceAll('-', '')
        : `tok${randomUUID().replaceAll('-', '')}:APA91bSECRET`;
  TOKENS.push(token);
  const r = await admin.query<{ id: string }>(
    `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token,
                                         endpoint, p256dh, auth_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      personId,
      d.rows[0]!.id,
      platform,
      hash(token),
      platform === 'web' ? null : token,
      platform === 'web' ? token : null,
      platform === 'web' ? 'B'.repeat(87) : null,
      platform === 'web' ? 'a'.repeat(22) : null,
    ],
  );
  return r.rows[0]!.id;
}
const run = (argv: string[], push?: { app?: FakePushSender; web?: FakePushSender }) =>
  runAdmin(argv, {
    db: sync,
    sap: { query: () => Promise.resolve([]) },
    log,
    now: () => NOW,
    stderr: (t) => void out.push(t),
    stdout: (t) => void out.push(t),
    ...(push !== undefined && { push }),
  });
const fakes = () => ({
  app: new FakePushSender('test', 'app'),
  web: new FakePushSender('test', 'web'),
});

describe('admin push:test', () => {
  it('sends one test push to every device of the person with that number, and says how many took it', async () => {
    const firm = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, firm, 'owner');
    await sub(p.id, 'android');
    await sub(p.id, 'ios');
    await sub(p.id, 'web');
    const other = await seed.person();
    await sub(other.id);
    const f = fakes();
    // the number in any of the usual spellings
    for (const arg of [p.mobile, p.mobile.slice(3), `0${p.mobile.slice(3)}`]) {
      out = [];
      expect(await run(['push:test', arg], f), arg).toBe(0);
      expect(out.join('')).toBe('Test push: 3 sent, 0 failed, 0 dead device(s) removed.\n');
    }
    expect(f.app.pushes).toHaveLength(6);
    expect(f.web.pushes).toHaveLength(3);
    expect(f.app.pushes[0]).toMatchObject({
      title: 'Test notification',
      body: 'This is a test from GroNext.',
      data: { firm },
    });
    // the other person's device was never touched
    const custom = await run(['push:test', p.mobile, '--title', 'Hello', '--body', 'Test body'], f);
    expect(custom).toBe(0);
    expect(f.app.pushes.at(-1)).toMatchObject({ title: 'Hello', body: 'Test body' });
    // an audit event, last four digits only, never a token
    const a = await admin.query<{ action: string; detail: Record<string, unknown> }>(
      `SELECT action, detail FROM audit.event WHERE action = 'admin.push_test'`,
    );
    expect(a.rows).toHaveLength(4);
    expect(a.rows[0]?.detail).toEqual({
      mobileLast4: p.mobile.slice(-4),
      sent: 3,
      failed: 0,
      removed: 0,
    });
    const text = JSON.stringify(a.rows) + lines.join('') + out.join('');
    for (const t of TOKENS) expect(text).not.toContain(t);
    expect(text).not.toContain(p.mobile);
  });

  it('a dead token is removed, as the real send does; a failing device is counted', async () => {
    const p = await seed.person();
    await seed.membership(p.id, await seed.firm(), 'owner');
    const dead = await sub(p.id, 'android');
    const bad = await sub(p.id, 'ios');
    const ok = await sub(p.id, 'android');
    const f = fakes();
    f.app.failFor(dead, { status: 'gone' });
    f.app.failFor(bad, { status: 'failed', reason: 'unavailable' });
    expect(await run(['push:test', p.mobile], f)).toBe(0);
    expect(out.join('')).toBe('Test push: 1 sent, 1 failed, 1 dead device(s) removed.\n');
    const left = await admin.query<{ id: string }>(
      'SELECT id FROM auth.push_subscription ORDER BY id',
    );
    expect(left.rows.map((r) => r.id).sort()).toEqual([bad, ok].sort());
  });

  it('says so, and exits 1, when push is off, the number is unknown or has no device', async () => {
    const p = await seed.person();
    expect(await run(['push:test', p.mobile])).toBe(1);
    expect(out.join('')).toBe('Push is off here: no push sender is configured.\n');
    out = [];
    expect(await run(['push:test', p.mobile], {})).toBe(1);
    out = [];
    expect(await run(['push:test', '+919000000001'], fakes())).toBe(1);
    expect(out.join('')).toBe('No active person has this number.\n');
    out = [];
    expect(await run(['push:test', p.mobile], fakes())).toBe(1);
    expect(out.join('')).toBe('The person has no phone or browser registered for push.\n');
    const blocked = await seed.person({ status: 'blocked' });
    await sub(blocked.id);
    out = [];
    expect(await run(['push:test', blocked.mobile], fakes())).toBe(1);
    expect(out.join('')).toBe('No active person has this number.\n');
  });

  it('refuses a bad number, a missing number and an over-long title or body (usage, exit 2)', async () => {
    const f = fakes();
    expect(await run(['push:test', '12345'], f)).toBe(2);
    expect(await run(['push:test'], f)).toBe(2);
    expect(await run(['push:test', '+14155550123'], f)).toBe(2);
    const p = await seed.person();
    expect(await run(['push:test', p.mobile, '--title', 'x'.repeat(81)], f)).toBe(2);
    expect(await run(['push:test', p.mobile, '--body', 'x'.repeat(121)], f)).toBe(2);
    expect(await run(['push:test', p.mobile, '--nope', 'x'], f)).toBe(2);
    expect(f.app.pushes).toEqual([]);
  });
});
