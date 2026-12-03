import { createHmac } from 'node:crypto';
import {
  NotificationCountResponse,
  NotificationsResponse,
  NotifyPrefsResponse,
  type Role,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PushOfferService } from '../src/push/push-offer.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Fixed clock 2026-11-22 11:30 IST. Every firm, person, number and item is synthetic.
const NOW = Date.parse('2026-11-22T06:00:00.000Z');
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let off: OfferSeed;
let firmA: string;
let firmB: string;
let clock = NOW;
let itemId = '';
let offerId = '';

function call(method: 'GET' | 'POST' | 'PUT', url: string, cred: string, payload?: unknown) {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred }
    : { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    if (!bearer) headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

async function who(role: Role, firms = [firmA], kind: 'pc' | 'phone' = 'pc') {
  const p = await seed.person();
  for (const f of firms) await seed.membership(p, f, role);
  return { id: p, cred: await loginAs(app, { personId: p, firmId: firms[0]!, role, kind }) };
}

async function note(
  firm: string,
  o: {
    kind: string;
    code?: string;
    number?: string;
    docId?: string;
    ref?: string;
    brand?: string;
    name?: string;
    at?: string;
  },
): Promise<string> {
  const global = o.kind === 'offer' || o.kind === 'launch';
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_id, doc_code, doc_number,
                                      doc_date, ref, brand, name, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [
      firm,
      o.kind,
      `${o.kind}:${Math.random().toString(36).slice(2, 12)}`,
      o.docId ?? null,
      global ? null : (o.code ?? 'IN'),
      global ? null : (o.number ?? '1'),
      global ? null : '2026-11-21',
      global ? (o.ref ?? 'X') : null,
      global ? (o.brand ?? 'Lumen') : null,
      global ? (o.name ?? 'Thing') : null,
      o.at ?? '2026-11-22T05:00:00.000Z',
    ],
  );
  return r.rows[0]?.id ?? '';
}

const list = async (cred: string) => {
  const r = await call('GET', '/v1/notifications', cred);
  expect(r.statusCode).toBe(200);
  return NotificationsResponse.parse(r.json()).data;
};

beforeAll(async () => {
  await useIsolatedDatabase('notifications_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clock } });
  cat = new CatalogueSeed(seed.sync);
  off = new OfferSeed(seed.sync);
  await off.clear();
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  const items = await cat.items([
    {
      code: 'LUM-1',
      name: 'Lumen Air 14',
      brand: 'LUM',
      group: 'LAP',
      createdOn: '2026-11-20',
      nlc: 50000,
    },
  ]);
  itemId = items.get('LUM-1') ?? '';
  await cat.syncedAt('2026-11-22T05:30:00.000Z');
  offerId = await off.offer({
    code: 'BO-1',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen card cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [{ appliesTo: 'brand', cardCashback: 2000, cardLabel: 'Credit cards' }],
  });
  await off.syncedAt('2026-11-22T05:30:00.000Z');
  firmA = await seed.firm();
  firmB = await seed.firm();
  const inv = await seed.document(firmA, {
    code: 'IN',
    number: '5001',
    date: '2026-11-21',
    total: '11800.00',
  });
  const gone = await seed.document(firmA, {
    code: 'IN',
    number: '5002',
    date: '2026-11-21',
    total: '100.00',
    cancelled: true,
  });
  await seed.ledgerLines(firmA, [
    { postedOn: '2026-11-21', code: 'RCT', number: '77', credit: '5000.00' },
  ]);
  await note(firmA, { kind: 'invoice', number: '5001', docId: inv, at: '2026-11-22T05:00:00Z' });
  await note(firmA, { kind: 'invoice', number: '5002', docId: gone, at: '2026-11-22T05:01:00Z' });
  await note(firmA, { kind: 'receipt', code: 'RCT', number: '77', at: '2026-11-22T05:02:00Z' });
  await note(firmA, { kind: 'receipt', code: 'RCT', number: '78', at: '2026-11-22T05:03:00Z' });
  await note(firmA, {
    kind: 'offer',
    ref: 'BO-1',
    name: 'Lumen card cashback',
    at: '2026-11-22T04:59:00Z',
  });
  await note(firmA, {
    kind: 'launch',
    ref: 'LUM-1',
    name: 'Lumen Air 14',
    at: '2026-11-22T05:04Z',
  });
  await note(firmA, { kind: 'launch', ref: 'GONE-9', at: '2026-11-22T05:05:00Z' });
  await note(firmA, { kind: 'delivered', number: '5001', docId: inv });
  await note(firmA, { kind: 'invoice', number: '4000', docId: inv, at: '2026-08-01T05:00:00Z' });
  const invB = await seed.document(firmB, {
    code: 'CN',
    number: '9001',
    date: '2026-11-21',
    total: '500.00',
  });
  await note(firmB, { kind: 'credit_note', code: 'CN', number: '9001', docId: invB });
});
afterAll(async () => {
  await app.close();
  await off.clear();
  await cat.clear();
  await seed.close();
});
beforeEach(() => {
  clock = NOW;
});

describe('GET /v1/notifications', () => {
  it("two-dealer leak: the list shows only the session firm's notices", async () => {
    const a = await who('owner', [firmA]);
    const b = await who('owner', [firmB], 'phone');
    const la = await list(a.cred);
    const r = await call('GET', '/v1/notifications', a.cred);
    expect(r.body).not.toContain('9001');
    const lb = await list(b.cred);
    expect(lb.items.map((i) => i.title)).toEqual(['Credit note CN 9001 issued']);
    expect(JSON.stringify(lb)).not.toMatch(/5001|RCT 77|Lumen/);
    // A client-supplied firm id is ignored.
    expect((await call('GET', `/v1/notifications?firmId=${firmB}`, a.cred)).json()).toEqual(
      r.json(),
    );
    // Gone things, delivery kinds while deliveries are off and notices over 90 days old are hidden.
    expect(la.items.map((i) => i.title)).toEqual([
      'New launch from Lumen',
      'Payment received: RCT 77',
      'Invoice IN 5001 raised',
      'New customer offer from Lumen',
    ]);
    expect(la.items.map((i) => i.link)).toEqual([
      { page: 'product', id: itemId },
      { page: 'outstanding' },
      { page: 'documents', number: '5001' },
      { page: 'offer', id: offerId },
    ]);
    expect(la.unread).toBe(4);
    // No amount, price, link or stock word anywhere.
    expect(r.body).not.toMatch(/11800|5000|₹|http|stock|available/i);
  });

  it('role: each role sees only the kinds it may see', async () => {
    const seen: Record<string, string[]> = {};
    for (const role of ROLES) {
      const p = await who(role);
      seen[role] = [...new Set((await list(p.cred)).items.map((i) => i.kind))].sort();
    }
    expect(seen).toEqual({
      owner: ['invoice', 'launch', 'offer', 'receipt'],
      accounts: ['invoice', 'launch', 'offer', 'receipt'],
      purchaser: ['invoice', 'launch', 'offer'],
      viewer: ['invoice', 'launch', 'offer'],
    });
    expect((await app.inject({ method: 'GET', url: '/v1/notifications' })).statusCode).toBe(401);
  });

  it('hides an offer while the offers feed is stale, and shows it again when fresh', async () => {
    const a = await who('owner');
    await off.syncedAt('2026-11-20T05:00:00.000Z');
    expect((await list(a.cred)).items.map((i) => i.kind)).not.toContain('offer');
    await off.syncedAt('2026-11-22T05:30:00.000Z');
    expect((await list(a.cred)).items.map((i) => i.kind)).toContain('offer');
  });

  it('deliveries kinds appear only while deliveries are on', async () => {
    const on = await makeApp({ PILOT_READ_ONLY: 'false', DELIVERIES_ENABLED: 'true' }, undefined, {
      clock: { now: () => clock },
    });
    try {
      const p = await seed.person();
      await seed.membership(p, firmA, 'viewer');
      const cred = await loginAs(on, { personId: p, firmId: firmA, role: 'viewer', kind: 'pc' });
      const r = await on.inject({
        method: 'GET',
        url: '/v1/notifications',
        headers: { cookie: cred, 'user-agent': CHROME_UA },
      });
      const items = NotificationsResponse.parse(r.json()).data.items;
      expect(items.find((i) => i.kind === 'delivered')).toMatchObject({
        title: 'Invoice IN 5001 delivered',
        link: { page: 'deliveries' },
      });
    } finally {
      await on.close();
    }
  });
});

describe('GET /v1/notifications/count', () => {
  it("two-dealer leak: the count covers only the session firm's notices", async () => {
    const a = await who('owner', [firmA]);
    const b = await who('owner', [firmB], 'phone');
    expect((await call('GET', '/v1/notifications/count', a.cred)).json()).toEqual({
      data: { unread: 4 },
    });
    expect((await call('GET', '/v1/notifications/count', b.cred)).json()).toEqual({
      data: { unread: 1 },
    });
    expect((await call('GET', `/v1/notifications/count?firmId=${firmB}`, a.cred)).json()).toEqual({
      data: { unread: 4 },
    });
  });

  it('role: every role can count its own kinds; no session is 401', async () => {
    const counts: Record<string, unknown> = {};
    for (const role of ROLES) {
      const p = await who(role);
      const c = await call('GET', '/v1/notifications/count', p.cred);
      expect(c.statusCode).toBe(200);
      counts[role] = NotificationCountResponse.parse(c.json()).data.unread;
    }
    // A purchaser and a viewer have no receipt.
    expect(counts).toEqual({ owner: 4, accounts: 4, purchaser: 3, viewer: 3 });
    expect((await app.inject({ method: 'GET', url: '/v1/notifications/count' })).statusCode).toBe(
      401,
    );
  });

  it('the count is capped at 99 and the list at 50', async () => {
    const firm = await seed.firm();
    const doc = await seed.document(firm, {
      code: 'IN',
      number: '1',
      date: '2026-11-21',
      total: '1.00',
    });
    for (let i = 0; i < 105; i++)
      await note(firm, { kind: 'invoice', number: String(i), docId: doc });
    const p = await who('owner', [firm]);
    expect((await call('GET', '/v1/notifications/count', p.cred)).json()).toEqual({
      data: { unread: 99 },
    });
    expect((await list(p.cred)).items).toHaveLength(50);
  });
});

describe('POST /v1/notifications/read', () => {
  it("two-dealer leak: read marks are the caller's own and stay in the session firm", async () => {
    const a = await who('owner', [firmA, firmB]);
    const other = await who('owner', [firmA], 'phone');
    const first = (await list(a.cred)).items[0]!;
    const r = await call('POST', '/v1/notifications/read', a.cred, { ids: [first.id] });
    expect(r.statusCode).toBe(200);
    expect(NotificationCountResponse.parse(r.json()).data.unread).toBe(3);
    expect((await list(a.cred)).items[0]?.read).toBe(true);
    // Someone else in the same firm still has it unread.
    expect((await list(other.cred)).unread).toBe(4);
    // An id from another firm marks nothing.
    const bId = (
      await seed.sync.query<{ id: string }>(
        `SELECT id FROM dealer.notification WHERE firm_id = $1`,
        [firmB],
      )
    ).rows[0]?.id;
    await call('POST', '/v1/notifications/read', a.cred, { ids: [bId] });
    const marks = await seed.sync.query(
      `SELECT 1 FROM dealer.notification_read WHERE notification_id = $1`,
      [bId],
    );
    expect(marks.rowCount).toBe(0);
    const all = await call('POST', '/v1/notifications/read', a.cred, { all: true });
    expect(all.json()).toEqual({ data: { unread: 0 } });
    const c = await call('GET', '/v1/notifications/count', a.cred);
    expect(c.json()).toEqual({ data: { unread: 0 } });
  });

  it('role: every role can mark read; a bad body is 400; no session is 401', async () => {
    for (const role of ROLES) {
      const p = await who(role);
      expect((await call('POST', '/v1/notifications/read', p.cred, { all: true })).statusCode).toBe(
        200,
      );
    }
    const p = await who('viewer');
    for (const bad of [{}, { ids: [] }, { ids: ['x'] }, { all: false }, { all: true, x: 1 }])
      expect((await call('POST', '/v1/notifications/read', p.cred, bad)).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/notifications/read',
          headers: { 'x-portal-csrf': '1' },
          payload: { all: true },
        })
      ).statusCode,
    ).toBe(401);
  });
});

/** An API with message alerts on (never the pilot), for the settings routes. */
async function messagesApp() {
  const on = await makeApp(
    { PILOT_READ_ONLY: 'false', NOTIFY_MESSAGES_ENABLED: 'true' },
    undefined,
    {
      clock: { now: () => clock },
    },
  );
  const login = async (role: Role, firm = firmA) => {
    const p = await seed.person();
    await seed.membership(p, firm, role);
    return loginAs(on, { personId: p, firmId: firm, role, kind: 'pc' });
  };
  const send = (method: 'GET' | 'PUT', cred: string, payload?: unknown) =>
    on.inject({
      method,
      url: '/v1/notifications/prefs',
      headers: {
        cookie: cred,
        'user-agent': CHROME_UA,
        ...(method === 'PUT' && { 'x-portal-csrf': '1', origin: ORIGIN }),
      },
      ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
    });
  const prefs = async (cred: string) =>
    NotifyPrefsResponse.parse((await send('GET', cred)).json()).data;
  return { on, login, send, prefs };
}

describe('GET /v1/notifications/prefs', () => {
  it('two-dealer leak: settings are per person and answer 404 while message alerts are off', async () => {
    const p = await who('owner');
    expect((await call('GET', '/v1/notifications/prefs', p.cred)).statusCode).toBe(404);
    const m = await messagesApp();
    try {
      const a = await m.login('owner', firmA);
      const b = await m.login('owner', firmB);
      await m.send('PUT', a, { on: ['payments'], quiet: null });
      expect((await m.prefs(a)).on).toEqual(['payments']);
      // Another person (another firm) keeps the defaults.
      expect(await m.prefs(b)).toEqual({
        // owner 04-12-2026: every group on and no quiet hours until the person saves settings
        on: ['documents', 'payments', 'offers', 'launches'],
        quiet: null,
        categories: ['documents', 'payments', 'offers', 'launches'],
      });
      const me = await m.on.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: a, 'user-agent': CHROME_UA },
      });
      expect((me.json() as { features: unknown }).features).toEqual({
        deliveries: false,
        messages: true,
        ordering: false,
        push: false,
      });
    } finally {
      await m.on.close();
    }
  });

  it('role: each role reads only the groups it may have', async () => {
    const m = await messagesApp();
    try {
      const groups: Record<string, unknown> = {};
      for (const role of ROLES) groups[role] = (await m.prefs(await m.login(role))).categories;
      expect(groups).toEqual({
        owner: ['documents', 'payments', 'offers', 'launches'],
        accounts: ['documents', 'payments', 'offers', 'launches'],
        purchaser: ['documents', 'offers', 'launches'],
        viewer: ['documents', 'offers', 'launches'],
      });
      expect((await m.prefs(await m.login('viewer'))).on).toEqual([
        'documents',
        'offers',
        'launches',
      ]);
    } finally {
      await m.on.close();
    }
  });
});

describe('PUT /v1/notifications/prefs', () => {
  it('two-dealer leak: a save changes only the caller in the session firm; 404 in the pilot', async () => {
    const p = await who('owner');
    expect(
      (await call('PUT', '/v1/notifications/prefs', p.cred, { on: [], quiet: null })).statusCode,
    ).toBe(404);
    const m = await messagesApp();
    try {
      const a = await m.login('owner', firmA);
      const a2 = await m.login('owner', firmA);
      expect((await m.send('PUT', a, { on: [], quiet: null, firmId: firmB })).statusCode).toBe(400);
      await m.send('PUT', a, { on: [], quiet: null });
      expect(await m.prefs(a)).toMatchObject({ on: [], quiet: null });
      expect((await m.prefs(a2)).on).toEqual(['documents', 'payments', 'offers', 'launches']);
    } finally {
      await m.on.close();
    }
  });

  it('role: each role sets only the groups it may have, for itself', async () => {
    const m = await messagesApp();
    try {
      const viewer = await m.login('viewer');
      expect((await m.send('PUT', viewer, { on: ['payments'], quiet: null })).statusCode).toBe(400);
      const saved = await m.send('PUT', viewer, {
        on: ['offers', 'launches'],
        quiet: { from: '22:30', to: '07:00' },
      });
      expect(saved.statusCode).toBe(200);
      expect(await m.prefs(viewer)).toEqual({
        on: ['offers', 'launches'],
        quiet: { from: '22:30', to: '07:00' },
        categories: ['documents', 'offers', 'launches'],
      });
      const owner = await m.login('owner');
      for (const bad of [
        { on: [], quiet: { from: '9:00', to: '10:00' } },
        { on: [], quiet: { from: '10:00', to: '10:00' } },
        { on: ['documents', 'documents'], quiet: null },
        { on: ['stock'], quiet: null },
      ])
        expect((await m.send('PUT', owner, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    } finally {
      await m.on.close();
    }
  });
});

describe('alert settings with push (plan 15, Rulings 316, 318)', () => {
  it('prefs: answer when only push is offered; list Order updates for Owner and Purchaser only; refuse orders in a PUT while push is not offered; stay 404 when neither is offered', async () => {
    const pushApp = await makeApp({ PUSH_WEB: 'on', ORDERING_ENABLED: 'true' }, undefined, {
      clock: { now: () => clock },
    });
    const offer = pushApp.get(PushOfferService);
    const beat = async (mode: string) => {
      await seed.admin.query('TRUNCATE core.push_channel');
      await seed.sync.query(
        `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
         VALUES ('app', 'off', NULL, now()), ('web', $1, NULL, now())`,
        [mode],
      );
      offer.clear();
    };
    const login = async (role: Role) => {
      const p = await seed.person();
      await seed.membership(p, firmA, role);
      return loginAs(pushApp, { personId: p, firmId: firmA, role, kind: 'pc' });
    };
    const send = (method: 'GET' | 'PUT', cred: string, payload?: unknown) =>
      pushApp.inject({
        method,
        url: '/v1/notifications/prefs',
        headers: {
          cookie: cred,
          'user-agent': CHROME_UA,
          ...(method === 'PUT' && { 'x-portal-csrf': '1', origin: ORIGIN }),
        },
        ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
      });
    try {
      await beat('fake');
      const groups: Record<string, unknown> = {};
      const creds: Partial<Record<Role, string>> = {};
      for (const role of ROLES) {
        creds[role] = await login(role);
        const res = await send('GET', creds[role]!);
        expect(res.statusCode, role).toBe(200);
        groups[role] = NotifyPrefsResponse.parse(res.json()).data.categories;
      }
      expect(groups).toEqual({
        owner: [
          'documents',
          'payments',
          'offers',
          'launches',
          'orders',
          'schemes',
          'announcements',
        ],
        accounts: ['documents', 'payments', 'offers', 'launches', 'announcements'],
        purchaser: ['documents', 'offers', 'launches', 'orders', 'schemes', 'announcements'],
        viewer: ['documents', 'offers', 'launches', 'announcements'],
      });
      const owner = creds.owner!;
      // owner 04-12-2026: a person who never saved settings has every group on
      expect(NotifyPrefsResponse.parse((await send('GET', owner)).json()).data.on).toEqual([
        'documents',
        'payments',
        'offers',
        'launches',
        'orders',
        'schemes',
        'announcements',
      ]);
      expect((await send('PUT', owner, { on: ['documents'], quiet: null })).statusCode).toBe(200);
      // Push no longer offered: message alerts on keep the settings, without Order updates.
      await beat('off');
      expect((await send('GET', owner)).statusCode).toBe(404);
      const msgs = await makeApp(
        { PILOT_READ_ONLY: 'false', NOTIFY_MESSAGES_ENABLED: 'true', ORDERING_ENABLED: 'true' },
        undefined,
        { clock: { now: () => clock } },
      );
      try {
        const p = await seed.person();
        await seed.membership(p, firmA, 'owner');
        const cred = await loginAs(msgs, { personId: p, firmId: firmA, role: 'owner', kind: 'pc' });
        const put = (on: string[]) =>
          msgs.inject({
            method: 'PUT',
            url: '/v1/notifications/prefs',
            headers: {
              cookie: cred,
              'user-agent': CHROME_UA,
              'x-portal-csrf': '1',
              origin: ORIGIN,
            },
            payload: { on, quiet: null },
          });
        expect((await put(['orders'])).statusCode).toBe(400);
        expect((await put(['payments'])).statusCode).toBe(200);
        // The hidden groups (Deliveries while off, Order updates while push is not offered)
        // keep their default (on) instead of being dropped.
        const saved = await seed.admin.query<{ enabled: string[] }>(
          'SELECT enabled FROM dealer.notify_pref WHERE person_id = $1',
          [p],
        );
        expect(saved.rows[0]?.enabled).toEqual([
          'payments',
          'deliveries',
          'orders',
          'schemes',
          'announcements',
        ]);
      } finally {
        await msgs.close();
      }
    } finally {
      await seed.admin.query('TRUNCATE core.push_channel');
      await pushApp.close();
    }
  });
});

describe('Show amounts in notifications (Ruling 457)', () => {
  it('GET carries amounts only while push is offered; PUT stores it, keeps it when absent, and refuses it when not offered', async () => {
    const pushApp = await makeApp({ PUSH_WEB: 'on' }, undefined, { clock: { now: () => clock } });
    const offer = pushApp.get(PushOfferService);
    const beat = async (mode: string) => {
      await seed.admin.query('TRUNCATE core.push_channel');
      await seed.sync.query(
        `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
         VALUES ('app', 'off', NULL, now()), ('web', $1, NULL, now())`,
        [mode],
      );
      offer.clear();
    };
    const send = (method: 'GET' | 'PUT', cred: string, payload?: unknown) =>
      pushApp.inject({
        method,
        url: '/v1/notifications/prefs',
        headers: {
          cookie: cred,
          'user-agent': CHROME_UA,
          ...(method === 'PUT' && { 'x-portal-csrf': '1', origin: ORIGIN }),
        },
        ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
      });
    try {
      await beat('fake');
      const personOf: Record<string, string> = {};
      const creds: Record<string, string> = {};
      for (const role of ROLES) {
        const p = await seed.person();
        await seed.membership(p, firmA, role);
        personOf[role] = p;
        creds[role] = await loginAs(pushApp, { personId: p, firmId: firmA, role, kind: 'pc' });
        // Every role has documents.pdf or credit.view, so each is offered the switch, off.
        const got = NotifyPrefsResponse.parse((await send('GET', creds[role]!)).json()).data;
        expect(got.amounts, role).toBe(false);
      }
      const owner = creds['owner']!;
      const stored = () =>
        seed.admin
          .query<{ push_amounts: boolean }>(
            'SELECT push_amounts FROM dealer.notify_pref WHERE person_id = $1',
            [personOf['owner']],
          )
          .then((r) => r.rows[0]?.push_amounts);
      const on = await send('PUT', owner, { on: ['documents'], quiet: null, amounts: true });
      expect(on.statusCode).toBe(200);
      expect(NotifyPrefsResponse.parse(on.json()).data.amounts).toBe(true);
      expect(await stored()).toBe(true);
      // A body without `amounts` stays valid and leaves the stored value as it was.
      expect((await send('PUT', owner, { on: ['payments'], quiet: null })).statusCode).toBe(200);
      expect(await stored()).toBe(true);
      expect(NotifyPrefsResponse.parse((await send('GET', owner)).json()).data.amounts).toBe(true);
      // Another person keeps their own value.
      expect(
        NotifyPrefsResponse.parse((await send('GET', creds['accounts']!)).json()).data.amounts,
      ).toBe(false);
      expect((await send('PUT', owner, { on: [], quiet: null, amounts: 'yes' })).statusCode).toBe(
        400,
      );
      expect((await send('PUT', owner, { on: [], quiet: null, amounts: false })).statusCode).toBe(
        200,
      );
      expect(await stored()).toBe(false);
    } finally {
      await seed.admin.query('TRUNCATE core.push_channel');
      await pushApp.close();
    }
  });

  it('with only message alerts on, GET has no amounts and a PUT with it is refused', async () => {
    const m = await messagesApp();
    try {
      const a = await m.login('owner');
      expect((await m.prefs(a)).amounts).toBeUndefined();
      expect((await m.send('PUT', a, { on: [], quiet: null, amounts: true })).statusCode).toBe(400);
      expect((await m.send('PUT', a, { on: [], quiet: null })).statusCode).toBe(200);
    } finally {
      await m.on.close();
    }
  });
});

describe('WhatsApp webhook (Ruling 193)', () => {
  const SECRET = 'webhook-app-secret-0123456789';
  const VERIFY = 'verify-token-abcdefghijkl';
  const PHONE_ID = '1234567890';
  const hookEnv = {
    PILOT_READ_ONLY: 'false',
    WA_WEBHOOK_APP_SECRET: SECRET,
    WA_WEBHOOK_VERIFY_TOKEN: VERIFY,
    NOTIFY_WA_PHONE_NUMBER_ID: PHONE_ID,
  };
  /** Unix seconds, `ago` seconds before now (the function compares with the database clock). */
  const sent = (ago = 0) => String(Math.floor(Date.now() / 1000) - ago);
  const body = (from: string, text: string, phoneId = PHONE_ID, timestamp: unknown = sent()) =>
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: phoneId },
                messages: [{ from, timestamp, type: 'text', text: { body: text } }],
              },
            },
          ],
        },
      ],
    });
  const sign = (b: string, secret = SECRET) =>
    'sha256=' + createHmac('sha256', secret).update(b).digest('hex');
  const stopped = async (mobile: string) =>
    (await seed.sync.query('SELECT 1 FROM core.wa_stop WHERE mobile = $1', [mobile])).rowCount;
  // A run starts with no keyword on record (the last one applied is kept for 8 days).
  beforeEach(async () => {
    await seed.admin.query(
      `DELETE FROM core.wa_keyword_seen WHERE mobile LIKE '+9100000002%';
       DELETE FROM core.wa_stop WHERE mobile LIKE '+9100000002%'`,
    );
  });

  it('answers 404 while the webhook is not set (the pilot)', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/public/whatsapp' })).statusCode).toBe(404);
    const b = body('910000000201', 'STOP');
    const r = await app.inject({
      method: 'POST',
      url: '/v1/public/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(b) },
      payload: b,
    });
    expect(r.statusCode).toBe(404);
    expect(await stopped('+910000000201')).toBe(0);
  });

  it('verifies, then records STOP and START from signed events for its own number only', async () => {
    const hook = await makeApp(hookEnv, undefined, { clock: { now: () => clock } });
    try {
      const v = await hook.inject({
        method: 'GET',
        url: `/v1/public/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=abc123`,
      });
      expect(v.statusCode).toBe(200);
      expect(v.body).toBe('abc123');
      const bad = await hook.inject({
        method: 'GET',
        url: '/v1/public/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc',
      });
      expect(bad.statusCode).toBe(404);
      const post = (b: string, sig: string) =>
        hook.inject({
          method: 'POST',
          url: '/v1/public/whatsapp',
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
          payload: b,
        });
      const stop = body('910000000202', ' Stop ', PHONE_ID, sent(60));
      expect((await post(stop, sign(stop, 'another-secret-xxxxxxxx'))).statusCode).toBe(404);
      expect(await stopped('+910000000202')).toBe(0);
      expect((await post(stop, sign(stop))).statusCode).toBe(200);
      expect(await stopped('+910000000202')).toBe(1);
      // Another number's events and other words change nothing.
      const otherNumber = body('910000000203', 'STOP', '999999');
      await post(otherNumber, sign(otherNumber));
      expect(await stopped('+910000000203')).toBe(0);
      const hello = body('910000000202', 'hello, START please');
      await post(hello, sign(hello));
      expect(await stopped('+910000000202')).toBe(1);
      const start = body('910000000202', 'START', PHONE_ID, sent(30));
      expect((await post(start, sign(start))).statusCode).toBe(200);
      expect(await stopped('+910000000202')).toBe(0);
    } finally {
      await hook.close();
    }
  });

  it('a replayed or late START never undoes a later STOP; a message with no time is ignored (Ruling 199)', async () => {
    const hook = await makeApp(hookEnv, undefined, { clock: { now: () => clock } });
    try {
      const post = async (b: string) =>
        (
          await hook.inject({
            method: 'POST',
            url: '/v1/public/whatsapp',
            headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(b) },
            payload: b,
          })
        ).statusCode;
      const M = '910000000204';
      const start = body(M, 'START', PHONE_ID, sent(600));
      const stop = body(M, 'STOP', PHONE_ID, sent(300));
      expect(await post(start)).toBe(200);
      expect(await post(stop)).toBe(200);
      expect(await stopped(`+${M}`)).toBe(1);
      // The same signed START again (a replay, or Meta's late retry): still 200, still stopped.
      expect(await post(start)).toBe(200);
      expect(await stopped(`+${M}`)).toBe(1);
      for (const t of [null, 'yesterday', sent(-3600), sent(9 * 86_400)]) {
        expect(await post(body(M, 'START', PHONE_ID, t))).toBe(200);
        expect(await stopped(`+${M}`), String(t)).toBe(1);
      }
    } finally {
      await hook.close();
    }
  });

  it('one request applies at most 50 keywords (Ruling 200)', async () => {
    const hook = await makeApp(hookEnv, undefined, { clock: { now: () => clock } });
    try {
      const messages = Array.from({ length: 60 }, (_, i) => ({
        from: `9100000002${String(10 + i)}`,
        timestamp: sent(),
        type: 'text',
        text: { body: 'STOP' },
      }));
      const b = JSON.stringify({
        entry: [{ changes: [{ value: { metadata: { phone_number_id: PHONE_ID }, messages } }] }],
      });
      const r = await hook.inject({
        method: 'POST',
        url: '/v1/public/whatsapp',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(b) },
        payload: b,
      });
      expect(r.statusCode).toBe(200);
      const n = await seed.sync.query(
        `SELECT 1 FROM core.wa_stop WHERE mobile LIKE '+9100000002%'`,
      );
      expect(n.rowCount).toBe(50);
    } finally {
      await hook.close();
    }
  });

  it('the webhook settings are refused while the pilot runs, and all three are needed', async () => {
    await expect(makeApp({ ...hookEnv, PILOT_READ_ONLY: 'true' })).rejects.toThrow(
      /webhook is refused while PILOT_READ_ONLY/,
    );
    await expect(makeApp({ ...hookEnv, WA_WEBHOOK_VERIFY_TOKEN: '' })).rejects.toThrow(
      /WA_WEBHOOK_VERIFY_TOKEN is required/,
    );
    await expect(
      makeApp({ PILOT_READ_ONLY: 'true', NOTIFY_MESSAGES_ENABLED: 'true' }),
    ).rejects.toThrow(/NOTIFY_MESSAGES_ENABLED is refused/);
  });
});
