import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { OutsideTrafficWatch } from '../src/outside-traffic/watch.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Incident 07-12-2026: no request from the internet for 2 hours, every internal check green.
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');
const config = { windowMinutes: 20, startHour: 8, endHour: 22 };
const watch = () => new OutsideTrafficWatch({ pool: sync, log, config });

// IST = UTC + 5:30. 15:00Z = 20:30 IST.
const at = (hhmmZ: string) => new Date(`2026-12-07T${hhmmZ}:00Z`);
const traffic = (hhmmZ: string, n = 5) =>
  admin.query(
    `INSERT INTO audit.outside_traffic (minute, n) VALUES ($1, $2)
     ON CONFLICT (minute) DO UPDATE SET n = EXCLUDED.n`,
    [at(hhmmZ), n],
  );
const alerts = async () =>
  (
    await admin.query<{ code: string; severity: number; detail: Record<string, unknown> }>(
      'SELECT code, severity, detail FROM audit.alert ORDER BY id',
    )
  ).rows;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_outside_traffic');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('TRUNCATE audit.outside_traffic, audit.alert');
});

describe('no outside visitors alert', () => {
  it('stays quiet while traffic flows', async () => {
    await traffic('15:00');
    await traffic('15:10');
    expect(await watch().runOnce(at('15:15'))).toBe('none');
    expect(await alerts()).toEqual([]);
  });

  it('raises one severity 1 alert after the window is empty, then dedupes', async () => {
    await traffic('15:00'); // 20:30 IST
    expect(await watch().runOnce(at('15:10'))).toBe('none'); // 10 minutes: window not empty yet
    expect(await watch().runOnce(at('15:25'))).toBe('alerted'); // last seen 25 minutes ago
    expect(await watch().runOnce(at('15:30'))).toBe('none');
    expect(await watch().runOnce(at('15:35'))).toBe('none');
    const rows = await alerts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: 'no_outside_traffic', severity: 1 });
    expect(rows[0]?.detail).toMatchObject({
      windowMinutes: 20,
      lastSeenAt: at('15:00').toISOString(),
    });
  });

  it('records the end when traffic returns, once, with start and end', async () => {
    await traffic('15:00');
    await watch().runOnce(at('15:25'));
    await traffic('16:55');
    expect(await watch().runOnce(at('17:00'))).toBe('restored');
    expect(await watch().runOnce(at('17:05'))).toBe('none');
    const rows = await alerts();
    expect(rows.map((r) => r.code)).toEqual(['no_outside_traffic', 'outside_traffic_restored']);
    expect(rows[1]?.detail).toMatchObject({
      outageFrom: at('15:00').toISOString(),
      outageTo: at('16:55').toISOString(),
      downMinutes: 115,
    });
  });

  it('a second outage after recovery alerts again', async () => {
    await traffic('15:00');
    await watch().runOnce(at('15:25'));
    await traffic('15:40');
    await watch().runOnce(at('15:42'));
    expect(await watch().runOnce(at('16:05'))).toBe('alerted');
    expect((await alerts()).map((r) => r.code)).toEqual([
      'no_outside_traffic',
      'outside_traffic_restored',
      'no_outside_traffic',
    ]);
  });

  it('is silent outside business hours (before 08:00 and from 22:00 IST)', async () => {
    await traffic('16:00'); // 21:30 IST
    expect(await watch().runOnce(at('16:40'))).toBe('none'); // 22:10 IST
    await admin.query('TRUNCATE audit.outside_traffic');
    await traffic('01:00'); // 06:30 IST
    expect(await watch().runOnce(at('01:40'))).toBe('none'); // 07:10 IST
    expect(await alerts()).toEqual([]);
  });

  it('is silent on a quiet day: no outside request yet that IST day, or no data at all', async () => {
    expect(await watch().runOnce(at('15:00'))).toBe('none'); // nothing ever recorded
    await admin.query(`INSERT INTO audit.outside_traffic VALUES ('2026-12-06T16:00:00Z', 9)`); // 21:30 IST on the 6th
    expect(await watch().runOnce(at('04:00'))).toBe('none'); // 09:30 IST on the 7th
    expect(await alerts()).toEqual([]);
  });

  it('deletes counts older than 3 days', async () => {
    await admin.query(`INSERT INTO audit.outside_traffic VALUES ('2026-12-01T10:00:00Z', 9)`);
    await watch().runOnce(at('15:00'));
    const { rows } = await admin.query('SELECT 1 FROM audit.outside_traffic');
    expect(rows).toHaveLength(0);
  });
});

describe('NO_VISITORS_* settings', () => {
  const base = (over: Record<string, string> = {}) => loadConfig({ ...baseEnv, ...over });
  it('defaults: on, 20 minutes, 08:00 to 22:00', () => {
    expect(base().noVisitors).toEqual({
      enabled: true,
      windowMinutes: 20,
      startHour: 8,
      endHour: 22,
    });
  });
  it('kill switch and overrides', () => {
    expect(
      base({
        NO_VISITORS_ALERT: 'false',
        NO_VISITORS_WINDOW_MINUTES: '30',
        NO_VISITORS_HOURS_START: '9',
        NO_VISITORS_HOURS_END: '21',
      }).noVisitors,
    ).toEqual({ enabled: false, windowMinutes: 30, startHour: 9, endHour: 21 });
  });
  it('refuses bad values', () => {
    expect(() => base({ NO_VISITORS_WINDOW_MINUTES: '2' })).toThrow();
    expect(() => base({ NO_VISITORS_HOURS_START: '22', NO_VISITORS_HOURS_END: '8' })).toThrow();
  });
});

const baseEnv: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL_SYNC: 'postgres://x:y@localhost:5432/z',
  REDIS_URL: 'redis://localhost:6379',
  SYNC_HEALTH_PORT: '3001',
  SAP_SQL_HOST: 'h',
  SAP_SQL_DB: 'd',
  SAP_SQL_USER: 'u',
  SAP_SQL_PASSWORD: 'p',
  OTP_SENDER: 'fake',
  MAILER: 'fake',
};
