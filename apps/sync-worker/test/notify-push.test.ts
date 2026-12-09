import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PUSH_DAILY_CAP,
  SCHEME_PUSH_GENERIC_BODY,
  canSeePushAmount,
  type Role,
} from '@mygronext/shared';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { NotificationMessages } from '../src/notify/messages.js';
import { FakeNotifySender } from '../src/notify/notify-sender.js';
import { FakePushSender } from '../src/notify/push-sender.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Plan 15 (Rulings 316-318, 321, 330): push as a channel of the notification outbox. Fixed clock
// 2026-11-22 11:30 IST. Every firm, person, token and endpoint is synthetic; the senders are fakes.
const NOW = new Date('2026-11-22T06:00:00.000Z');
const HOUR = 3600_000;

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let seed: Seeder;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_notify_push');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  seed = new Seeder(sync);
});
afterAll(async () => {
  await seed.close();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query(
    `TRUNCATE core.notify_message, dealer.notification, dealer.notify_pref, audit.alert,
              auth.push_subscription, catalogue.notify_settings CASCADE`,
  );
});

function setup(
  o: { app?: boolean; web?: boolean; wa?: boolean; mail?: boolean; deliveries?: boolean } = {},
) {
  const app = new FakePushSender('test', 'app');
  const web = new FakePushSender('test', 'web');
  const wa = new FakeNotifySender('test');
  const mailer = new FakeMailer();
  let now = NOW;
  const m = new NotificationMessages({
    pool: sync,
    log,
    deliveries: o.deliveries ?? false,
    ...(o.wa === true && { sender: wa }),
    ...(o.mail === true && { mailer }),
    push: {
      ...(o.app !== false && { app }),
      ...(o.web !== false && { web }),
    },
    now: () => now,
  });
  return {
    m,
    app,
    web,
    wa,
    mailer,
    setNow: (d: Date) => {
      now = d;
    },
  };
}

type Person = { id: string; mobile: string };
async function team() {
  const firm = await seed.firm();
  const out: Record<string, Person> = {};
  for (const role of ['owner', 'accounts', 'purchaser', 'viewer']) {
    out[role] = await seed.person({ email: `${role}@example.test` });
    await seed.membership(out[role].id, firm, role);
  }
  return { firm, ...out } as {
    firm: string;
    owner: Person;
    accounts: Person;
    purchaser: Person;
    viewer: Person;
  };
}

const hash = (s: string) => createHash('sha256').update(s).digest();
async function device(personId: string, lastUsed = NOW): Promise<string> {
  const r = await sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
     VALUES ($1, $2, 'Test phone', 'Android', $3) RETURNING id`,
    [personId, hash(randomUUID()), lastUsed],
  );
  return r.rows[0]!.id;
}
const TOKENS: string[] = [];
/** A subscription on a new device (the API writes these; admin stands in for it here). */
async function sub(
  personId: string,
  platform: 'android' | 'ios' | 'web' = 'android',
  lastUsed = NOW,
): Promise<string> {
  const d = await device(personId, lastUsed);
  const token =
    platform === 'android'
      ? `fcm${randomUUID().replaceAll('-', '')}:APA91bSECRET`
      : platform === 'ios'
        ? (randomUUID() + randomUUID()).replaceAll('-', '')
        : `https://fcm.googleapis.com/fcm/send/SECRET${randomUUID()}`;
  TOKENS.push(token);
  const r = await admin.query<{ id: string }>(
    `INSERT INTO auth.push_subscription
       (person_id, device_id, platform, token_hash, device_token, endpoint, p256dh, auth_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      personId,
      d,
      platform,
      hash(token),
      platform === 'web' ? null : token,
      platform === 'web' ? token : null,
      platform === 'web' ? 'B'.repeat(87) : null,
      platform === 'web' ? 'a'.repeat(22) : null,
    ],
  );
  return r.rows[0]!.id;
}

async function note(
  firm: string,
  o: { kind?: string; brand?: string; name?: string; createdAt?: Date; date?: string } = {},
): Promise<string> {
  const kind = o.kind ?? 'invoice';
  const global = kind === 'offer' || kind === 'launch';
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date,
                                      ref, brand, name, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      firm,
      kind,
      `${kind}:${Math.random().toString(36).slice(2, 10)}`,
      global ? null : kind === 'receipt' ? 'RCT' : 'IN',
      global ? null : '12345',
      o.date ?? '2026-11-22',
      global ? 'X-1' : null,
      global ? (o.brand ?? 'HP') : null,
      global ? (o.name ?? 'Thing') : null,
      o.createdAt ?? NOW,
    ],
  );
  return r.rows[0]!.id;
}

async function orderNote(firm: string, personId: string): Promise<{ n: string; order: string }> {
  const order = (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
         line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
       VALUES ($1, $2, 'owner', repeat('a', 64), 1, 1, '100.00', 'Shop', '{}', false)
       RETURNING id`,
      [firm, personId],
    )
  ).rows[0]!.id;
  const n = (
    await sync.query<{ id: string }>(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state, created_at)
       VALUES ($1, 'order', $2, $3, 'approved', $4) RETURNING id`,
      [firm, `order:${order}:approved`, order, NOW],
    )
  ).rows[0]!.id;
  return { n, order };
}

const rows = async () =>
  (
    await sync.query<{
      person_id: string;
      channel: string;
      state: string;
      reason: string | null;
      tries: number;
      delivered: Record<string, string>;
      next_at: Date;
    }>(
      `SELECT person_id, channel, state, reason, tries, delivered, next_at
         FROM core.notify_message ORDER BY person_id, channel`,
    )
  ).rows;
const pushRows = async () => (await rows()).filter((r) => r.channel === 'push');
const subs = async () =>
  (await sync.query<{ id: string }>('SELECT id FROM auth.push_subscription')).rows.map((r) => r.id);
const alerts = async () =>
  (
    await admin.query<{ code: string; detail: Record<string, unknown> }>(
      'SELECT code, detail FROM audit.alert ORDER BY id',
    )
  ).rows;

const setSettings = (
  types: Record<string, { push: boolean; in_app?: boolean; show_amounts?: boolean }>,
  quiet: [number, number] | null = null,
) =>
  admin.query(
    `INSERT INTO catalogue.notify_settings (id, synced_at, types, quiet_from, quiet_to)
     VALUES (true, now(), $1::jsonb, $2, $3)
     ON CONFLICT (id) DO UPDATE SET types = EXCLUDED.types, quiet_from = EXCLUDED.quiet_from,
       quiet_to = EXCLUDED.quiet_to`,
    [
      JSON.stringify(
        Object.fromEntries(
          Object.entries(types).map(([k, v]) => [k, { in_app: true, show_amounts: false, ...v }]),
        ),
      ),
      quiet?.[0] ?? null,
      quiet?.[1] ?? null,
    ],
  );

describe('push fan-out (Rulings 316, 317, 321)', () => {
  it('push: a notice becomes one push row for a person with a subscription and none for a person without', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.owner.id, 'web');
    const { m, app, web } = setup();
    await note(t.firm);
    await m.runOnce();
    const r = await pushRows();
    expect(r.map((x) => x.person_id)).toEqual([t.owner.id]);
    expect(r[0]?.state).toBe('sent');
    expect(app.pushes).toHaveLength(1);
    expect(web.pushes).toHaveLength(1);
  });

  it('push: nothing is fanned out to push while no push sender is given', async () => {
    const t = await team();
    await sub(t.owner.id);
    const wa = new FakeNotifySender('test');
    const m = new NotificationMessages({
      pool: sync,
      log,
      deliveries: false,
      sender: wa,
      now: () => NOW,
    });
    await note(t.firm);
    await m.runOnce();
    expect((await rows()).map((x) => x.channel)).toEqual([
      'whatsapp',
      'whatsapp',
      'whatsapp',
      'whatsapp',
    ]);
    const empty = new NotificationMessages({
      pool: sync,
      log,
      deliveries: false,
      push: {},
      now: () => NOW,
    });
    await note(t.firm);
    await empty.runOnce();
    expect(await pushRows()).toEqual([]);
  });

  it('push: the role decides: a receipt reaches Owner and Accounts only; an order reaches Owner and Purchaser only; a Viewer gets the invoice', async () => {
    const t = await team();
    for (const p of [t.owner, t.accounts, t.purchaser, t.viewer]) await sub(p.id);
    const { m, app } = setup();
    await note(t.firm, { kind: 'receipt' });
    await m.runOnce();
    const who = async () => new Set((await pushRows()).map((x) => x.person_id));
    expect(await who()).toEqual(new Set([t.owner.id, t.accounts.id]));
    await admin.query('TRUNCATE core.notify_message');
    const { order } = await orderNote(t.firm, t.owner.id);
    await m.runOnce();
    expect(await who()).toEqual(new Set([t.owner.id, t.purchaser.id]));
    await admin.query('TRUNCATE core.notify_message');
    await note(t.firm);
    await m.runOnce();
    expect((await who()).has(t.viewer.id)).toBe(true);
    expect(
      app.pushes.some(
        (p) => p.title === 'Order MG-' + order.slice(0, 8).toUpperCase() + ' approved',
      ),
    ).toBe(true);
    await admin.query('DELETE FROM dealer.order_request WHERE id = $1', [order]);
  });

  it('push: an order notice pushes and never makes a WhatsApp or e-mail row', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app, wa, mailer } = setup({ wa: true, mail: true });
    const { order } = await orderNote(t.firm, t.owner.id);
    await m.runOnce();
    expect((await rows()).map((x) => x.channel)).toEqual(['push']);
    expect(wa.messages).toEqual([]);
    expect(mailer.sent).toEqual([]);
    expect(app.pushes[0]?.body).toBe('GroNext approved your order request.');
    await admin.query('DELETE FROM dealer.order_request WHERE id = $1', [order]);
  });

  it('push (Ruling 544): offers and launches go to every registered phone whatever a saved choice says, at most 2 a week; WhatsApp still needs the group on', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.viewer.id);
    await sub(t.accounts.id); // no saved settings at all
    // an older app saved these: the owner without offers, the viewer with them
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents}')`,
      [t.firm, t.owner.id],
    );
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{offers,launches}')`,
      [t.firm, t.viewer.id],
    );
    const { m, app, wa } = setup({ wa: true });
    for (let i = 0; i < 3; i++) await note(t.firm, { kind: 'offer', brand: 'HP' });
    await m.runOnce();
    // three people with a phone, two pushes each (the third is the weekly cap)
    expect(app.pushes).toHaveLength(6);
    const r = await pushRows();
    for (const p of [t.owner, t.viewer, t.accounts]) {
      const mine = r.filter((x) => x.person_id === p.id);
      expect(mine.filter((x) => x.state === 'sent')).toHaveLength(2);
      expect(mine.filter((x) => x.reason === 'weekly_cap')).toHaveLength(1);
    }
    // WhatsApp keeps the opt-in of Ruling 192: only the viewer, who turned offers on
    const waRows = (await rows()).filter((x) => x.channel === 'whatsapp');
    expect(new Set(waRows.map((x) => x.person_id))).toEqual(new Set([t.viewer.id]));
    expect(wa.messages.length).toBeGreaterThan(0);
  });

  it("push (Ruling 544): GroNext's per-type switch alone stops offer and launch pushes", async () => {
    const t = await team();
    await sub(t.owner.id);
    await setSettings({ offer: { push: false } });
    const { m, app } = setup();
    await note(t.firm, { kind: 'offer', brand: 'HP' });
    await note(t.firm, { kind: 'launch', brand: 'HP' });
    await m.runOnce();
    expect(app.pushes.map((p) => p.title)).toEqual(['New launch from HP']);
  });

  it('push: a group turned off stops the push; the default has Order updates on', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.purchaser.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents}')`,
      [t.firm, t.purchaser.id],
    );
    const { m } = setup();
    const { order } = await orderNote(t.firm, t.owner.id);
    await m.runOnce();
    expect((await pushRows()).map((x) => x.person_id)).toEqual([t.owner.id]);
    // turned off after the fan-out: checked again at send
    await admin.query('TRUNCATE core.notify_message');
    await note(t.firm);
    const fan = setup();
    await fan.m.fanOut();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{payments}')`,
      [t.firm, t.owner.id],
    );
    await fan.m.sendDue();
    const owner = (await pushRows()).find((x) => x.person_id === t.owner.id);
    expect(owner).toMatchObject({ state: 'skipped', reason: 'opted_out' });
    await admin.query('DELETE FROM dealer.order_request WHERE id = $1', [order]);
  });
});

describe('push send (Rulings 318, 321, 330)', () => {
  it('push: quiet hours hold the push until they end', async () => {
    const t = await team();
    await sub(t.owner.id);
    const night = new Date('2026-11-22T17:00:00.000Z'); // 22:30 IST
    // quiet hours 21:00-09:00 are the person's own choice now (no default quiet hours)
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
       VALUES ($1, $2, '{documents,orders}', 1260, 540)`,
      [t.firm, t.owner.id],
    );
    const { m, app, setNow } = setup();
    setNow(night);
    await note(t.firm, { createdAt: night });
    await m.runOnce();
    expect(app.pushes).toEqual([]);
    const r = (await pushRows())[0];
    expect(r?.state).toBe('pending');
    expect(r?.next_at.toISOString()).toBe('2026-11-23T03:30:00.000Z'); // 09:00 IST
  });

  it('push: a push not sent within 24 hours expires', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app, setNow } = setup();
    await note(t.firm);
    await m.fanOut();
    setNow(new Date(NOW.getTime() + 25 * HOUR));
    await m.sendDue();
    expect(app.pushes).toEqual([]);
    expect((await pushRows())[0]).toMatchObject({ state: 'expired' });
  });

  it('push: a push that reached one device counts toward the caps even while another device fails it', async () => {
    const t = await team();
    await sub(t.viewer.id);
    const b = await sub(t.viewer.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{offers}')`,
      [t.firm, t.viewer.id],
    );
    const { m, app, setNow } = setup();
    app.failFor(b, { status: 'failed', reason: 'http_500' });
    for (let i = 0; i < 3; i++) await note(t.firm, { kind: 'offer', brand: 'HP' });
    await m.runOnce();
    // Two offers reached the first device (still pending for the second); the third is capped.
    expect(app.pushes).toHaveLength(2);
    let r = await pushRows();
    expect(r.filter((x) => x.reason === 'weekly_cap')).toHaveLength(1);
    expect(r.filter((x) => x.state === 'pending')).toHaveLength(2);
    // A retry of a capped-by-others message is not stopped by its own delivery.
    app.failFor(b, null);
    setNow(new Date(NOW.getTime() + 2 * 60_000));
    await m.runOnce();
    r = await pushRows();
    expect(r.filter((x) => x.state === 'sent')).toHaveLength(2);
    expect(app.pushes).toHaveLength(4);
  });

  it('push: two devices each get it once; a retry after one failed sends only to the one that failed', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const b = await sub(t.owner.id);
    const { m, app, setNow } = setup();
    app.failFor(b, { status: 'failed', reason: 'http_503' });
    await note(t.firm);
    await m.runOnce();
    let r = (await pushRows())[0];
    expect(r).toMatchObject({ state: 'pending', tries: 1, reason: 'send_failed' });
    expect(Object.keys(r?.delivered ?? {})).toEqual([a]);
    expect(app.pushes.map((p) => p.subscriptionId)).toEqual([a]);
    app.failFor(b, null);
    setNow(new Date(NOW.getTime() + 2 * 60_000));
    await m.runOnce();
    r = (await pushRows())[0];
    expect(r?.state).toBe('sent');
    expect(Object.keys(r?.delivered ?? {}).sort()).toEqual([a, b].sort());
    expect(app.pushes.map((p) => p.subscriptionId)).toEqual([a, b]);
  });

  it('push: a dead token deletes the subscription and the message ends sent when another device got it, skipped no_device when none did', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const b = await sub(t.owner.id);
    const c = await sub(t.accounts.id);
    const { m, app } = setup();
    app.failFor(b, { status: 'gone' });
    app.failFor(c, { status: 'gone' });
    await note(t.firm);
    await m.runOnce();
    expect(await subs()).toEqual([a]);
    const r = await pushRows();
    expect(r.find((x) => x.person_id === t.owner.id)?.state).toBe('sent');
    expect(r.find((x) => x.person_id === t.accounts.id)).toMatchObject({
      state: 'skipped',
      reason: 'no_device',
    });
    expect(lines.join('\n')).toContain(b);
  });

  it('push: five failed tries end the message with one notify_send_failed alert holding ids only', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const { m, app, setNow } = setup();
    app.failFor(a, { status: 'failed', reason: 'http_500' });
    const n = await note(t.firm);
    let now = NOW.getTime();
    for (let i = 0; i < 6; i++) {
      setNow(new Date(now));
      await m.runOnce();
      now += 61 * 60_000;
    }
    const r = (await pushRows())[0];
    expect(r).toMatchObject({ state: 'failed', tries: 5 });
    const al = (await alerts()).filter((x) => x.code === 'notify_send_failed');
    expect(al).toHaveLength(1);
    expect(Object.keys(al[0]?.detail ?? {}).sort()).toEqual(['channel', 'message_id', 'reason']);
    expect(al[0]?.detail['channel']).toBe('push');
    // push review 09-12 (finding 11): the last failure reason, a fixed word
    expect(al[0]?.detail['reason']).toBe('http_500');
    expect(JSON.stringify(al)).not.toContain(n);
  });

  it('push: a refused sender raises push_sender_refused once a day with the channel and the error class only', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const w = await sub(t.accounts.id, 'web');
    const { m, app, web } = setup();
    app.failFor(a, { status: 'failed', reason: 'credentials', refused: true });
    web.failFor(w, { status: 'failed', reason: 'credentials', refused: true });
    await note(t.firm);
    await note(t.firm);
    await m.runOnce();
    const al = (await alerts()).filter((x) => x.code === 'push_sender_refused');
    expect(al).toHaveLength(1);
    expect(Object.keys(al[0]?.detail ?? {}).sort()).toEqual(['channel', 'reason']);
    expect(al[0]?.detail['reason']).toBe('credentials');
  });

  it(`push: the ${PUSH_DAILY_CAP + 1}st push of a person in 24 hours is skipped daily_cap`, async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    for (let i = 0; i < PUSH_DAILY_CAP + 1; i++) await note(t.firm);
    await m.fanOut();
    for (let i = 0; i < 3; i++) await m.sendDue();
    expect(app.pushes).toHaveLength(PUSH_DAILY_CAP);
    const r = (await pushRows()).filter((x) => x.person_id === t.owner.id);
    expect(r.filter((x) => x.reason === 'daily_cap')).toHaveLength(1);
  });

  it("push: the words are pushText's and the data is { n, firm }; an offer's title never leaves", async () => {
    const t = await team();
    await sub(t.owner.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents,offers}')`,
      [t.firm, t.owner.id],
    );
    const { m, app } = setup();
    const inv = await note(t.firm);
    const off = await note(t.firm, {
      kind: 'offer',
      brand: 'HP',
      name: 'Up to Rs 5,000 cashback',
      date: '2026-11-30',
    });
    await m.runOnce();
    const byN = new Map(app.pushes.map((p) => [p.data.n, p]));
    expect(byN.get(inv)).toMatchObject({
      title: 'Invoice IN 12345 raised',
      body: 'Dated 22-11-2026. See it in Documents.',
      data: { n: inv, firm: t.firm },
    });
    expect(byN.get(off)).toMatchObject({
      title: 'New customer offer from HP',
      body: 'Valid to 30-11-2026',
    });
    for (const p of app.pushes) {
      expect(Object.keys(p.data).sort()).toEqual(['firm', 'n']);
      expect(JSON.stringify(p)).not.toMatch(/cashback|5,000|Rs/);
      expect(p).not.toHaveProperty('image');
    }
  });

  it('push: a notice whose words fail pushTextProblem is never sent and raises notify_params_refused', async () => {
    const t = await team();
    await sub(t.owner.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{launches}')`,
      [t.firm, t.owner.id],
    );
    const { m, app } = setup();
    await note(t.firm, { kind: 'launch', brand: 'Rs 500 off' });
    await m.runOnce();
    expect(app.pushes).toEqual([]);
    expect((await pushRows())[0]).toMatchObject({ state: 'failed', reason: 'bad_params' });
    expect((await alerts()).map((x) => x.code)).toEqual(['notify_params_refused']);
  });

  it('push: a blocked person, an ended membership or an inactive firm gets nothing and keeps the subscription', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const b = await sub(t.accounts.id);
    const c = await sub(t.viewer.id);
    const { m, app } = setup();
    await note(t.firm);
    await m.fanOut();
    await sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [t.owner.id],
    );
    await sync.query(
      `UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1 AND firm_id = $2`,
      [t.accounts.id, t.firm],
    );
    await m.sendDue();
    expect(app.pushes.map((p) => p.subscriptionId)).toEqual([c]);
    await admin.query('TRUNCATE core.notify_message');
    await sync.query('UPDATE core.firm SET active = false WHERE id = $1', [t.firm]);
    await note(t.firm);
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
    expect((await subs()).sort()).toEqual([a, b, c].sort());
    await sync.query('UPDATE core.firm SET active = true WHERE id = $1', [t.firm]);
  });

  it('push: a device not used for 90 days gets nothing', async () => {
    const t = await team();
    await sub(t.owner.id, 'android', new Date(NOW.getTime() - 91 * 24 * HOUR));
    const fresh = await sub(t.accounts.id, 'android', new Date(NOW.getTime() - 89 * 24 * HOUR));
    const { m, app } = setup();
    await note(t.firm);
    await m.runOnce();
    expect(app.pushes.map((p) => p.subscriptionId)).toEqual([fresh]);
    expect((await pushRows()).map((x) => x.person_id)).toEqual([t.accounts.id]);
  });

  it('push: an app-only sender never sends to a web subscription and the reverse', async () => {
    const t = await team();
    const a = await sub(t.owner.id, 'ios');
    const w = await sub(t.owner.id, 'web');
    await sub(t.accounts.id, 'web');
    const appOnly = setup({ web: false });
    await note(t.firm);
    await appOnly.m.runOnce();
    expect(appOnly.app.pushes.map((p) => p.subscriptionId)).toEqual([a]);
    expect((await pushRows()).map((x) => x.person_id)).toEqual([t.owner.id]);
    await admin.query('TRUNCATE core.notify_message');
    const webOnly = setup({ app: false });
    await note(t.firm);
    await webOnly.m.runOnce();
    expect(webOnly.web.pushes.map((p) => p.subscriptionId).sort()).toContain(w);
    expect(webOnly.web.pushes.every((p) => p.platform === 'web')).toBe(true);
  });

  it('push: a second run while the first holds the lock returns busy and sends nothing', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    await note(t.firm);
    const c = await sync.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('notify_messages'))`);
      expect(await m.runOnce()).toEqual({ fanned: 0, sent: 0, busy: true });
      expect(app.pushes).toEqual([]);
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('notify_messages'))`);
      c.release();
    }
  });

  it('push: a Retry-After holds the retry at least that long; a sender that throws fails sender_error', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const { m, app } = setup();
    app.failFor(a, { status: 'failed', reason: 'http_429', retryAfterSeconds: 1800 });
    await note(t.firm);
    await m.runOnce();
    const r = (await pushRows())[0];
    expect(r?.next_at.getTime()).toBe(NOW.getTime() + 1800_000);
    await admin.query('TRUNCATE core.notify_message');
    app.failFor(a, null);
    app.throwOnSend(new Error('boom'));
    await note(t.firm);
    await m.runOnce();
    const r2 = (await pushRows())[0];
    expect(r2).toMatchObject({ state: 'pending', tries: 1, reason: 'send_failed' });
    expect(r2?.next_at.getTime()).toBe(NOW.getTime() + 60_000);
    expect(lines.join('\n')).toContain('sender_error');
  });

  it('push: no log line or alert detail holds the token or the endpoint', async () => {
    const t = await team();
    const a = await sub(t.owner.id);
    const w = await sub(t.owner.id, 'web');
    const d = await sub(t.accounts.id, 'ios');
    const { m, app, web } = setup();
    app.failFor(a, { status: 'failed', reason: 'credentials', refused: true });
    web.failFor(w, { status: 'failed', reason: 'http_500' });
    app.failFor(d, { status: 'gone' });
    await note(t.firm);
    await m.runOnce();
    const text = lines.join('\n') + JSON.stringify(await alerts());
    for (const tok of TOKENS) expect(text).not.toContain(tok);
    expect(text).not.toContain('SECRET');
  });
});

// Rulings 457-459: the amount (setting + role), the app icon badge and the Android channel.
describe('push amounts, badge and channel (Rulings 457-459)', () => {
  let entry = 1000;
  /** An invoice or credit note row plus its notice (doc_id set), as the deriver writes them. */
  async function docNote(
    firm: string,
    o: { code?: 'IN' | 'CN' | 'GR'; total?: string; cancelled?: boolean } = {},
  ): Promise<string> {
    const code = o.code ?? 'IN';
    const doc = (
      await admin.query<{ id: string }>(
        `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total,
                                      cancelled)
         VALUES ($1, $2, $3, $4, '12345', '2026-11-22', $5, $6) RETURNING id`,
        [
          firm,
          code,
          code === 'IN' ? 13 : 14,
          entry++,
          o.total ?? '123456.00',
          o.cancelled ?? false,
        ],
      )
    ).rows[0]!.id;
    return (
      await admin.query<{ id: string }>(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_id, doc_code, doc_number,
                                          doc_date, created_at)
         VALUES ($1, $2, $3, $4, $5, '12345', '2026-11-22', $6) RETURNING id`,
        [firm, code === 'IN' ? 'invoice' : 'credit_note', `doc:${doc}`, doc, code, NOW],
      )
    ).rows[0]!.id;
  }
  let seq = 0;
  async function rct(firm: string, credit: string, o: { cancelled?: boolean } = {}) {
    await admin.query(
      `INSERT INTO dealer.ledger_line (firm_id, seq, posted_on, code, number, narration, debit,
                                       credit, balance, cancelled)
       VALUES ($1, $2, '2026-11-22', 'RCT', '12345', 'x', 0, $3, 0, $4)`,
      [firm, ++seq, credit, o.cancelled ?? false],
    );
  }
  const amountsOn = (firm: string, personId: string, on = true) =>
    admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to,
                                       push_amounts)
       VALUES ($1, $2, ARRAY['documents','payments'], NULL, NULL, $3)`,
      [firm, personId, on],
    );
  const clean = () =>
    admin.query('TRUNCATE dealer.ledger_line, dealer.document, dealer.notification_read CASCADE');
  beforeEach(clean);
  afterAll(clean);

  it("GroNext's settings: an amount needs both the type row's show_amounts and the person's switch", async () => {
    const t = await team();
    await sub(t.owner.id);
    await amountsOn(t.firm, t.owner.id);
    const { m, app } = setup();
    await admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types)
       VALUES (true, now(), '{"invoice":{"push":true,"in_app":true,"show_amounts":false},
                              "credit_note":{"push":true,"in_app":true,"show_amounts":true}}')`,
    );
    await docNote(t.firm, { code: 'IN', total: '123456.00' });
    await docNote(t.firm, { code: 'CN', total: '2500.50' });
    await m.runOnce();
    expect(app.pushes.map((p) => p.body).sort()).toEqual(
      [
        'Dated 22-11-2026. See it in Documents.',
        '₹2,500.50 · Dated 22-11-2026. See it in Documents.',
      ].sort(),
    );
    // the person's switch off: no amount even where GroNext allows it
    await admin.query('TRUNCATE core.notify_message, dealer.notification CASCADE');
    await admin.query('UPDATE dealer.notify_pref SET push_amounts = false');
    app.pushes.length = 0;
    await docNote(t.firm, { code: 'CN', total: '2500.50' });
    await m.runOnce();
    expect(app.pushes.map((p) => p.body)).toEqual(['Dated 22-11-2026. See it in Documents.']);
  });

  it('the setting is off by default: an invoice push has no amount', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    await docNote(t.firm);
    await m.runOnce();
    expect(app.pushes[0]?.body).toBe('Dated 22-11-2026. See it in Documents.');
  });

  it('with the setting on, an invoice, a credit note and a goods return carry the amount first', async () => {
    const t = await team();
    await sub(t.owner.id);
    await amountsOn(t.firm, t.owner.id);
    const { m, app } = setup();
    await docNote(t.firm, { code: 'IN', total: '123456.00' });
    await docNote(t.firm, { code: 'CN', total: '2500.50' });
    await docNote(t.firm, { code: 'GR', total: '99.00' });
    await m.runOnce();
    expect(app.pushes.map((p) => p.body).sort()).toEqual(
      [
        '₹2,500.50 · Dated 22-11-2026. See it in Documents.',
        '₹99.00 · Dated 22-11-2026. See it in Documents.',
        '₹1,23,456.00 · Dated 22-11-2026. See it in Documents.',
      ].sort(),
    );
    expect(app.pushes.every((p) => !/^Invoice|^Credit/.test(p.body))).toBe(true);
  });

  it('a receipt sums the credit of its RCT lines (not cancelled); Owner and Accounts only have it', async () => {
    const t = await team();
    for (const p of [t.owner, t.accounts, t.viewer]) await sub(p.id);
    await amountsOn(t.firm, t.owner.id);
    await amountsOn(t.firm, t.accounts.id);
    await rct(t.firm, '30000.00');
    await rct(t.firm, '20000.00');
    await rct(t.firm, '777.00', { cancelled: true });
    const { m, app } = setup();
    await note(t.firm, { kind: 'receipt' });
    await m.runOnce();
    expect(app.pushes.map((p) => p.body)).toEqual([
      '₹50,000.00 · Dated 22-11-2026. Thank you.',
      '₹50,000.00 · Dated 22-11-2026. Thank you.',
    ]);
  });

  it('the role decides: a Purchaser (documents.pdf) gets the invoice amount, a Viewer (none) does not', async () => {
    const t = await team();
    const sv = await sub(t.viewer.id);
    const sp = await sub(t.purchaser.id);
    await amountsOn(t.firm, t.viewer.id);
    await amountsOn(t.firm, t.purchaser.id);
    const { m, app } = setup();
    await docNote(t.firm);
    await m.runOnce();
    const body = (id: string) => app.pushes.find((p) => p.subscriptionId === id)?.body;
    expect(body(sp)).toBe('₹1,23,456.00 · Dated 22-11-2026. See it in Documents.');
    expect(body(sv)).toBe('Dated 22-11-2026. See it in Documents.');
    expect(canSeePushAmount('viewer' as Role, 'invoice')).toBe(false);
  });

  it('no amount found, zero or negative, or a cancelled document: the plain words, never a failure', async () => {
    const t = await team();
    await sub(t.owner.id);
    await amountsOn(t.firm, t.owner.id);
    const { m, app } = setup();
    await docNote(t.firm, { total: '0.00' });
    await docNote(t.firm, { total: '-5.00' });
    await note(t.firm, { kind: 'receipt' }); // no RCT line at all
    await m.runOnce();
    expect(app.pushes).toHaveLength(3);
    for (const p of app.pushes) expect(p.body).not.toContain('₹');
    expect((await pushRows()).every((r) => r.state === 'sent')).toBe(true);
  });

  it('the app push carries the unread count for the firm; the channel is the notice group', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.owner.id, 'web');
    const { m, app, web } = setup();
    await docNote(t.firm);
    await docNote(t.firm);
    const read = await docNote(t.firm);
    await admin.query(
      'INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)',
      [read, t.firm, t.owner.id],
    );
    await m.runOnce();
    // Three pushes, each carries 2 unread (the read one is not counted).
    expect(app.pushes.map((p) => p.badge)).toEqual([2, 2, 2]);
    expect(app.pushes.every((p) => p.channel === 'documents')).toBe(true);
    expect(web.pushes.length).toBe(3);
  });

  it('the badge counts only what this role sees and caps at 99; a receipt notice is in the Payments channel', async () => {
    const t = await team();
    await sub(t.viewer.id);
    await sub(t.owner.id);
    const { m, app } = setup();
    for (let i = 0; i < 3; i++) await docNote(t.firm);
    await note(t.firm, { kind: 'receipt' });
    await rct(t.firm, '10.00');
    await m.runOnce();
    const byChannel = new Set(app.pushes.map((p) => p.channel));
    expect(byChannel).toEqual(new Set(['documents', 'payments']));
    // Viewer sees 3 documents (no receipt), Owner sees 4.
    expect(new Set(app.pushes.map((p) => p.badge))).toEqual(new Set([3, 4]));
  });
});

// GroNext Schemes: a scheme notice (new / reward / confirmed / ending) pushes through the same
// outbox, in the Schemes group (push only, on by default), for the price roles.
describe('scheme notices push (the Schemes group)', () => {
  const TITLE = 'LED TV: buy 6, get 1 free';
  /** The last good copy of GroNext's settings (the feed's row). */
  async function settings(o: {
    types?: Record<string, { push: boolean; in_app: boolean; show_amounts: boolean }>;
    quiet?: [number, number] | null;
  }): Promise<void> {
    await admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, quiet_from, quiet_to)
       VALUES (true, now(), $1::jsonb, $2, $3)
       ON CONFLICT (id) DO UPDATE SET types = EXCLUDED.types, quiet_from = EXCLUDED.quiet_from,
         quiet_to = EXCLUDED.quiet_to`,
      [JSON.stringify(o.types ?? {}), o.quiet?.[0] ?? null, o.quiet?.[1] ?? null],
    );
  }
  async function schemeNote(
    firm: string,
    event: 'new' | 'reward' | 'confirmed' | 'ending' = 'new',
    key = `scheme:S1:${event}`,
    createdAt = NOW,
  ): Promise<string> {
    const r = await sync.query<{ id: string }>(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, category, scheme_event,
                                        created_at)
       VALUES ($1, 'scheme', $2, 'S1', $3, 'CE', $4, $5) RETURNING id`,
      [firm, key, TITLE, event, createdAt],
    );
    return r.rows[0]!.id;
  }

  it('pushes the event title and the scheme title to Owner and Purchaser on the Schemes channel; never Accounts or Viewer, never WhatsApp or e-mail', async () => {
    const t = await team();
    for (const p of [t.owner, t.accounts, t.purchaser, t.viewer]) await sub(p.id);
    const { m, app, wa, mailer } = setup({ wa: true, mail: true });
    const n = await schemeNote(t.firm, 'reward');
    await m.runOnce();
    expect(new Set((await pushRows()).map((x) => x.person_id))).toEqual(
      new Set([t.owner.id, t.purchaser.id]),
    );
    expect((await rows()).filter((x) => x.channel !== 'push')).toEqual([]);
    expect(wa.messages).toEqual([]);
    expect(mailer.sent).toEqual([]);
    expect(app.pushes).toHaveLength(2);
    expect(app.pushes[0]).toMatchObject({
      title: 'Reward reached',
      // push review 09-12 (finding 4): "buy 6, get 1 free" holds figures, so the lock screen
      // gets the fixed text, never the title
      body: SCHEME_PUSH_GENERIC_BODY,
      channel: 'schemes',
      data: { n, firm: t.firm },
    });
  });

  it('each event has its own title', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    for (const e of ['new', 'reward', 'confirmed', 'ending'] as const) await schemeNote(t.firm, e);
    await m.runOnce();
    expect(app.pushes.map((p) => p.title).sort()).toEqual([
      'New scheme for you',
      'Reward confirmed by GroNext',
      'Reward reached',
      'Scheme ending soon',
    ]);
  });

  it('the Schemes group is on by default and off when the person turned it off (checked again at send)', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.purchaser.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents,orders}')`,
      [t.firm, t.purchaser.id],
    );
    const { m, app } = setup();
    await schemeNote(t.firm);
    await m.runOnce();
    expect((await pushRows()).map((x) => x.person_id)).toEqual([t.owner.id]);
    expect(app.pushes).toHaveLength(1);
    // turned off between the fan-out and the send
    await admin.query('TRUNCATE core.notify_message, dealer.notification CASCADE');
    await schemeNote(t.firm, 'ending');
    await m.fanOut();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents}')
       ON CONFLICT (firm_id, person_id) DO UPDATE SET enabled = '{documents}'`,
      [t.firm, t.owner.id],
    );
    await m.sendDue();
    expect((await pushRows()).find((x) => x.person_id === t.owner.id)).toMatchObject({
      state: 'skipped',
      reason: 'opted_out',
    });
    expect(app.pushes).toHaveLength(1);
  });

  it('push off (no sender): the notice stays in the list and nothing is fanned out or sent', async () => {
    const t = await team();
    await sub(t.owner.id);
    const m = new NotificationMessages({
      pool: sync,
      log,
      deliveries: false,
      push: {},
      now: () => NOW,
    });
    const n = await schemeNote(t.firm);
    await m.runOnce();
    expect(await rows()).toEqual([]);
    expect(
      (
        await admin.query<{ fanned_out: boolean }>(
          'SELECT fanned_out FROM dealer.notification WHERE id = $1',
          [n],
        )
      ).rows,
    ).toEqual([{ fanned_out: true }]);
  });

  it('quiet hours hold the push until they end; a notice older than 24 hours is not pushed', async () => {
    const t = await team();
    await sub(t.owner.id);
    // 23:00 IST on 22-11, inside the quiet hours of GroNext's settings (21:00-09:00)
    const night = new Date('2026-11-22T17:30:00.000Z');
    await settings({ quiet: [1260, 540] });
    const { m, app, setNow } = setup();
    setNow(night);
    await schemeNote(t.firm, 'new', 'scheme:S1:new', night);
    await m.runOnce();
    const held = await pushRows();
    expect(held[0]).toMatchObject({ state: 'pending' });
    expect(app.pushes).toEqual([]);
    expect(held[0]!.next_at.toISOString()).toBe('2026-11-23T03:30:00.000Z');
    setNow(new Date('2026-11-23T03:31:00.000Z'));
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
    // too old
    await admin.query('TRUNCATE core.notify_message, dealer.notification CASCADE');
    await schemeNote(t.firm, 'ending', 'scheme:S2:ending', new Date(NOW.getTime() - 30 * HOUR));
    setNow(NOW);
    await m.runOnce();
    expect(await pushRows()).toEqual([]);
  });

  it('a notice is pushed once: the same event key is one notice, and a rerun sends nothing more', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    await schemeNote(t.firm, 'new', 'scheme:S1:new');
    await expect(schemeNote(t.firm, 'new', 'scheme:S1:new')).rejects.toThrow(/duplicate key/);
    await m.runOnce();
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
  });
});

// docs/notify-settings-contract.md: GroNext's settings (the settings feed's last good copy) gate
// the push on top of the person's own settings; broadcasts push to every role of the firm.
describe("GroNext's notification settings and broadcasts (push)", () => {
  const bcast = async (
    firm: string,
    type: 'broadcast' | 'announcement' | 'letter' = 'broadcast',
    createdAt = NOW,
  ) =>
    (
      await sync.query<{ id: string }>(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, name, body, opens, broadcast_type,
                                          created_at)
         VALUES ($1, 'broadcast', $2, 'Cut-off today', 'Orders after 6 PM go next day', 'home', $3, $4)
         RETURNING id`,
        [firm, `broadcast:${type}-${Math.random().toString(36).slice(2, 8)}`, type, createdAt],
      )
    ).rows[0]!.id;
  /** A saved settings row for the person: these groups, no quiet hours. */
  const prefs = (firm: string, person: string, groups: string[]) =>
    admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, $3)`,
      [firm, person, groups],
    );

  it('no settings ever synced: nothing changes (the person decides; default quiet hours hold)', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sub(t.viewer.id);
    await prefs(t.firm, t.viewer.id, ['payments']);
    const { m, app } = setup();
    await note(t.firm); // an invoice: the owner (defaults) yes, the viewer (payments only) no
    await m.runOnce();
    expect((await pushRows()).map((r) => r.person_id)).toEqual([t.owner.id]);
    expect(app.pushes).toHaveLength(1);
  });

  it("a type switched off sends no push for that type only; the person's own groups still count", async () => {
    const t = await team();
    await sub(t.owner.id);
    await prefs(t.firm, t.owner.id, ['documents', 'payments']);
    await setSettings({ invoice: { push: false } });
    const { m, app } = setup();
    await note(t.firm); // invoice: GroNext off
    await note(t.firm, { kind: 'receipt' }); // payments: on
    await m.runOnce();
    expect(app.pushes.map((p) => p.title)).toEqual(['Payment received: RCT 12345']);
    expect(await pushRows()).toHaveLength(1);
    // the person turned payments off: GroNext's "on" does not override them
    await admin.query('TRUNCATE core.notify_message, dealer.notification CASCADE');
    await admin.query(`UPDATE dealer.notify_pref SET enabled = '{documents}'`);
    app.pushes.length = 0;
    await note(t.firm, { kind: 'receipt' });
    await m.runOnce();
    expect(app.pushes).toEqual([]);
  });

  it('checked again at send: a type turned off after the fan-out is skipped as type_off', async () => {
    const t = await team();
    await sub(t.owner.id);
    await prefs(t.firm, t.owner.id, ['documents']);
    const { m, app } = setup();
    await note(t.firm);
    await m.fanOut();
    await setSettings({ invoice: { push: false } });
    await m.sendDue();
    expect(app.pushes).toEqual([]);
    expect(await pushRows()).toMatchObject([{ state: 'skipped', reason: 'type_off' }]);
  });

  it("GroNext's quiet hours hold the push until they end", async () => {
    const t = await team();
    await sub(t.owner.id);
    await prefs(t.firm, t.owner.id, ['documents']); // no quiet hours of the person's own
    await setSettings({}, [1260, 540]); // 21:00-09:00 IST
    const night = new Date('2026-11-22T17:30:00.000Z'); // 23:00 IST
    const { m, app, setNow } = setup();
    setNow(night);
    await note(t.firm, { createdAt: night });
    await bcast(t.firm, 'broadcast', night);
    await m.runOnce();
    expect(app.pushes).toEqual([]);
    const held = await pushRows();
    expect(held.map((r) => [r.state, r.next_at.toISOString()])).toEqual([
      ['pending', '2026-11-23T03:30:00.000Z'],
      ['pending', '2026-11-23T03:30:00.000Z'],
    ]);
    setNow(new Date('2026-11-23T03:31:00.000Z'));
    await m.runOnce();
    expect(app.pushes).toHaveLength(2);
  });

  it('a broadcast pushes to every role of the firm, its own words, on the existing Order updates channel; never WhatsApp or e-mail', async () => {
    const t = await team();
    for (const p of [t.owner, t.accounts, t.purchaser, t.viewer]) await sub(p.id);
    // a person whose own groups are all off still gets it: broadcasts have no group to switch
    await prefs(t.firm, t.viewer.id, []);
    const { m, app, wa, mailer } = setup({ wa: true, mail: true });
    const n = await bcast(t.firm);
    await m.runOnce();
    expect(new Set((await pushRows()).map((r) => r.person_id))).toEqual(
      new Set([t.owner.id, t.accounts.id, t.purchaser.id, t.viewer.id]),
    );
    expect((await rows()).filter((r) => r.channel !== 'push')).toEqual([]);
    expect(wa.messages).toEqual([]);
    expect(mailer.sent).toEqual([]);
    expect(app.pushes[0]).toMatchObject({
      title: 'Cut-off today',
      body: 'Orders after 6 PM go next day',
      channel: 'orders',
      data: { n, firm: t.firm },
    });
    // the data a 1.0.1 app reads on a tap: the notice and the firm, nothing else
    expect(Object.keys(app.pushes[0]!.data).sort()).toEqual(['firm', 'n']);
  });

  it('broadcast, announcement and letter pushes follow their own settings rows', async () => {
    const t = await team();
    await sub(t.owner.id);
    await setSettings({
      broadcast: { push: false },
      announcement: { push: true },
      letter: { push: false },
    });
    const { m, app } = setup();
    await bcast(t.firm, 'broadcast');
    await bcast(t.firm, 'announcement');
    await bcast(t.firm, 'letter');
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
    expect(await pushRows()).toHaveLength(1);
  });

  it('a broadcast is pushed once; a notice older than 24 hours is never pushed', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    await bcast(t.firm);
    await m.runOnce();
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
    await bcast(t.firm, 'broadcast', new Date(NOW.getTime() - 25 * HOUR));
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
  });

  it('a long broadcast text is cut for the push body', async () => {
    const t = await team();
    await sub(t.owner.id);
    await sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, name, body, opens, broadcast_type, created_at)
       VALUES ($1, 'broadcast', 'broadcast:long', 'Title', $2, 'home', 'broadcast', $3)`,
      [t.firm, 'x'.repeat(180), NOW],
    );
    const { m, app } = setup();
    await m.runOnce();
    expect(app.pushes[0]?.body).toHaveLength(120);
    expect(app.pushes[0]?.body.endsWith('…')).toBe(true);
  });
});

describe('push review 09-12: quiet hours, send order and a bad row', () => {
  it('Ruling 544: push quiet hours are 21:00-09:00 for everyone, also for a saved row without quiet hours', async () => {
    const t = await team();
    await sub(t.owner.id);
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
       VALUES ($1, $2, '{documents}', NULL, NULL)`,
      [t.firm, t.owner.id],
    );
    const night = new Date('2026-11-22T16:00:00.000Z'); // 21:30 IST
    const { m, app, setNow } = setup();
    setNow(night);
    await note(t.firm, { createdAt: night });
    await m.runOnce();
    expect(app.pushes).toEqual([]);
    expect((await pushRows())[0]?.next_at.toISOString()).toBe('2026-11-23T03:30:00.000Z');
    setNow(new Date('2026-11-23T03:31:00.000Z'));
    await m.runOnce();
    expect(app.pushes).toHaveLength(1);
  });

  it('finding 9: an order update and an invoice go before an older broadcast and an older offer', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    await note(t.firm, { kind: 'offer', brand: 'HP' });
    await setSettings({}); // every type on
    await admin.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, name, body, opens, broadcast_type, created_at)
       VALUES ($1, 'broadcast', 'broadcast:b-1', 'Cut-off today', 'Orders after 6 PM go next day', 'home', 'broadcast', $2)`,
      [t.firm, NOW],
    );
    const { order } = await orderNote(t.firm, t.owner.id);
    await note(t.firm); // an invoice
    await m.fanOut();
    // the offer and the broadcast have waited longest
    await admin.query(
      `UPDATE core.notify_message q SET next_at = $1::timestamptz - interval '10 minutes'
         FROM dealer.notification n WHERE n.id = q.notification_id AND n.kind IN ('offer', 'broadcast')`,
      [NOW],
    );
    await m.sendDue();
    const titles = app.pushes.map((p) => p.title);
    // the two transactional ones first (same due time: either order), then broadcast, then offer
    expect(titles.slice(0, 2).sort()).toEqual([
      'Invoice IN 12345 raised',
      expect.stringMatching(/^Order MG-[0-9A-F]{8} approved$/),
    ]);
    expect(titles.slice(2)).toEqual(['Cut-off today', 'New customer offer from HP']);
    await admin.query('DELETE FROM dealer.order_request WHERE id = $1', [order]);
  });

  it('finding 7: a row whose handling throws ends failed row_error and the rest of the queue is sent', async () => {
    const t = await team();
    await sub(t.owner.id);
    const { m, app } = setup();
    const bad = await note(t.firm);
    await note(t.firm);
    await note(t.firm);
    await m.fanOut();
    const proto = NotificationMessages.prototype as unknown as {
      one: (r: { notification_id: string }, ...rest: unknown[]) => Promise<boolean>;
    };
    const orig = proto.one;
    proto.one = async function (this: unknown, r, ...rest) {
      if (r.notification_id === bad) throw new Error('unexpected shape for "+919876543210"');
      return orig.call(this, r, ...rest);
    };
    try {
      await m.sendDue();
    } finally {
      proto.one = orig;
    }
    expect(app.pushes).toHaveLength(2);
    const r = await pushRows();
    expect(r.filter((x) => x.state === 'sent')).toHaveLength(2);
    expect(r.filter((x) => x.state === 'failed')).toEqual([
      expect.objectContaining({ reason: 'row_error' }),
    ]);
    // the next run does not pick it up again
    await m.sendDue();
    expect(app.pushes).toHaveLength(2);
    const al = (await alerts()).filter((x) => x.code === 'notify_send_failed');
    expect(al).toHaveLength(1);
    expect(al[0]?.detail).toMatchObject({ channel: 'push', reason: 'row_error' });
    const line = lines.find((l) => l.includes('message row failed'));
    expect(line).toBeDefined();
    expect(line).not.toContain('9876543210');
    expect(JSON.parse(line ?? '{}')).toMatchObject({ reason: 'Error', channel: 'push' });
  });
});
