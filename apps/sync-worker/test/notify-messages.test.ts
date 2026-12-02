import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { NotificationMessages } from '../src/notify/messages.js';
import { FakeNotifySender, MetaCloudNotifySender } from '../src/notify/notify-sender.js';
import { SendFailed } from '../src/notify/whatsapp.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';
import { logBody } from './helpers/log-body.js';

// Fixed clock: 2026-11-22 11:30 IST. Every firm, person, number and e-mail is synthetic.
const NOW = new Date('2026-11-22T06:00:00.000Z');
const at = (iso: string) => new Date(iso);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let seed: Seeder;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_notify_msg');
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
    `TRUNCATE core.notify_message, dealer.notification, dealer.notify_pref, core.wa_stop,
              audit.alert CASCADE`,
  );
});

function setup(o: { now?: Date; mail?: boolean; deliveries?: boolean; wa?: boolean } = {}) {
  const sender = new FakeNotifySender('test');
  const mailer = new FakeMailer();
  let now = o.now ?? NOW;
  const m = new NotificationMessages({
    pool: sync,
    log,
    deliveries: o.deliveries ?? false,
    ...(o.wa !== false && { sender }),
    ...(o.mail === true && { mailer }),
    now: () => now,
  });
  return {
    m,
    sender,
    mailer,
    setNow: (d: Date) => {
      now = d;
    },
  };
}

/** A firm with an owner, accounts, purchaser and viewer login (each with an e-mail). */
async function team() {
  const firm = await seed.firm();
  const out: Record<string, { id: string; mobile: string }> = {};
  for (const role of ['owner', 'accounts', 'purchaser', 'viewer']) {
    out[role] = await seed.person({ email: `${role}@example.test` });
    await seed.membership(out[role].id, firm, role);
  }
  return { firm, ...out } as {
    firm: string;
    owner: { id: string; mobile: string };
    accounts: { id: string; mobile: string };
    purchaser: { id: string; mobile: string };
    viewer: { id: string; mobile: string };
  };
}

async function note(
  firm: string,
  o: {
    kind?: string;
    key?: string;
    code?: string;
    number?: string;
    brand?: string;
    createdAt?: Date;
  } = {},
): Promise<string> {
  const kind = o.kind ?? 'invoice';
  const global = kind === 'offer' || kind === 'launch';
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date,
                                      ref, brand, name, created_at)
     VALUES ($1, $2, $3, $4, $5, '2026-11-22', $6, $7, $8, $9) RETURNING id`,
    [
      firm,
      kind,
      o.key ?? `${kind}:${Math.random().toString(36).slice(2, 10)}`,
      global ? null : (o.code ?? 'IN'),
      global ? null : (o.number ?? '12345'),
      global ? 'X-1' : null,
      global ? (o.brand ?? 'HP') : null,
      global ? 'Thing' : null,
      o.createdAt ?? NOW,
    ],
  );
  return r.rows[0]!.id;
}

const messages = async () =>
  (
    await sync.query<{ person_id: string; channel: string; state: string; reason: string | null }>(
      `SELECT person_id, channel, state, reason FROM core.notify_message ORDER BY person_id, channel`,
    )
  ).rows;

describe('fan-out (Ruling 192)', () => {
  it('an invoice goes to every role; a receipt to ledger roles only; offers only after opting in', async () => {
    const t = await team();
    const { m, sender } = setup();
    await note(t.firm);
    await note(t.firm, { kind: 'receipt', code: 'RCT', number: '77' });
    await note(t.firm, { kind: 'offer' });
    await m.runOnce();
    const to = sender.messages.map((x) => `${x.kind}:${x.to}`).sort();
    expect(to).toEqual(
      [
        `invoice:${t.owner.mobile}`,
        `invoice:${t.accounts.mobile}`,
        `invoice:${t.purchaser.mobile}`,
        `invoice:${t.viewer.mobile}`,
        `receipt:${t.owner.mobile}`,
        `receipt:${t.accounts.mobile}`,
      ].sort(),
    );
    // System values only: the document reference and the date, never an amount.
    expect(sender.messages.find((x) => x.kind === 'invoice')?.params).toEqual([
      'IN 12345',
      '22-11-2026',
    ]);
    // A second run sends nothing again.
    await m.runOnce();
    expect(sender.messages).toHaveLength(6);
  });

  it('a person who turned offers on gets them; one who turned invoices off does not', async () => {
    const t = await team();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{offers}'),
              ($1, $3, '{payments}')`,
      [t.firm, t.viewer.id, t.owner.id],
    );
    const { m, sender } = setup();
    await note(t.firm, { kind: 'offer' });
    await note(t.firm);
    await m.runOnce();
    const to = sender.messages.map((x) => `${x.kind}:${x.to}`).sort();
    expect(to).toContain(`offer:${t.viewer.mobile}`);
    expect(to).not.toContain(`offer:${t.owner.mobile}`);
    expect(to).not.toContain(`invoice:${t.owner.mobile}`);
    expect(to).not.toContain(`invoice:${t.viewer.mobile}`);
    expect(sender.messages.find((x) => x.kind === 'offer')?.params).toEqual(['HP', '22-11-2026']);
  });

  it('blocked people, blocked memberships and inactive firms get nothing', async () => {
    const firm = await seed.firm();
    const blocked = await seed.person({ status: 'blocked' });
    await seed.membership(blocked.id, firm, 'owner');
    const off = await seed.person();
    await seed.membership(off.id, firm, 'owner', 'blocked');
    const closed = await seed.firm({ active: false });
    const p = await seed.person();
    await seed.membership(p.id, closed, 'owner');
    await note(firm);
    await note(closed);
    const { m, sender } = setup();
    await m.runOnce();
    expect(sender.messages).toEqual([]);
    expect(await messages()).toEqual([]);
  });

  it('delivery kinds only while deliveries are on; a notice over 24 hours old gets none', async () => {
    const t = await team();
    await note(t.firm, { kind: 'delivered' });
    await note(t.firm, { createdAt: at('2026-11-21T05:00:00Z') });
    const { m, sender } = setup();
    await m.runOnce();
    expect(sender.messages).toEqual([]);
    const fanned = await sync.query('SELECT 1 FROM dealer.notification WHERE NOT fanned_out');
    expect(fanned.rowCount).toBe(0);
    await note(t.firm, { kind: 'dispatched' });
    const on = setup({ deliveries: true });
    await on.m.runOnce();
    expect(on.sender.messages.map((x) => x.kind)).toEqual([
      'dispatched',
      'dispatched',
      'dispatched',
      'dispatched',
    ]);
  });

  it('the e-mail copy goes to people with an e-mail, in the in-app words with no link (Ruling 194)', async () => {
    const t = await team();
    const { m, mailer } = setup({ mail: true, wa: false });
    await note(t.firm);
    await m.runOnce();
    expect(mailer.sent).toHaveLength(4);
    expect(mailer.sent[0]?.subject).toBe('myGroNext: Invoice IN 12345 raised');
    expect(mailer.sent[0]?.text).not.toMatch(/http|www|₹/);
  });

  it('the e-mail copy of an offer names the brand and date only, and is refused with bad values (Ruling 204)', async () => {
    const t = await team();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{offers}')`,
      [t.firm, t.owner.id],
    );
    const { m, mailer } = setup({ mail: true, wa: false });
    await note(t.firm, { kind: 'offer', brand: 'HP' });
    await admin.query(`UPDATE dealer.notification SET name = 'Up to ₹5,000 cashback'`);
    await m.runOnce();
    expect(mailer.sent.map((x) => [x.subject, x.text])).toEqual([
      [
        'myGroNext: New customer offer from HP',
        'New customer offer from HP.\nValid to 22-11-2026\nOpen the myGroNext app to see it.',
      ],
    ]);
    await note(t.firm, { kind: 'offer', brand: 'www.example.test' });
    await m.runOnce();
    expect(mailer.sent).toHaveLength(1);
    expect((await messages()).map((x) => x.reason).sort()).toEqual(['bad_params', null].sort());
  });
});

describe('order notices are in-app only (plan 13, Ruling 259)', () => {
  it('an order notice makes no message on any channel and is marked fanned out', async () => {
    const t = await team();
    const { m, sender, mailer } = setup({ mail: true });
    const order = (
      await admin.query<{ id: string }>(
        `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
           line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
         VALUES ($1, $2, 'owner', repeat('a', 64), 1, 1, '100.00', 'Shop', '{}', false)
         RETURNING id`,
        [t.firm, t.owner.id],
      )
    ).rows[0]!.id;
    const n = (
      await sync.query<{ id: string }>(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
         VALUES ($1, 'order', $2, $3, 'approved') RETURNING id`,
        [t.firm, `order:${order}:approved`, order],
      )
    ).rows[0]!.id;
    await m.runOnce();
    expect(await messages()).toEqual([]);
    expect(sender.messages).toEqual([]);
    expect(mailer.sent).toEqual([]);
    const f = await sync.query('SELECT fanned_out FROM dealer.notification WHERE id = $1', [n]);
    expect(f.rows).toEqual([{ fanned_out: true }]);
    await admin.query('DELETE FROM dealer.order_request WHERE id = $1', [order]);
  });
});

describe('send rules (Rulings 192, 193)', () => {
  it('quiet hours hold a message until 09:00 IST', async () => {
    const t = await team();
    const late = at('2026-11-22T16:30:00Z'); // 22:00 IST
    await note(t.firm, { createdAt: late });
    const { m, sender, setNow } = setup({ now: late });
    await m.runOnce();
    expect(sender.messages).toEqual([]);
    const next = await sync.query<{ next_at: Date }>(
      'SELECT DISTINCT next_at FROM core.notify_message',
    );
    expect(next.rows.map((r) => r.next_at.toISOString())).toEqual(['2026-11-23T03:30:00.000Z']);
    setNow(at('2026-11-23T03:30:00Z'));
    await m.runOnce();
    expect(sender.messages).toHaveLength(4);
  });

  it('no quiet hours when the person turned them off', async () => {
    const t = await team();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{documents}')`,
      [t.firm, t.owner.id],
    );
    const late = at('2026-11-22T16:30:00Z');
    await note(t.firm, { createdAt: late });
    const { m, sender } = setup({ now: late });
    await m.runOnce();
    expect(sender.messages.map((x) => x.to)).toEqual([t.owner.mobile]);
  });

  it('STOP stops WhatsApp messages to that number; the e-mail copy still goes', async () => {
    const t = await team();
    await admin.query(`INSERT INTO core.wa_stop (mobile, stopped_at) VALUES ($1, now())`, [
      t.owner.mobile,
    ]);
    const { m, sender, mailer } = setup({ mail: true });
    await note(t.firm);
    await m.runOnce();
    expect(sender.messages.map((x) => x.to)).not.toContain(t.owner.mobile);
    expect(sender.messages).toHaveLength(3);
    expect(mailer.sent.map((x) => x.to[0])).toContain('owner@example.test');
    expect(await messages()).toContainEqual({
      person_id: t.owner.id,
      channel: 'whatsapp',
      state: 'skipped',
      reason: 'stopped',
    });
  });

  it('settings and roles are checked again at send time', async () => {
    const t = await team();
    const late = at('2026-11-22T16:30:00Z');
    await note(t.firm, { createdAt: late });
    const { m, sender, setNow } = setup({ now: late });
    await m.runOnce(); // held by the quiet hours
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
       VALUES ($1, $2, '{}', 1260, 540)`,
      [t.firm, t.owner.id],
    );
    await sync.query(`UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1`, [
      t.viewer.id,
    ]);
    setNow(at('2026-11-23T03:30:00Z'));
    await m.runOnce();
    expect(sender.messages.map((x) => x.to).sort()).toEqual(
      [t.accounts.mobile, t.purchaser.mobile].sort(),
    );
    const states = Object.fromEntries((await messages()).map((x) => [x.person_id, x.reason]));
    expect(states[t.owner.id]).toBe('opted_out');
    expect(states[t.viewer.id]).toBe('no_access');
  });

  it('a message not sent within 24 hours of its notice expires', async () => {
    const t = await team();
    const late = at('2026-11-22T16:30:00Z');
    await note(t.firm, { createdAt: late });
    const { m, sender, setNow } = setup({ now: late });
    await m.runOnce();
    setNow(at('2026-11-23T17:00:00Z'));
    await m.runOnce();
    expect(sender.messages).toEqual([]);
    expect((await messages()).every((x) => x.state === 'expired')).toBe(true);
  });

  it('marketing: at most 2 a person a week', async () => {
    const t = await team();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
       VALUES ($1, $2, '{offers,launches}', NULL, NULL)`,
      [t.firm, t.owner.id],
    );
    for (let i = 0; i < 3; i++) await note(t.firm, { kind: i === 2 ? 'launch' : 'offer' });
    const { m, sender } = setup();
    await m.runOnce();
    expect(sender.messages).toHaveLength(2);
    expect((await messages()).map((x) => x.reason)).toContain('weekly_cap');
  });

  it('two workers never send the same message: the second run is busy (Ruling 198)', async () => {
    const t = await team();
    await note(t.firm);
    const a = setup();
    const b = setup();
    // The first worker's send hangs in the provider call while the second worker's run starts.
    let entered!: () => void;
    let letGo!: () => void;
    const inSend = new Promise<void>((r) => (entered = r));
    const gate = new Promise<void>((r) => (letGo = r));
    const real = a.sender.send.bind(a.sender);
    a.sender.send = async (...args) => {
      entered();
      await gate;
      return real(...args);
    };
    const first = a.m.runOnce();
    await inSend;
    expect(await b.m.runOnce()).toEqual({ fanned: 0, sent: 0, busy: true });
    letGo();
    expect((await first).sent).toBe(4);
    expect(await b.m.runOnce()).toEqual({ fanned: 0, sent: 0 });
    expect(a.sender.messages).toHaveLength(4);
    expect(b.sender.messages).toEqual([]);
  });

  it('a failed send is retried with backoff; after 5 tries it fails with one alert', async () => {
    const t = await team();
    const { m, sender, setNow } = setup();
    sender.failFor(t.owner.mobile, new SendFailed(500));
    await note(t.firm);
    let now = NOW.getTime();
    for (let i = 0; i < 6; i++) {
      await m.runOnce();
      now += 61 * 60_000;
      setNow(new Date(Math.min(now, NOW.getTime() + 23 * 3600_000)));
    }
    const owner = (await messages()).find((x) => x.person_id === t.owner.id);
    expect(owner).toEqual({
      person_id: t.owner.id,
      channel: 'whatsapp',
      state: 'failed',
      reason: 'send_failed',
    });
    const alerts = await admin.query<{ code: string; detail: unknown }>(
      `SELECT code, detail FROM audit.alert`,
    );
    expect(alerts.rows.map((a) => a.code)).toEqual(['notify_send_failed']);
    expect(JSON.stringify(alerts.rows)).not.toContain(t.owner.mobile);
    // Logs carry ids, never the number or the words.
    expect(logBody(lines)).not.toContain(t.owner.mobile.slice(-8));
    expect(logBody(lines)).not.toMatch(/12345|Invoice/);
  });

  it('parameters outside the system values are refused with an alert, never sent', async () => {
    const t = await team();
    await admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, '{offers}')`,
      [t.firm, t.owner.id],
    );
    await note(t.firm, { kind: 'offer', brand: '98250 12345' });
    const { m, sender } = setup();
    await m.runOnce();
    expect(sender.messages).toEqual([]);
    expect(await messages()).toEqual([
      { person_id: t.owner.id, channel: 'whatsapp', state: 'failed', reason: 'bad_params' },
    ]);
    const a = await admin.query<{ code: string }>('SELECT code FROM audit.alert');
    expect(a.rows.map((x) => x.code)).toEqual(['notify_params_refused']);
  });
});

describe('senders (Ruling 191)', () => {
  it('the fake refuses to exist outside development and test', () => {
    expect(() => new FakeNotifySender('production')).toThrow(/development or test/);
    expect(() => new FakeNotifySender(undefined)).toThrow(/development or test/);
  });

  it('the Cloud API client sends the kind template with body parameters only', async () => {
    const calls: { url: string; body: unknown; auth: string; redirect: unknown }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        redirect: init.redirect,
        body: JSON.parse(String(init.body)),
        auth: String((init.headers as Record<string, string>)['authorization']),
      });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const s = new MetaCloudNotifySender({
      phoneNumberId: '555',
      accessToken: 'tok',
      apiVersion: 'v21.0',
      language: 'en',
      templates: {
        invoice: 'mg_invoice',
        credit_note: 'mg_credit_note',
        receipt: 'mg_receipt',
        offer: 'mg_offer',
        launch: 'mg_launch',
        dispatched: 'mg_dispatched',
        delivered: 'mg_delivered',
      },
      fetch,
    });
    await s.send('+910000000001', 'invoice', ['IN 1', '22-11-2026']);
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/555/messages');
    expect(calls[0]?.auth).toBe('Bearer tok');
    // Ruling 206: the token never follows a redirect to another host.
    expect(calls[0]?.redirect).toBe('error');
    expect(calls[0]?.body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '910000000001',
      type: 'template',
      template: {
        name: 'mg_invoice',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'IN 1' },
              { type: 'text', text: '22-11-2026' },
            ],
          },
        ],
      },
    });
    const failing = new MetaCloudNotifySender({
      ...{ phoneNumberId: '555', accessToken: 'tok', apiVersion: 'v21.0', language: 'en' },
      templates: { invoice: 'a' } as never,
      fetch: (async () =>
        new Response('secret body', { status: 400 })) as unknown as typeof globalThis.fetch,
    });
    await expect(failing.send('+910000000001', 'invoice', [])).rejects.toThrow('HTTP 400');
  });
});
