import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { AlertDispatcher } from '../src/notify/alert-dispatcher.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { MessageDispatcher } from '../src/notify/message-dispatcher.js';
import { OtpDispatcher } from '../src/notify/otp-dispatcher.js';
import { MetaCloudWhatsAppSender } from '../src/notify/whatsapp.js';
import { OutsideTrafficWatch } from '../src/outside-traffic/watch.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Owner 07-12-2026: "test notifications". These tests run the real dispatchers against a real
// database with the Meta client pointed at a recording fetch (never the network), and check the
// template name and the number of parameters of each message against the approved templates.
const TEMPLATES = {
  otp: 'gn_login_code',
  login_alert: 'gn_signin_alert',
  provisioning_notice: 'gn_account_notice',
  security_alert: 'gn_security_alert',
} as const;
const BACKOFFICE = '+919000000099';

let sync: pg.Pool;
let auth: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

interface Call {
  url: string;
  headers: Record<string, string>;
  body: {
    to: string;
    template: {
      name: string;
      language: { code: string };
      components: { type: string; sub_type?: string; parameters: { text: string }[] }[];
    };
  };
}
const calls: Call[] = [];
const fakeFetch = (async (url: string, init: RequestInit) => {
  calls.push({
    url,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(String(init.body)),
  });
  return new Response('{}', { status: 200 });
}) as unknown as typeof fetch;
const meta = () =>
  new MetaCloudWhatsAppSender({
    phoneNumberId: '111222333',
    accessToken: 'token-secret-xyz',
    apiVersion: 'v21.0',
    templates: TEMPLATES,
    language: 'en',
    fetch: fakeFetch,
  });
const bodyParams = (c: Call) =>
  c.body.template.components.find((x) => x.type === 'body')!.parameters.map((p) => p.text);

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_notif_e2e');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  seed = new Seeder(sync);
});
afterAll(async () => {
  await seed.close();
  await Promise.all([sync.end(), auth.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  calls.length = 0;
  lines.length = 0;
  await admin.query(
    'TRUNCATE auth.message_outbox, audit.alert, audit.outside_traffic, otp.challenge, otp.request_log',
  );
});

describe('WhatsApp templates and parameter counts (Meta payload)', () => {
  it('login code: gn_login_code, the code in the body and the copy-code button, never logged', async () => {
    const f = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, f, 'owner');
    const binding = createHash('sha256').update(randomBytes(32)).digest();
    await auth.query('SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)', [
      p.mobile,
      'ip-e2e-1',
      'net-e2e-1',
      binding,
    ]);
    await new OtpDispatcher({ pool: sync, sender: meta(), log }).runOnce();
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.url).toBe('https://graph.facebook.com/v21.0/111222333/messages');
    expect(c.body.template.name).toBe('gn_login_code');
    expect(c.body.to).toBe(p.mobile.replace(/^\+/, ''));
    const parts = c.body.template.components;
    expect(parts.map((x) => x.type)).toEqual(['body', 'button']);
    expect(parts[0]!.parameters).toHaveLength(1);
    expect(parts[1]!.parameters).toEqual(parts[0]!.parameters);
    expect(parts[0]!.parameters[0]!.text).toMatch(/^\d{6}$/);
    const out = lines.join('\n');
    expect(out).not.toContain(parts[0]!.parameters[0]!.text);
    expect(out).not.toContain('token-secret-xyz');
    expect(out).not.toContain(p.mobile.slice(1));
  });

  it('a blocked person asking for a code gets none', async () => {
    const f = await seed.firm();
    const p = await seed.person({ status: 'blocked' });
    await seed.membership(p.id, f, 'owner');
    await auth.query('SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)', [
      p.mobile,
      'ip-e2e-2',
      'net-e2e-2',
      createHash('sha256').update(randomBytes(32)).digest(),
    ]);
    await new OtpDispatcher({ pool: sync, sender: meta(), log }).runOnce();
    expect(calls).toHaveLength(0);
  });

  it('sign-in alert (new device and abroad): gn_signin_alert with ONE parameter, the back-office phone', async () => {
    const f = await seed.firm();
    const p = await seed.person({ email: 'p@example.com' });
    await seed.membership(p.id, f, 'owner');
    await auth.query('SELECT auth.queue_login_alert($1, $2, $3, $4)', [
      p.id,
      'Chrome on Windows',
      'Ahmedabad',
      '2026-12-07T06:00:00.000Z',
    ]);
    await admin.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('login_alert', $1, $2)`,
      [
        p.id,
        {
          deviceLabel: 'Chrome on Windows',
          city: null,
          at: '2026-12-07T06:05:00.000Z',
          abroad: 'AE',
        },
      ],
    );
    const mail = new FakeMailer();
    await new MessageDispatcher({
      pool: sync,
      whatsapp: meta(),
      mailer: mail,
      log,
      backofficePhone: BACKOFFICE,
    }).runOnce();
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.body.template.name).toBe('gn_signin_alert');
      expect(bodyParams(c)).toEqual([BACKOFFICE]);
    }
    expect(mail.sent.map((m) => m.subject).sort()).toEqual([
      'myGroNext: new login',
      'myGroNext: used from outside India',
    ]);
    expect(lines.join('\n')).not.toContain('token-secret-xyz');
  });

  it('provisioning notice: gn_account_notice with 4 parameters to the Owners of that store only', async () => {
    const mine = await seed.firm();
    const other = await seed.firm();
    const o1 = await seed.person();
    const o2 = await seed.person();
    const blockedOwner = await seed.person({ status: 'blocked' });
    const stranger = await seed.person();
    await seed.membership(o1.id, mine, 'owner');
    await seed.membership(o2.id, mine, 'accounts');
    await seed.membership(blockedOwner.id, mine, 'owner');
    await seed.membership(stranger.id, other, 'owner');
    const person = await seed.person({ name: 'New Buyer' });
    await admin.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('provisioning_notice', $1, $2)`,
      [person.id, { change: 'user_added', firmIds: [mine], toPerson: false, effectiveAt: null }],
    );
    await new MessageDispatcher({
      pool: sync,
      whatsapp: meta(),
      mailer: new FakeMailer(),
      log,
      backofficePhone: BACKOFFICE,
    }).runOnce();
    expect(calls.map((c) => c.body.to)).toEqual([o1.mobile.replace(/^\+/, '')]);
    expect(calls[0]!.body.template.name).toBe('gn_account_notice');
    expect(bodyParams(calls[0]!)).toEqual(['New user added', 'New Buyer', 'now', BACKOFFICE]);
  });

  it('security alerts incl. no_outside_traffic and outside_traffic_restored: gn_security_alert with 4 parameters, ids and codes only', async () => {
    const watch = new OutsideTrafficWatch({
      pool: sync,
      log,
      config: { windowMinutes: 20, startHour: 8, endHour: 22 },
    });
    const at = (hhmmZ: string) => new Date(`2026-12-07T${hhmmZ}:00Z`);
    await admin.query(`INSERT INTO audit.outside_traffic (minute, n) VALUES ($1, 5)`, [
      at('15:00'),
    ]);
    expect(await watch.runOnce(at('15:25'))).toBe('alerted');
    await admin.query(`INSERT INTO audit.outside_traffic (minute, n) VALUES ($1, 5)`, [
      at('15:40'),
    ]);
    expect(await watch.runOnce(at('15:41'))).toBe('restored');
    const mail = new FakeMailer();
    await new AlertDispatcher({
      pool: sync,
      whatsapp: meta(),
      mailer: mail,
      log,
      mobiles: ['+919000000001'],
      emails: ['ops@example.com'],
    }).runOnce();
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.body.template.name).toBe('gn_security_alert');
      const p = bodyParams(c);
      expect(p).toHaveLength(4);
      expect(p[0]).toMatch(/^\d+$/);
      expect(['no_outside_traffic', 'outside_traffic_restored']).toContain(p[1]);
      expect(p[2]).toMatch(/^severity [123]$/);
      expect(p[3]).toMatch(/^\d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    }
    expect(mail.sent.map((m) => m.subject)).toEqual([
      expect.stringMatching(/severity 1 alert no_outside_traffic #\d+$/),
      expect.stringMatching(/severity 2 alert outside_traffic_restored #\d+$/),
    ]);
    // The restored e-mail may carry the id of the alert it closes, nothing else free-form.
    expect(mail.sent[1]!.text).toMatch(/alertId: \d+/);
    expect(mail.sent[1]!.text).not.toMatch(/outageFrom|downMinutes/);
  });

  it('the token goes only in the header, to graph.facebook.com', () => {
    void meta().sendTemplate('+919000000001', 'security_alert', ['1', 'x', 'severity 1', 't']);
    expect(calls[0]!.url.startsWith('https://graph.facebook.com/')).toBe(true);
    expect(calls[0]!.url).not.toContain('token-secret');
    expect(calls[0]!.headers['authorization']).toBe('Bearer token-secret-xyz');
  });
});
