import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildHealthServer } from '../src/health.js';
import { devInboxSource } from '../src/notify/dev-inbox.js';
import { FakeWhatsAppSender } from '../src/notify/whatsapp.js';

const base = {
  DATABASE_URL_SYNC: 'postgres://u:p@localhost:5432/d',
  REDIS_URL: 'redis://localhost:6379',
  SYNC_HEALTH_PORT: '4101',
  SAP_SQL_HOST: 'sap.invalid',
  SAP_SQL_DB: 'db',
  SAP_SQL_USER: 'u',
  SAP_SQL_PASSWORD: 'p',
};
const fakes = { ...base, NODE_ENV: 'test', OTP_SENDER: 'fake', MAILER: 'fake' };
const real = {
  ...base,
  NODE_ENV: 'production',
  OTP_SENDER: 'whatsapp',
  MAILER: 'smtp',
  WA_PHONE_NUMBER_ID: '1234567890',
  WA_ACCESS_TOKEN: 'token',
  WA_API_VERSION: 'v21.0',
  WA_TEMPLATE_OTP: 'otp',
  WA_TEMPLATE_LOGIN_ALERT: 'login',
  WA_TEMPLATE_PROVISIONING: 'prov',
  WA_TEMPLATE_SECURITY_ALERT: 'sec',
  WA_LANGUAGE: 'en',
  SMTP_URL: 'smtps://user:pass@smtp.example.invalid:465',
  MAIL_FROM: 'portal@example.invalid',
  ALERT_MOBILES: '+919000000001,+919000000002',
  ALERT_EMAILS: 'sec@example.invalid',
  BACKOFFICE_PHONE: '+919000000003',
};

describe('worker config', () => {
  it('loads fakes in test and the real providers in production', () => {
    const t = loadConfig(fakes);
    expect(t.otpSender).toBe('fake');
    expect(t.mailer).toBe('fake');
    const p = loadConfig(real);
    expect(p.otpSender).toBe('whatsapp');
    expect(p.whatsapp?.templates).toEqual({
      otp: 'otp',
      login_alert: 'login',
      provisioning_notice: 'prov',
      security_alert: 'sec',
    });
    expect(p.alertMobiles).toEqual(['+919000000001', '+919000000002']);
    expect(p.alertEmails).toEqual(['sec@example.invalid']);
    expect(p.backofficePhone).toBe('+919000000003');
  });

  it('config refuses fake senders in production and bypass keys anywhere', () => {
    expect(() => loadConfig({ ...real, OTP_SENDER: 'fake' })).toThrow(/OTP_SENDER/);
    expect(() => loadConfig({ ...real, MAILER: 'fake' })).toThrow(/MAILER/);
    expect(() => loadConfig({ ...fakes, NODE_ENV: undefined })).toThrow(/OTP_SENDER/);
    expect(() => loadConfig({ ...fakes, NODE_ENV: 'staging' })).toThrow(/OTP_SENDER/);
    for (const key of ['OTP_BYPASS', 'FIXED_OTP', 'test_otp', 'MY_OTP_OVERRIDE', 'LOGIN_BYPASS_X'])
      for (const env of [fakes, real])
        expect(() => loadConfig({ ...env, [key]: '' }), key).toThrow(/bypass/);
  });

  it('defaults to the real providers, which need their settings', () => {
    const noChoice: Record<string, string> = { ...real };
    delete noChoice['OTP_SENDER'];
    delete noChoice['MAILER'];
    expect(loadConfig(noChoice).otpSender).toBe('whatsapp');
    expect(loadConfig(noChoice).mailer).toBe('smtp');
    for (const key of ['WA_ACCESS_TOKEN', 'WA_TEMPLATE_OTP', 'SMTP_URL', 'MAIL_FROM'])
      expect(() => loadConfig({ ...real, [key]: '' }), key).toThrow(new RegExp(key));
  });

  it('production needs a back-office number and somewhere to send alerts', () => {
    expect(() => loadConfig({ ...real, BACKOFFICE_PHONE: '' })).toThrow(/BACKOFFICE_PHONE/);
    expect(() => loadConfig({ ...real, ALERT_MOBILES: '', ALERT_EMAILS: '' })).toThrow(/ALERT_/);
    expect(() => loadConfig({ ...real, ALERT_MOBILES: '9000000001' })).toThrow(/ALERT_MOBILES/);
  });

  it('apps/sync-worker/.env.example as shipped loads', () => {
    const env: Record<string, string> = {};
    const file = new URL('../.env.example', import.meta.url);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m?.[1] !== undefined && m[2] !== undefined) env[m[1]] = m[2];
    }
    const c = loadConfig(env);
    expect(c.otpSender).toBe('fake');
    expect(c.nodeEnv).toBe('development');
  });
});

describe('dev inbox', () => {
  const checks = { checkRedis: async () => true, checkDb: async () => true };

  async function inboxStatus(env: Record<string, string | undefined>): Promise<number> {
    const config = loadConfig(env);
    const fake = new FakeWhatsAppSender();
    await fake.sendAuthCode('+919876543210', '01234567');
    const app = buildHealthServer(checks, devInboxSource(config, fake));
    const res = await app.inject({ method: 'GET', url: '/dev/inbox' });
    await app.close();
    return res.statusCode;
  }

  it('dev inbox is absent unless development with the fake sender', async () => {
    expect(await inboxStatus({ ...fakes, NODE_ENV: 'development' })).toBe(200);
    expect(await inboxStatus({ ...fakes, NODE_ENV: 'test' })).toBe(404);
    expect(await inboxStatus(real)).toBe(404);
    // A real sender in development: no inbox (nothing to show, and never a real code).
    expect(
      await inboxStatus({ ...real, NODE_ENV: 'development', ALERT_MOBILES: '', ALERT_EMAILS: '' }),
    ).toBe(404);
  });

  it('returns the last 20 messages of the fake, newest last', async () => {
    const config = loadConfig({ ...fakes, NODE_ENV: 'development' });
    const fake = new FakeWhatsAppSender();
    for (let i = 0; i < 25; i++)
      await fake.sendAuthCode('+919876543210', String(i).padStart(8, '0'));
    const app = buildHealthServer(checks, devInboxSource(config, fake));
    const res = await app.inject({ method: 'GET', url: '/dev/inbox' });
    await app.close();
    const body = res.json<{ messages: { code: string }[] }>();
    expect(body.messages).toHaveLength(20);
    expect(body.messages[0]?.code).toBe('00000005');
    expect(body.messages[19]?.code).toBe('00000024');
  });
});
