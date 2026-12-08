import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runAdmin } from '../src/cli/admin.js';
import { createLogger } from '../src/logger.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// admin devices:report (push reach, owner 08-12-2026): app phones, what they reported, counts.
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let out: string[] = [];
const log = createLogger({ write: () => undefined }, 'debug');
const NOW = new Date('2026-12-08T06:00:00.000Z');
const UPDATE = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';

beforeAll(async () => {
  const db = await useIsolatedDatabase('pr_devices');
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
  await admin.query('TRUNCATE auth.trusted_device CASCADE');
});

const run = (argv: string[]) =>
  runAdmin(argv, {
    db: sync,
    sap: { query: () => Promise.resolve([]) },
    log,
    now: () => NOW,
    stderr: (t) => void out.push(t),
    stdout: (t) => void out.push(t),
  });

async function device(
  personId: string,
  o: {
    ua?: string;
    used?: string;
    report?: Partial<{
      appVersion: string;
      build: string | null;
      updateId: string | null;
      capable: boolean;
      permission: string;
    }>;
    registered?: boolean;
  } = {},
) {
  const d = await sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
     VALUES ($1, $2, 'Phone', $3, $4) RETURNING id`,
    [personId, createHash('sha256').update(randomUUID()).digest(), o.ua ?? 'app', o.used ?? NOW],
  );
  const id = d.rows[0]!.id;
  if (o.report !== undefined) {
    const r = o.report;
    await admin.query(
      `INSERT INTO auth.device_info (device_id, app_version, build, update_id, runtime_version,
                                     os, os_version, push_capable, push_permission)
       VALUES ($1, $2, $3, $4, '1.1.0', 'android', '16', $5, $6)`,
      [
        id,
        r.appVersion ?? '1.1.0',
        r.build ?? '12',
        r.updateId ?? null,
        r.capable ?? true,
        r.permission ?? 'undetermined',
      ],
    );
  }
  if (o.registered === true)
    await admin.query(
      `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
       VALUES ($1, $2, 'android', $3, $4)`,
      [
        personId,
        id,
        createHash('sha256').update(id).digest(),
        `tok${randomUUID().replaceAll('-', '')}:APA91bSECRET`,
      ],
    );
}

describe('admin devices:report', () => {
  it('lists app phones with their report, then counts by version and push state', async () => {
    const firm = await seed.firm();
    const a = await seed.person({ name: 'Asha' });
    const b = await seed.person({ name: 'Bala' });
    const c = await seed.person({ name: 'Chitra' });
    const gone = await seed.person({ name: 'Blocked', status: 'blocked' });
    for (const p of [a, b, c, gone]) await seed.membership(p.id, firm, 'owner');
    await device(a.id, { report: { permission: 'granted', updateId: UPDATE }, registered: true });
    await device(a.id, {
      report: { capable: false, permission: 'unknown', appVersion: '1.0.1', build: '9' },
    });
    await device(b.id, { report: { permission: 'denied' } });
    await device(c.id); // an older app that never reported
    await device(c.id, { ua: 'chrome' }); // a browser: not listed
    await device(c.id, { used: '2026-01-01T00:00:00Z' }); // too old for 30 days
    await device(gone.id, { report: {} }); // a blocked person: not listed
    expect(await run(['devices:report'])).toBe(0);
    const text = out.join('');
    expect(text).toContain('Asha (…');
    expect(text).not.toContain('Blocked');
    expect(text).toContain('| 1.1.0 | 12 | 0b1c2d3e | yes | granted | yes |');
    expect(text).toContain('| 1.0.1 | 9 | embedded | no | unknown | no |');
    expect(text).toContain('App phones used in the last 30 days: 4');
    expect(text).toContain('People: 3');
    expect(text).toContain('  1.1.0 (12): 2');
    expect(text).toContain('  1.0.1 (9): 1');
    expect(text).toContain('  no report: 1');
    expect(text).toContain('  push on (registered): 1');
    expect(text).toContain('  can get push, the phone said no: 1');
    expect(text).toContain('  this build cannot get push: 1');
    expect(text).toContain('  no report (older app, not opened since): 1');
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain(a.mobile);
  });

  it('--summary prints the counts only; --days widens the window; bad --days is a usage error', async () => {
    const firm = await seed.firm();
    const a = await seed.person();
    await seed.membership(a.id, firm, 'owner');
    await device(a.id, { used: '2026-10-01T00:00:00Z', report: {} });
    expect(await run(['devices:report', '--summary'])).toBe(0);
    expect(out.join('')).toContain('App phones used in the last 30 days: 0');
    expect(out.join('')).not.toContain('store | person');
    out = [];
    expect(await run(['devices:report', '--days', '90', '--summary'])).toBe(0);
    expect(out.join('')).toContain('App phones used in the last 90 days: 1');
    out = [];
    expect(await run(['devices:report', '--days', '0'])).toBe(2);
  });
});
