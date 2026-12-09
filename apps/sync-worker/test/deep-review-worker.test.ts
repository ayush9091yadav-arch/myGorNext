/**
 * Deep review 09-12-2026 (worker and integrations): the review's proofs, kept as regression tests
 * for the fixes (Ruling 549). Each `it` asserts what the code SHOULD do.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CatalogueSync } from '../src/catalogue/sync.js';
import { type CatalogueSource, SourceUnavailable } from '../src/catalogue/source.js';
import {
  DeliveryFeedError,
  type DeliveryFeedRow,
  type DeliverySource,
} from '../src/deliveries/source.js';
import { syncFirmDeliveries, syncFreshDeliveries } from '../src/deliveries/sync.js';
import { createLogger } from '../src/logger.js';
import { mailableDetail } from '../src/notify/alert-dispatcher.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { MessageDispatcher } from '../src/notify/message-dispatcher.js';
import { OtpDispatcher } from '../src/notify/otp-dispatcher.js';
import { FakeWhatsAppSender, SendFailed } from '../src/notify/whatsapp.js';
import { orderAlert } from '../src/orders/push.js';
import { JobWatch, dailyAtIst, every, runSteps } from '../src/schedule.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

const log = createLogger({ write: () => undefined }, 'debug');
let sync: pg.Pool;
let auth: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;

beforeAll(async () => {
  const db = await useIsolatedDatabase('review');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  seed = new Seeder(sync);
});

afterAll(async () => {
  await Promise.all([sync.end(), auth.end(), admin.end()]);
  await release();
});

const alerts = async (code: string) =>
  (
    await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM audit.alert WHERE code = $1', [
      code,
    ])
  ).rows[0]!.n;
const anyAlerts = async () =>
  (await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM audit.alert')).rows[0]!.n;

describe('R1 login codes: a failing WhatsApp sender raises otp_send_failing', () => {
  it('every login code fails (token revoked: HTTP 401) and an alert is raised', async () => {
    await admin.query('TRUNCATE audit.alert');
    const firm = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, firm, 'owner');
    const binding = createHash('sha256').update(randomBytes(32)).digest();
    const r = await auth.query<{ outcome: string }>(
      'SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)',
      [p.mobile, 'ip-r1', 'net-r1', binding],
    );
    expect(r.rows[0]?.outcome).toBe('accepted');
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(401));
    const otp = new OtpDispatcher({ pool: sync, sender: wa, log });
    expect(await otp.runOnce()).toBe(1);
    const st = await admin.query<{ send_state: string }>(
      'SELECT send_state FROM otp.challenge ORDER BY created_at DESC LIMIT 1',
    );
    expect(st.rows[0]?.send_state).toBe('failed');
    // Was: nothing raised; the partner just never got a code.
    const a = await admin.query<{ severity: number; detail: unknown }>(
      `SELECT severity, detail FROM audit.alert WHERE code = 'otp_send_failing'`,
    );
    expect(a.rows).toEqual([{ severity: 1, detail: { reason: 'http_401', count: 1 } }]);
  });
});

describe('R2 account notices: one message_send_failed alert per cause, with a count', () => {
  it('three rows failing for the same reason raise one alert, not three', async () => {
    await admin.query('TRUNCATE audit.alert');
    const firm = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, firm, 'owner');
    for (let i = 0; i < 3; i++)
      await admin.query(
        `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('provisioning_notice', $1, $2)`,
        [p.id, { change: 'user_added', firmIds: [firm], toPerson: true, effectiveAt: null }],
      );
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(404)); // template not approved
    let clock = new Date('2026-12-09T05:00:00Z');
    const d = new MessageDispatcher({
      pool: sync,
      whatsapp: wa,
      mailer: new FakeMailer(),
      log,
      backofficePhone: '+910000000000',
      now: () => clock,
    });
    for (let i = 0; i < 6; i++) {
      await d.runOnce();
      clock = new Date(clock.getTime() + 61 * 60_000);
    }
    // Was: 3 alert e-mails for one cause (live: 76 between 03-12 and 07-12).
    expect(await alerts('message_send_failed')).toBe(1);
  });
});

/** A delivery feed that fails like a revoked key. */
class FailingDelivery implements DeliverySource {
  states(): Promise<DeliveryFeedRow[]> {
    return Promise.reject(new DeliveryFeedError('http_401'));
  }
}
class EmptyDelivery implements DeliverySource {
  states(): Promise<DeliveryFeedRow[]> {
    return Promise.resolve([]);
  }
}

async function invoiceFirm(): Promise<{ firm: string; doc: string }> {
  const firm = await seed.firm();
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
     VALUES ($1, 'IN', 13, 1, '5001', '2026-12-01', 100, false) RETURNING id`,
    [firm],
  );
  return { firm, doc: r.rows[0]!.id };
}

describe('R3 delivery feed: failing for every store, and an empty answer', () => {
  it('the fast pass resolves and nothing is alerted when every store fails', async () => {
    await admin.query('TRUNCATE audit.alert');
    await invoiceFirm();
    const now = () => new Date('2026-12-09T06:00:00Z');
    // Was: resolved, so `every` counted the run good and worker_watch never saw it.
    await expect(
      syncFreshDeliveries({ pool: sync, source: new FailingDelivery(), log, now }),
    ).rejects.toThrow();
    expect(await alerts('delivery_feed_failing')).toBe(1);
    // once a day
    await expect(
      syncFreshDeliveries({ pool: sync, source: new FailingDelivery(), log, now }),
    ).rejects.toThrow();
    expect(await alerts('delivery_feed_failing')).toBe(1);
  });

  it('a full pass with an empty answer clears every delivered state already shown', async () => {
    const { firm, doc } = await invoiceFirm();
    await sync.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'delivered', '2026-12-03', '2026-12-03T10:00:00Z')`,
      [doc, firm],
    );
    const now = () => new Date('2026-12-09T06:00:00Z');
    const r = await syncFirmDeliveries({ pool: sync, source: new EmptyDelivery(), log, now }, firm);
    // Was: one empty answer (a Sales Connect glitch) un-delivered every invoice.
    expect(r.cleared).toBe(0);
  });
});

class DownCatalogue implements CatalogueSource {
  readonly photoHosts = ['local'];
  feed(): Promise<unknown> {
    return Promise.reject(new SourceUnavailable(503));
  }
  photo(): Promise<Buffer> {
    return Promise.reject(new Error('unused'));
  }
}

describe('R4 catalogue feed down: no alert from the sync (main.ts then swallows the error)', () => {
  it('a 5xx run fails, and raises catalogue_stale once the prices on show are 6 hours old', async () => {
    await admin.query('TRUNCATE audit.alert');
    // Fresh prices: the failed run raises nothing yet (the job watch sees the failure).
    await admin.query(
      `INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, now() - interval '1 hour', 30)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
    );
    await expect(
      new CatalogueSync({ pool: sync, source: new DownCatalogue(), log }).run(),
    ).rejects.toBeInstanceOf(SourceUnavailable);
    expect(await anyAlerts()).toBe(0);
    await admin.query(`UPDATE catalogue.sync_state SET synced_at = now() - interval '7 hours'`);
    const s = new CatalogueSync({ pool: sync, source: new DownCatalogue(), log });
    await expect(s.run()).rejects.toBeInstanceOf(SourceUnavailable);
    expect(await alerts('catalogue_stale')).toBe(1);
  });
});

describe('R5 job watch coverage', () => {
  it('daily jobs (purges, provisioning digest) are registered with the watch', () => {
    const watch = new JobWatch();
    const t = dailyAtIst('purge_login_records', 3, 0, async () => undefined, log, watch);
    t.stop();
    expect(watch.all().map((s) => s.name)).toContain('purge_login_records');
  });

  it('the catalogue job (steps: catalogue, offers, letters, pickup) counts a failed step as failing', async () => {
    const watch = new JobWatch();
    // As main.ts runBoth now: every step runs, then the run fails when any step failed.
    const ran: string[] = [];
    const job = () =>
      runSteps(
        [
          { name: 'catalogue_sync', run: () => Promise.reject(new Error('down')) },
          { name: 'offers_sync', run: async () => void ran.push('offers') },
        ],
        log,
      );
    const e = every('catalogue_sync', 10, job, log, watch);
    await new Promise((r) => setTimeout(r, 120));
    e.stop();
    await e.idle();
    expect(watch.all()[0]!.failuresInRow).toBeGreaterThan(0);
    expect(ran.length).toBeGreaterThan(0);
  });
});

describe('R6 order alerts', () => {
  it('a second refused order on the same day raises its own alert', async () => {
    await admin.query('TRUNCATE audit.alert');
    const t0 = new Date('2026-12-09T05:00:00Z');
    await orderAlert(sync, t0, 'order_push_refused', { count: 1, orders: [randomUUID()] });
    await orderAlert(sync, new Date(t0.getTime() + 3600_000), 'order_push_refused', {
      count: 1,
      orders: [randomUUID()],
    });
    expect(await alerts('order_push_refused')).toBe(2);
  });

  it('the same refused order again within the day is not a second alert', async () => {
    await admin.query('TRUNCATE audit.alert');
    const t0 = new Date('2026-12-09T05:00:00Z');
    const id = randomUUID();
    await orderAlert(sync, t0, 'order_push_refused', { count: 1, orders: [id] });
    await orderAlert(sync, new Date(t0.getTime() + 3600_000), 'order_push_refused', {
      count: 1,
      orders: [id],
    });
    expect(await alerts('order_push_refused')).toBe(1);
  });

  it('the alert e-mail names the orders (detail keys `orders` and `ids`)', () => {
    expect(mailableDetail('orders', [randomUUID()])).toBe(true);
    expect(mailableDetail('ids', [randomUUID()])).toBe(true);
    // uuids only: never a name or a number
    expect(mailableDetail('orders', ['Shop 9876543210'])).toBe(false);
  });
});

describe('Ruling 549: more of the review fixes', () => {
  it('R1b: transient send failures alert after 3 in a row, at most once an hour', async () => {
    await admin.query('TRUNCATE audit.alert');
    const wa = new FakeWhatsAppSender();
    wa.failWith(new SendFailed(503));
    const otp = new OtpDispatcher({ pool: sync, sender: wa, log });
    for (let i = 0; i < 4; i++) {
      // a person each: one number's resend wait must not hold the next code back
      const firm = await seed.firm();
      const p = await seed.person();
      await seed.membership(p.id, firm, 'owner');
      const r = await auth.query<{ outcome: string }>(
        'SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)',
        [
          p.mobile,
          `ip-r1b-${i}`,
          `net-r1b-${i}`,
          createHash('sha256').update(randomBytes(32)).digest(),
        ],
      );
      expect(r.rows[0]?.outcome).toBe('accepted');
      expect(await otp.runOnce()).toBe(1);
      // one 503 or two: no alert yet
      if (i < 2) expect(await alerts('otp_send_failing')).toBe(0);
    }
    const a = await admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.alert WHERE code = 'otp_send_failing'`,
    );
    expect(a.rows).toEqual([{ detail: { reason: 'http_503', count: 3 } }]);
  });

  it('finding 6: a deletion request open over 3 days is alerted, with its id', async () => {
    await admin.query('TRUNCATE audit.alert');
    const p = await seed.person();
    const r = await admin.query<{ id: string }>(
      `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms,
                                         last_owner_of, source, created_at)
       VALUES ($1, 'PU-WAIT', 'Partner One', '0000', '[]'::jsonb, '{}', 'app',
               now() - interval '4 days') RETURNING id`,
      [p.id],
    );
    const { accountDeletionWaiting } = await import('../src/account-deletion/waiting.js');
    expect(await accountDeletionWaiting(sync)).toBeGreaterThanOrEqual(1);
    await accountDeletionWaiting(sync);
    const a = await admin.query<{ detail: { requests: string[] } }>(
      `SELECT detail FROM audit.alert WHERE code = 'account_deletion_waiting'`,
    );
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]!.detail.requests).toContain(r.rows[0]!.id);
    await admin.query('DELETE FROM auth.deletion_request WHERE id = $1', [r.rows[0]!.id]);
  });

  it('finding 2: the feed-stale watch raises <feed>_stale once a day for an old feed', async () => {
    await admin.query('TRUNCATE audit.alert');
    await admin.query(
      `INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, now() - interval '8 hours', 30)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
    );
    const { FeedStaleWatch } = await import('../src/feed-stale.js');
    const w = new FeedStaleWatch({ pool: sync, log, feeds: ['catalogue', 'letters'] });
    expect(await w.runOnce()).toEqual(['catalogue']);
    expect(await w.runOnce()).toEqual([]);
    expect(await alerts('catalogue_stale')).toBe(1);
  });

  it('finding 9: an unsigned 400 from the issue receiver is retried, not final', async () => {
    const { HttpIssueReceiver } = await import('../src/issues/receiver.js');
    const r = new HttpIssueReceiver({
      url: 'https://sc.example/issue',
      keys: new Map([['k1', randomBytes(32)]]),
      fetch: () => Promise.resolve(new Response('<html>WAF</html>', { status: 400 })),
    });
    const answer = await r.send(randomUUID(), Buffer.from('{}'));
    expect(answer.kind).toBe('retry');
  });
});
