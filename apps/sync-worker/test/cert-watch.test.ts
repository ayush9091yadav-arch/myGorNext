import { EventEmitter } from 'node:events';
import type { ConnectionOptions, TLSSocket } from 'node:tls';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CERT_ALERT_DAYS, CertWatch, certNotAfter } from '../src/cert-watch.js';
import { mailableDetail } from '../src/notify/alert-dispatcher.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Review 09-12 (web/infra M3): the daily certificate check. Fixed clock; no network.
const NOW = new Date('2026-12-09T03:30:00.000Z');
const DAY = 86_400_000;
const TARGET = { host: 'my.example.test', port: 443, address: '192.0.2.10' };

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('cert_watch');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE audit.alert');
});

const alerts = async () =>
  (
    await admin.query<{ code: string; severity: number; detail: Record<string, unknown> }>(
      'SELECT code, severity, detail FROM audit.alert ORDER BY id',
    )
  ).rows;
const watch = (read: () => Promise<Date>, now = NOW) =>
  new CertWatch({ pool: sync, log, target: TARGET, now: () => now, read });

describe('cert_watch', () => {
  it(`alerts once a day under ${CERT_ALERT_DAYS} days left, and not before`, async () => {
    expect(await watch(async () => new Date(NOW.getTime() + 84 * DAY)).runOnce()).toBe(84);
    expect(await alerts()).toEqual([]);
    const soon = async () => new Date(NOW.getTime() + 20.5 * DAY);
    expect(await watch(soon).runOnce()).toBe(20);
    expect(await watch(soon, new Date(NOW.getTime() + 3_600_000)).runOnce()).toBe(20);
    expect(await alerts()).toEqual([
      { code: 'cert_expiring', severity: 2, detail: { kind: 'public', days: 20 } },
    ]);
    // the next day it is said again
    await watch(soon, new Date(NOW.getTime() + DAY)).runOnce();
    expect((await alerts()).length).toBe(2);
    // the alert's detail may be e-mailed as it is (no host name in it)
    for (const [k, v] of Object.entries({ kind: 'public', days: 20 }))
      expect(mailableDetail(k, v), k).toBe(true);
  });

  it('an expired certificate says 0 days; one that cannot be read raises cert_check_failed', async () => {
    expect(await watch(async () => new Date(NOW.getTime() - DAY)).runOnce()).toBe(0);
    expect(
      await watch(async () => {
        throw new Error('connect ECONNREFUSED');
      }).runOnce(),
    ).toBeNull();
    expect((await alerts()).map((a) => [a.code, a.detail])).toEqual([
      ['cert_expiring', { kind: 'public', days: 0 }],
      ['cert_check_failed', { kind: 'public' }],
    ]);
  });

  it('reads the served certificate by name (SNI) from the given address, without trusting it', async () => {
    let seen: ConnectionOptions | undefined;
    const fake = (cert: Record<string, unknown> | null, fail?: Error) =>
      ((opts: ConnectionOptions, done: () => void) => {
        seen = opts;
        const s = Object.assign(new EventEmitter(), {
          getPeerCertificate: () => cert,
          destroy: () => undefined,
        }) as unknown as TLSSocket;
        setTimeout(() => (fail ? s.emit('error', fail) : done()), 0);
        return s;
      }) as Parameters<typeof certNotAfter>[1];
    const at = await certNotAfter(TARGET, fake({ valid_to: 'Mar  3 12:00:00 2027 GMT' }));
    expect(at.toISOString()).toBe('2027-03-03T12:00:00.000Z');
    expect(seen).toMatchObject({
      host: '192.0.2.10',
      port: 443,
      servername: 'my.example.test',
      rejectUnauthorized: false,
    });
    await expect(certNotAfter(TARGET, fake({}))).rejects.toThrow('no certificate');
    await expect(certNotAfter(TARGET, fake(null, new Error('boom')))).rejects.toThrow('boom');
  });
});
