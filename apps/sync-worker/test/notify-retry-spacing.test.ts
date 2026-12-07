import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { AlertDispatcher } from '../src/notify/alert-dispatcher.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { MessageDispatcher } from '../src/notify/message-dispatcher.js';
import { FakeWhatsAppSender, SendFailed } from '../src/notify/whatsapp.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Review 07-12-2026 (notifications test): the login/provisioning notice and the security alert were
// retried on every run (5 s and 10 s), so a 30-second Meta outage used up all 5 tries. Retries are
// now spaced, like the notification messages (1, 5, 30, 60 minutes).
let sync: pg.Pool;
let auth: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');
const T0 = new Date('2026-12-07T06:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_retry_space');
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
});

describe('spaced retries', () => {
  it('a failed login notice waits 1, 5, 30, 60 minutes; the alert comes only after the fifth try', async () => {
    const f = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, f, 'owner');
    await auth.query('SELECT auth.queue_login_alert($1, $2, $3, $4)', [
      p.id,
      'Chrome on Windows',
      null,
      T0.toISOString(),
    ]);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    let now = T0;
    const d = new MessageDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: new FakeMailer(),
      log,
      backofficePhone: '+919000000099',
      now: () => now,
    });
    const attempts = async () =>
      (await admin.query<{ attempts: number }>('SELECT attempts FROM auth.message_outbox')).rows[0]!
        .attempts;
    const alerts = async () =>
      Number(
        (await admin.query<{ n: string }>('SELECT count(*) AS n FROM audit.alert')).rows[0]!.n,
      );

    await d.runOnce();
    expect(await attempts()).toBe(1);
    // Runs every 5 seconds must not burn tries.
    for (const s of [5, 10, 55]) {
      now = new Date(T0.getTime() + s * 1000);
      await d.runOnce();
    }
    expect(await attempts()).toBe(1);
    now = min(1);
    await d.runOnce();
    expect(await attempts()).toBe(2);
    now = min(1 + 4);
    await d.runOnce();
    expect(await attempts()).toBe(2); // needs 5 minutes after the second failure
    now = min(1 + 5);
    await d.runOnce();
    expect(await attempts()).toBe(3);
    now = min(6 + 30);
    await d.runOnce();
    expect(await attempts()).toBe(4);
    expect(await alerts()).toBe(0);
    now = min(36 + 60);
    await d.runOnce();
    expect(await attempts()).toBe(5);
    expect(await alerts()).toBe(1);
    now = min(500);
    await d.runOnce();
    expect(await attempts()).toBe(5);
    expect(await alerts()).toBe(1);
    // A recovery in the middle sends it once.
  });

  it('a security alert is retried after a pause, and still goes when Meta comes back', async () => {
    await admin.query(`INSERT INTO audit.alert (at, severity, code) VALUES ($1, 1, 'x_test')`, [
      T0,
    ]);
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    let now = T0;
    const d = new AlertDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: new FakeMailer(),
      log,
      mobiles: ['+919000000001'],
      emails: [],
      now: () => now,
    });
    await d.runOnce();
    const tries = async () => {
      const r = await admin.query<{ delivery: Record<string, { attempts: number }> }>(
        'SELECT delivery FROM audit.alert',
      );
      return Object.values(r.rows[0]!.delivery)[0]!.attempts;
    };
    expect(await tries()).toBe(1);
    for (let s = 10; s <= 50; s += 10) {
      now = new Date(T0.getTime() + s * 1000);
      await d.runOnce();
    }
    expect(await tries()).toBe(1);
    // Meta is back 2 minutes later: the alert is delivered, exactly once.
    wa.failWith(null);
    now = min(2);
    expect(await d.runOnce()).toBe(1);
    expect(wa.messages).toHaveLength(1);
    now = min(10);
    await d.runOnce();
    expect(wa.messages).toHaveLength(1);
  });
});
