import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { AlertDispatcher } from '../src/notify/alert-dispatcher.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { formatIst, MessageDispatcher } from '../src/notify/message-dispatcher.js';
import { FakeWhatsAppSender, SendFailed } from '../src/notify/whatsapp.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

const BACKOFFICE = '+919000000099';
let auth: pg.Pool;
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_msg');
  release = db.release;
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 1 });
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
});

afterAll(async () => {
  await seed.close();
  await Promise.all([auth.end(), sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  await admin.query('TRUNCATE auth.message_outbox, audit.alert');
  lines = [];
  clock = new Date('2026-12-07T06:00:00.000Z');
});

const AT = '2026-11-18T08:35:00.000Z'; // 14:05 IST

// A fake clock: retries are spaced (1, 5, 30, 60 minutes), so a test moves it past the wait.
let clock = new Date('2026-12-07T06:00:00.000Z');
const later = () => {
  clock = new Date(clock.getTime() + 2 * 3600_000);
};

/** Queues the row exactly as the API does (portal_auth, auth.queue_login_alert, 014). */
async function loginAlert(personId: string, city: string | null = 'Ahmedabad'): Promise<number> {
  await auth.query('SELECT auth.queue_login_alert($1, $2, $3, $4)', [
    personId,
    'Chrome on Windows',
    city,
    AT,
  ]);
  const r = await admin.query<{ id: string }>(
    'SELECT max(id) AS id FROM auth.message_outbox WHERE person_id = $1',
    [personId],
  );
  return Number(r.rows[0]?.id);
}

function dispatcher(wa: FakeWhatsAppSender, mail: FakeMailer) {
  return new MessageDispatcher({
    pool: sync,
    whatsapp: wa,
    mailer: mail,
    log,
    backofficePhone: BACKOFFICE,
    now: () => clock,
  });
}

describe('formatIst', () => {
  it('formats a UTC instant as dd-mm-yyyy HH:mm in IST', () => {
    expect(formatIst(new Date(AT))).toBe('18-11-2026 14:05');
    expect(formatIst(new Date('2026-12-31T20:00:00Z'))).toBe('01-01-2027 01:30');
  });
});

describe('MessageDispatcher', () => {
  it('login alert goes to the user and each firm Owner once, with email copy when on record', async () => {
    const a = await seed.firm();
    const b = await seed.firm();
    const inactive = await seed.firm({ active: false });
    const blockedLink = await seed.firm();
    const user = await seed.person({ email: 'user@example.com', name: 'Staff One' });
    const o1 = await seed.person({ email: 'owner1@example.com' }); // Owner of both firms
    const o2 = await seed.person(); // no email on record
    const o3 = await seed.person({ status: 'blocked', email: 'blocked@example.com' });
    const o4 = await seed.person({ email: 'inactive@example.com' });
    const o5 = await seed.person({ email: 'notmine@example.com' });
    const o6 = await seed.person({ email: 'removed@example.com' });
    await seed.membership(user.id, a, 'viewer');
    await seed.membership(user.id, b, 'accounts');
    await seed.membership(user.id, inactive, 'viewer');
    await seed.membership(user.id, blockedLink, 'viewer', 'blocked');
    await seed.membership(o1.id, a, 'owner');
    await seed.membership(o1.id, b, 'owner');
    await seed.membership(o2.id, b, 'owner');
    await seed.membership(o3.id, a, 'owner'); // blocked person
    await seed.membership(o4.id, inactive, 'owner'); // firm not active
    await seed.membership(o5.id, blockedLink, 'owner'); // the user's link to it is blocked
    await seed.membership(o6.id, a, 'owner', 'blocked'); // blocked Owner membership
    const id = await loginAlert(user.id);

    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    expect(await dispatcher(wa, mail).runOnce()).toBe(1);

    // owner 07-12-2026: the WhatsApp sign-in alert carries only the back-office phone
    const params = [BACKOFFICE];
    // Owner 09-12-2026: the WhatsApp goes only to the person who signed in; the store's owners
    // get the e-mail (which names the person) and no WhatsApp.
    expect(wa.messages.map((m) => m.to)).toEqual([user.mobile]);
    for (const m of wa.messages) {
      expect(m.kind).toBe('template');
      expect(m.template).toBe('login_alert');
      expect(m.params).toEqual(params);
    }
    expect(mail.sent.map((m) => m.to)).toEqual(
      expect.arrayContaining([['user@example.com'], ['owner1@example.com']]),
    );
    expect(mail.sent).toHaveLength(2);
    const ownerMail = mail.sent.find((m) => m.to[0] === 'owner1@example.com');
    expect(ownerMail?.text).toContain('Staff One');
    expect(ownerMail?.text).toContain('Chrome on Windows');
    expect(ownerMail?.text).toContain('18-11-2026 14:05');
    expect(ownerMail?.text).toContain(BACKOFFICE);
    const row = await admin.query<{ sent_at: Date | null; attempts: number }>(
      'SELECT sent_at, attempts FROM auth.message_outbox WHERE id = $1',
      [id],
    );
    expect(row.rows[0]?.sent_at).toBeInstanceOf(Date);
    // Sent once: a second run sends nothing.
    expect(await dispatcher(wa, mail).runOnce()).toBe(0);
    expect(wa.messages).toHaveLength(1);
  });

  it('an Owner who logs in gets one alert, not two; a missing city is empty', async () => {
    const f = await seed.firm();
    const owner = await seed.person();
    await seed.membership(owner.id, f, 'owner');
    await loginAlert(owner.id, null);
    const wa = new FakeWhatsAppSender();
    await dispatcher(wa, new FakeMailer()).runOnce();
    expect(wa.messages).toHaveLength(1);
    expect(wa.messages[0]?.params).toEqual([BACKOFFICE]);
  });

  it('security I2: a label or city outside the vocabulary is never sent; one severity-1 alert', async () => {
    const f = await seed.firm();
    const owner = await seed.person();
    await seed.membership(owner.id, f, 'owner');
    // Rows that did not come through queue_login_alert (an older API, a bypass).
    const bad = [
      { deviceLabel: 'URGENT call 9000000000 now', city: 'Ahmedabad', at: AT },
      { deviceLabel: 'Chrome on Windows', city: 'Call 9000000000', at: AT },
      { deviceLabel: 'Chrome on Windows', city: 'x'.repeat(41), at: AT },
      { deviceLabel: 'Chrome on Windows', city: null, at: 'not a date' },
    ];
    for (const p of bad)
      await admin.query(
        `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('login_alert', $1, $2)`,
        [owner.id, p],
      );
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    await dispatcher(wa, mail).runOnce();
    expect(wa.messages).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
    const rows = await admin.query<{ sent_at: Date | null; last_error: string | null }>(
      `SELECT sent_at, last_error FROM auth.message_outbox WHERE person_id = $1`,
      [owner.id],
    );
    for (const r of rows.rows) {
      expect(r.sent_at).not.toBeNull();
      expect(r.last_error).toBe('bad_params');
    }
    const alerts = await admin.query<{ severity: number; code: string }>(
      `SELECT severity, code FROM audit.alert WHERE code = 'login_alert_refused'`,
    );
    expect(alerts.rows).toHaveLength(bad.length);
    expect(alerts.rows.every((a) => a.severity === 1)).toBe(true);
  });

  it('Ruling 514: an abroad notice says "used from outside India" to the person and the Owners', async () => {
    const f = await seed.firm();
    const user = await seed.person({ email: 'user@example.com', name: 'Staff One' });
    const owner = await seed.person({ email: 'owner@example.com' });
    await seed.membership(user.id, f, 'viewer');
    await seed.membership(owner.id, f, 'owner');
    const dev = randomUUID();
    await admin.query(
      `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
       VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'Safari on iPhone', 'safari')`,
      [dev, user.id],
    );
    // Queued exactly as the API does (portal_auth, auth.queue_abroad_alert, 078).
    await auth.query('SELECT auth.queue_abroad_alert($1, $2, $3, $4)', [user.id, dev, 'AE', AT]);
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    expect(await dispatcher(wa, mail).runOnce()).toBe(1);
    // WhatsApp carries only the back-office phone and goes only to the person (owner
    // 09-12-2026, Ruling 538); the e-mail says where.
    expect(wa.messages.map((m) => m.to)).toEqual([user.mobile]);
    for (const m of wa.messages) {
      expect(m.template).toBe('login_alert');
      expect(m.params).toEqual([BACKOFFICE]);
    }
    const mine = mail.sent.find((m) => m.to[0] === 'user@example.com');
    expect(mine?.subject).toBe('myGroNext: used from outside India');
    expect(mine?.text).toContain(
      'Your myGroNext account was used from outside India (AE) on Safari on iPhone, 18-11-2026 14:05 IST.',
    );
    expect(mine?.text).toContain(BACKOFFICE);
    const theirs = mail.sent.find((m) => m.to[0] === 'owner@example.com');
    expect(theirs?.text).toContain('Staff One');
    expect(theirs?.text).toContain('outside India (AE)');
    for (const m of mail.sent) expect(m.text).not.toMatch(/\bfirm/i);
  });

  it('Ruling 514: an abroad row with India or a bad country is refused, never sent', async () => {
    const f = await seed.firm();
    const owner = await seed.person();
    await seed.membership(owner.id, f, 'owner');
    for (const abroad of ['IN', 'usa', 'U1', 7, ''])
      await admin.query(
        `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('login_alert', $1, $2)`,
        [owner.id, { deviceLabel: 'Chrome on Windows', city: null, at: AT, abroad }],
      );
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    await dispatcher(wa, mail).runOnce();
    expect(wa.messages).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
    const alerts = await admin.query(
      `SELECT 1 FROM audit.alert WHERE code = 'login_alert_refused'`,
    );
    expect(alerts.rowCount).toBe(5);
  });

  it('retries up to 5 attempts, then raises one alert and stops', async () => {
    const f = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, f, 'owner');
    const id = await loginAlert(p.id);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    const d = dispatcher(wa, new FakeMailer());
    for (let i = 0; i < 7; i++) {
      await d.runOnce();
      later();
    }
    const row = await admin.query<{ attempts: number; sent_at: Date | null; last_error: string }>(
      'SELECT attempts, sent_at, last_error FROM auth.message_outbox WHERE id = $1',
      [id],
    );
    expect(row.rows[0]).toEqual({ attempts: 5, sent_at: null, last_error: 'SendFailed: HTTP 503' });
    const alerts = await admin.query<{ severity: number; code: string; detail: unknown }>(
      'SELECT severity, code, detail FROM audit.alert',
    );
    expect(alerts.rows).toEqual([
      {
        severity: 2,
        code: 'message_send_failed',
        detail: { kind: 'login_alert', reason: 'http_503', count: 1, outboxIds: [id] },
      },
    ]);
    const text = lines.join('\n');
    expect(text).not.toContain(p.mobile.slice(1));
  });

  it('each recipient and channel is sent once: a retry resends only what failed', async () => {
    const f = await seed.firm();
    const p = await seed.person({ email: 'user@example.com' });
    const o = await seed.person({ email: 'owner@example.com' });
    await seed.membership(p.id, f, 'viewer');
    await seed.membership(o.id, f, 'owner');
    const id = await loginAlert(p.id);
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    // Ruling 538: the WhatsApp goes to the person only; the Owner gets the e-mail.
    wa.failFor(p.mobile, new SendFailed(500));
    mail.failFor('owner@example.com', new SendFailed(500));
    const d = dispatcher(wa, mail);
    await d.runOnce();
    // The user's WhatsApp failed, the Owner's email failed; the rest went out once.
    expect(wa.messages.map((m) => m.to)).toEqual([]);
    expect(mail.sent.map((m) => m.to[0])).toEqual(['user@example.com']);
    wa.failFor(p.mobile, null);
    mail.failFor('owner@example.com', null);
    later();
    await d.runOnce();
    expect(wa.messages.map((m) => m.to)).toEqual([p.mobile]);
    expect(mail.sent.map((m) => m.to[0])).toEqual(['user@example.com', 'owner@example.com']);
    const row = await admin.query<{ attempts: number; sent: boolean }>(
      'SELECT attempts, sent_at IS NOT NULL AS sent FROM auth.message_outbox WHERE id = $1',
      [id],
    );
    expect(row.rows[0]).toEqual({ attempts: 1, sent: true });
    await d.runOnce();
    expect(wa.messages).toHaveLength(1);
    expect(mail.sent).toHaveLength(2);
  });

  it('copies delivered before a failed final update are not resent', async () => {
    const f = await seed.firm();
    const p = await seed.person({ email: 'user@example.com' });
    await seed.membership(p.id, f, 'owner');
    await loginAlert(p.id);
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    // A pool whose "mark sent" update fails once, after every copy went out.
    let broken = true;
    const flaky = new Proxy(sync, {
      get(target, prop, receiver) {
        if (prop !== 'query') return Reflect.get(target, prop, receiver);
        return (sql: string, params?: unknown[]) => {
          if (broken && typeof sql === 'string' && sql.includes('sent_at = now()')) {
            broken = false;
            return Promise.reject(new Error('connection lost'));
          }
          return target.query(sql, params);
        };
      },
    }) as pg.Pool;
    await new MessageDispatcher({
      pool: flaky,
      whatsapp: wa,
      mailer: mail,
      log,
      backofficePhone: BACKOFFICE,
      now: () => clock,
    }).runOnce();
    expect(wa.messages).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
    later();
    await dispatcher(wa, mail).runOnce();
    expect(wa.messages).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
    const row = await admin.query<{ sent: boolean }>(
      'SELECT sent_at IS NOT NULL AS sent FROM auth.message_outbox',
    );
    expect(row.rows).toEqual([{ sent: true }]);
  });

  it('a WhatsApp outage still sends the email copies', async () => {
    const f = await seed.firm();
    const p = await seed.person({ email: 'user@example.com' });
    await seed.membership(p.id, f, 'owner');
    await loginAlert(p.id);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    const mail = new FakeMailer();
    await dispatcher(wa, mail).runOnce();
    expect(mail.sent.map((m) => m.to[0])).toEqual(['user@example.com']);
  });

  it('a provisioning notice goes to the named firms Owners and, when asked, the person', async () => {
    const f = await seed.firm();
    const owner = await seed.person({ email: 'own@example.com' });
    const user = await seed.person({ name: 'New Person', email: 'new@example.com' });
    await seed.membership(owner.id, f, 'owner');
    await seed.membership(user.id, f, 'viewer');
    await admin.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('provisioning_notice', $1, $2)`,
      [user.id, { change: 'contact_change', firmIds: [f], toPerson: true, effectiveAt: AT }],
    );
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    await dispatcher(wa, mail).runOnce();
    expect(wa.messages.map((m) => m.to).sort()).toEqual([owner.mobile, user.mobile].sort());
    for (const m of wa.messages) {
      expect(m.template).toBe('provisioning_notice');
      expect(m.params).toEqual([
        'Mobile or email change',
        'New Person',
        '18-11-2026 14:05',
        BACKOFFICE,
      ]);
    }
    expect(mail.sent.map((m) => m.to[0]).sort()).toEqual(['new@example.com', 'own@example.com']);
  });
});

describe('MessageDispatcher: provisioning notices to named persons', () => {
  it('notifyPersonIds reaches a blocked former Owner', async () => {
    const f = await seed.firm();
    const blocked = await seed.person({ status: 'blocked', email: 'old-owner@example.com' });
    const user = await seed.person({ name: 'Incoming Owner' });
    await seed.membership(blocked.id, f, 'owner', 'blocked');
    await admin.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('provisioning_notice', $1, $2)`,
      [
        user.id,
        {
          change: 'owner_change',
          firmIds: [f],
          toPerson: true,
          effectiveAt: AT,
          notifyPersonIds: [blocked.id],
        },
      ],
    );
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    await dispatcher(wa, mail).runOnce();
    expect(wa.messages.map((m) => m.to).sort()).toEqual([blocked.mobile, user.mobile].sort());
    expect(mail.sent.map((m) => m.to[0])).toEqual(['old-owner@example.com']);
  });
});

describe('AlertDispatcher', () => {
  it('sends unsent alerts to the alert mobiles and emails, with ids and codes only', async () => {
    const personId = randomUUID();
    const r = await admin.query<{ id: string }>(
      `INSERT INTO audit.alert (severity, code, detail, at)
       VALUES (1, 'otp_spray_breaker', $1, $2) RETURNING id`,
      [{ personId, mobileLast4: '4321', fails10m: 11 }, AT],
    );
    const id = r.rows[0]?.id ?? '';
    const wa = new FakeWhatsAppSender();
    const mail = new FakeMailer();
    const d = new AlertDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: mail,
      log,
      mobiles: ['+919000000001', '+919000000002'],
      emails: ['sec@example.com'],
    });
    expect(await d.runOnce()).toBe(1);
    expect(wa.messages.map((m) => m.to)).toEqual(['+919000000001', '+919000000002']);
    for (const m of wa.messages) {
      expect(m.template).toBe('security_alert');
      expect(m.params).toEqual([id, 'otp_spray_breaker', 'severity 1', '18-11-2026 14:05']);
    }
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.to).toEqual(['sec@example.com']);
    expect(mail.sent[0]?.subject).toContain('otp_spray_breaker');
    expect(mail.sent[0]?.text).toContain(personId);
    expect(mail.sent[0]?.text).not.toContain('4321');
    const row = await admin.query<{ sent_at: Date | null }>(
      'SELECT sent_at FROM audit.alert WHERE id = $1',
      [id],
    );
    expect(row.rows[0]?.sent_at).toBeInstanceOf(Date);
    expect(await d.runOnce()).toBe(0);
  });

  it('a quarantine alert email carries its fixed reason code, and nothing free-form', async () => {
    await admin.query(
      `INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'provisioning_quarantined', $1)`,
      [{ eventId: 'e-1', personRef: 'PU-1', reason: 'new_user_cap' }],
    );
    await admin.query(`INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'x_test', $1)`, [
      { reason: 'free text +919876543210' },
    ]);
    const mail = new FakeMailer();
    await new AlertDispatcher({
      pool: sync,
      whatsapp: new FakeWhatsAppSender(),
      mailer: mail,
      log,
      mobiles: [],
      emails: ['sec@example.com'],
    }).runOnce();
    const texts = mail.sent.map((m) => m.text).join('\n');
    expect(texts).toContain('reason: new_user_cap');
    expect(texts).not.toContain('9876543210');
  });

  it('push review 09-12 (finding 11): a push alert e-mail carries its channel and reason; free text never', async () => {
    await admin.query(
      `INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'push_sender_refused', $1)`,
      [{ channel: 'app', reason: 'credentials' }],
    );
    await admin.query(
      `INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'notify_send_failed', $1)`,
      [{ message_id: 'm-1', channel: 'push', reason: 'http_503' }],
    );
    await admin.query(
      `INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'notify_queue_stuck', $1)`,
      [{ stage: 'send', channel: 'push', count: 12, minutes: 31 }],
    );
    await admin.query(`INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'x_test', $1)`, [
      {
        channel: 'Call +919876543210',
        job: 'a b',
        kind: 'x9876543210',
        reason: 'token ya29.SECRETTOKEN',
        count: 'many',
        minutes: -1,
      },
    ]);
    const mail = new FakeMailer();
    await new AlertDispatcher({
      pool: sync,
      whatsapp: new FakeWhatsAppSender(),
      mailer: mail,
      log,
      mobiles: [],
      emails: ['sec@example.com'],
    }).runOnce();
    const byCode = (c: string) => mail.sent.find((m) => m.subject.includes(c))?.text ?? '';
    expect(byCode('push_sender_refused')).toContain('channel: app');
    expect(byCode('push_sender_refused')).toContain('reason: credentials');
    expect(byCode('notify_send_failed')).toContain('channel: push');
    expect(byCode('notify_send_failed')).toContain('reason: http_503');
    expect(byCode('notify_queue_stuck')).toContain('stage: send');
    expect(byCode('notify_queue_stuck')).toContain('minutes: 31');
    expect(byCode('notify_queue_stuck')).toContain('count: 12');
    const bad = byCode('x_test');
    for (const s of [
      '9876543210',
      'SECRET',
      'channel:',
      'job:',
      'kind:',
      'reason:',
      'count:',
      'minutes:',
    ])
      expect(bad).not.toContain(s);
  });

  it('snake-case id keys reach the e-mail (Ruling 100)', async () => {
    const firm = randomUUID();
    const doc = randomUUID();
    await admin.query(`INSERT INTO audit.alert (severity, code, detail) VALUES (3, 'x_test', $1)`, [
      { firm_id: firm, document_ids: [doc], expected: '1234.50', valid: 'no' },
    ]);
    const mail = new FakeMailer();
    await new AlertDispatcher({
      pool: sync,
      whatsapp: new FakeWhatsAppSender(),
      mailer: mail,
      log,
      mobiles: [],
      emails: ['sec@example.com'],
    }).runOnce();
    const text = mail.sent.map((m) => m.text).join('\n');
    expect(text).toContain(`firm_id: ${firm}`);
    expect(text).toContain(`document_ids: ${doc}`);
    expect(text).not.toContain('1234.50');
    expect(text).not.toContain('valid');
  });

  it('a failing second mobile never resends to the first; the alert counts as delivered', async () => {
    await admin.query(`INSERT INTO audit.alert (severity, code) VALUES (1, 'x_test')`);
    const wa = new FakeWhatsAppSender();
    wa.failFor('+919000000002', new SendFailed(500));
    const d = new AlertDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: new FakeMailer(),
      log,
      mobiles: ['+919000000001', '+919000000002'],
      emails: [],
      now: () => clock,
    });
    expect(await d.runOnce()).toBe(1);
    const sent = await admin.query<{ sent: boolean }>(
      'SELECT sent_at IS NOT NULL AS sent FROM audit.alert',
    );
    expect(sent.rows).toEqual([{ sent: true }]);
    for (let i = 0; i < 3; i++) {
      later();
      await d.runOnce();
    }
    expect(wa.messages.map((m) => m.to)).toEqual(['+919000000001']);
    wa.failFor('+919000000002', null);
    later();
    await d.runOnce();
    await d.runOnce();
    expect(wa.messages.map((m) => m.to)).toEqual(['+919000000001', '+919000000002']);
  });

  it('a WhatsApp outage still sends the alert email; each recipient is capped at 8 tries (Ruling 549)', async () => {
    await admin.query(`INSERT INTO audit.alert (severity, code) VALUES (1, 'x_test')`);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    const mail = new FakeMailer();
    const d = new AlertDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: mail,
      log,
      mobiles: ['+919000000001'],
      emails: ['a@example.com', 'b@example.com'],
      now: () => clock,
    });
    await d.runOnce();
    expect(mail.sent.map((m) => m.to)).toEqual([['a@example.com'], ['b@example.com']]);
    for (let i = 0; i < 11; i++) {
      later();
      await d.runOnce();
    }
    const state = await admin.query<{
      delivery: Record<string, { attempts: number; at: string | null }>;
      sent: boolean;
      done: boolean;
    }>(
      'SELECT delivery, sent_at IS NOT NULL AS sent, done_at IS NOT NULL AS done FROM audit.alert',
    );
    expect(state.rows[0]).toMatchObject({ sent: true, done: true });
    const tries = Object.entries(state.rows[0]?.delivery ?? {})
      .map(([k, v]) => ({
        channel: k.split(':')[0],
        attempts: v.attempts,
        delivered: v.at !== null,
      }))
      .sort((a, b) => `${a.channel}${a.attempts}`.localeCompare(`${b.channel}${b.attempts}`));
    expect(tries).toEqual([
      { channel: 'email', attempts: 1, delivered: true },
      { channel: 'email', attempts: 1, delivered: true },
      { channel: 'whatsapp', attempts: 8, delivered: false },
    ]);
    // Recipients are kept as hashes, never as numbers or addresses.
    expect(JSON.stringify(state.rows)).not.toMatch(/9000000001|example\.com/);
    wa.failWith(null);
    later();
    await d.runOnce();
    expect(wa.messages).toHaveLength(0);
  });

  it('a failed send leaves the alert for the next run', async () => {
    await admin.query(`INSERT INTO audit.alert (severity, code) VALUES (2, 'x_test')`);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(500));
    const d = new AlertDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: new FakeMailer(),
      log,
      mobiles: ['+919000000001'],
      emails: [],
      now: () => clock,
    });
    await d.runOnce();
    const row = await admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM audit.alert WHERE sent_at IS NULL',
    );
    expect(row.rows[0]?.n).toBe('1');
    wa.failWith(null);
    later();
    expect(await d.runOnce()).toBe(1);
  });
});
