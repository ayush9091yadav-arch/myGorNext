import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAs, Seeder, useIsolatedDatabase } from './helpers/db.js';

// Migration 097: auth.device_info, what the app last said about its build and notification state.
let seed: Seeder;
let admin: pg.Client;
let auth: pg.Client;
let sync: pg.Client;
let api: pg.Client;
let person: string;
let device: string;

beforeAll(async () => {
  // Own database, migrated up to date: the shared dev database may lag behind.
  await useIsolatedDatabase('pr_devinfo');
  seed = await Seeder.open();
  [admin, auth, sync, api] = await Promise.all([
    connectAs('ADMIN'),
    connectAs('AUTH'),
    connectAs('SYNC'),
    connectAs('API'),
  ]);
  person = randomUUID();
  device = randomUUID();
  await admin.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Info test', 'active')`,
    [person, `+9199${Math.floor(10_000_000 + Math.random() * 89_999_999)}`],
  );
  await admin.query(
    `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
     VALUES ($1, $2, $3, 'Phone', 'app')`,
    [device, person, createHash('sha256').update(randomUUID()).digest()],
  );
});
afterAll(async () => {
  await admin.query('DELETE FROM auth.person WHERE id = $1', [person]);
  await Promise.all([admin.end(), auth.end(), sync.end(), api.end(), seed.close()]);
});

const ins = (o: Record<string, unknown> = {}) => {
  const v = {
    app_version: '1.1.0',
    build: '12',
    update_id: null,
    runtime_version: '1.1.0',
    os: 'ios',
    os_version: '19.2',
    push_capable: true,
    push_permission: 'undetermined',
    ...o,
  };
  return auth.query(
    `INSERT INTO auth.device_info (device_id, app_version, build, update_id, runtime_version, os,
                                   os_version, push_capable, push_permission)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (device_id) DO UPDATE SET push_permission = EXCLUDED.push_permission`,
    [
      device,
      v.app_version,
      v.build,
      v.update_id,
      v.runtime_version,
      v.os,
      v.os_version,
      v.push_capable,
      v.push_permission,
    ],
  );
};

describe('auth.device_info maker and model (099)', () => {
  it('are nullable, length and pattern checked, and covered by the same grants', async () => {
    await ins();
    await auth.query('UPDATE auth.device_info SET maker = $2, model = $3 WHERE device_id = $1', [
      device,
      'OnePlus',
      'KB2001',
    ]);
    const r = await sync.query('SELECT maker, model FROM auth.device_info WHERE device_id = $1', [
      device,
    ]);
    expect(r.rows[0]).toEqual({ maker: 'OnePlus', model: 'KB2001' });
    await expect(
      auth.query('UPDATE auth.device_info SET model = $2 WHERE device_id = $1', [device, '<b>']),
    ).rejects.toThrow();
  });
});

describe('auth.device_info', () => {
  it('the login role writes and updates its row; the worker reads; the API role has nothing', async () => {
    await ins();
    await ins({ push_permission: 'granted' });
    const r = await sync.query(
      'SELECT push_permission FROM auth.device_info WHERE device_id = $1',
      [device],
    );
    expect(r.rows).toEqual([{ push_permission: 'granted' }]);
    await expect(sync.query(`UPDATE auth.device_info SET os = 'ios'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(sync.query('DELETE FROM auth.device_info')).rejects.toThrow(/permission denied/);
    await expect(auth.query('DELETE FROM auth.device_info')).rejects.toThrow(/permission denied/);
    await expect(api.query('SELECT 1 FROM auth.device_info')).rejects.toThrow(/permission denied/);
  });

  it('refuses values outside the allowed shapes', async () => {
    await admin.query('DELETE FROM auth.device_info');
    for (const bad of [
      { app_version: 'latest' },
      { build: 'x'.repeat(21) },
      { update_id: 'nope' },
      { os: 'windows' },
      { os_version: '<b>' },
      { push_permission: 'maybe' },
    ])
      await expect(ins(bad), JSON.stringify(bad)).rejects.toThrow(/check/);
  });

  it('is removed with its trusted device', async () => {
    await ins();
    await admin.query('DELETE FROM auth.trusted_device WHERE id = $1', [device]);
    const r = await admin.query('SELECT 1 FROM auth.device_info WHERE device_id = $1', [device]);
    expect(r.rowCount).toBe(0);
  });
});
