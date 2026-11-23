import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OTP_GLOBAL_DAILY_CAP } from '@mygronext/shared';
import { loadConfig } from '../src/config.js';
import { applyOtpDailyCap } from '../src/login-cap.js';
import { useIsolatedDatabase } from './helpers/db.js';

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_cap');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 1 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
});

afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

const capNow = async () =>
  (await admin.query<{ c: number }>('SELECT otp_daily_cap AS c FROM auth.login_control')).rows[0]
    ?.c;
const audits = async () =>
  (
    await admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.event WHERE action = 'login.otp_daily_cap' ORDER BY id`,
    )
  ).rows.map((r) => r.detail);

describe('OTP_GLOBAL_DAILY_CAP (Ruling 391)', () => {
  it('defaults to 2000 and is configurable', () => {
    const base = {
      DATABASE_URL_SYNC: 'postgres://x/y',
      REDIS_URL: 'redis://x',
      SYNC_HEALTH_PORT: '4100',
      SAP_SQL_HOST: 'h',
      SAP_SQL_DB: 'd',
      SAP_SQL_USER: 'u',
      SAP_SQL_PASSWORD: 'p',
      NODE_ENV: 'test',
      OTP_SENDER: 'fake',
      MAILER: 'fake',
    };
    expect(loadConfig(base).otpDailyCap).toBe(OTP_GLOBAL_DAILY_CAP);
    expect(loadConfig({ ...base, OTP_GLOBAL_DAILY_CAP: '' }).otpDailyCap).toBe(2000);
    expect(loadConfig({ ...base, OTP_GLOBAL_DAILY_CAP: '3500' }).otpDailyCap).toBe(3500);
    expect(() => loadConfig({ ...base, OTP_GLOBAL_DAILY_CAP: '0' })).toThrow(
      /OTP_GLOBAL_DAILY_CAP/,
    );
  });

  it('the worker writes it at start, audited and logged only when it changes', async () => {
    const warned: unknown[] = [];
    const log = { warn: (o: unknown) => void warned.push(o) };
    await admin.query(`DELETE FROM audit.event WHERE action = 'login.otp_daily_cap'`);
    expect(await capNow()).toBe(OTP_GLOBAL_DAILY_CAP);
    expect(await applyOtpDailyCap(sync, OTP_GLOBAL_DAILY_CAP, log)).toBe(2000);
    expect(await audits()).toEqual([]);
    expect(warned).toEqual([]);

    expect(await applyOtpDailyCap(sync, 3000, log)).toBe(2000);
    expect(await capNow()).toBe(3000);
    expect(await audits()).toEqual([{ was: 2000, now: 3000 }]);
    expect(warned).toEqual([{ was: 2000, now: 3000 }]);

    expect(await applyOtpDailyCap(sync, 2000, log)).toBe(3000);
    expect(await capNow()).toBe(2000);
    await expect(applyOtpDailyCap(sync, 0, log)).rejects.toThrow(/positive/);
  });
});
