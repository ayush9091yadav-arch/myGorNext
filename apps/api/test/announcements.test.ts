import { randomUUID } from 'node:crypto';
import { AnnouncementResponse, type Role, istToday } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 411: the announcement bar. Every firm, person, product and text is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const DAY = 86_400_000;
const clock = Date.now();
const today = istToday(new Date(clock));
const day = (n: number) => istToday(new Date(clock + n * DAY));

let app: NestFastifyApplication;
let off: NestFastifyApplication;
let seed: Seeder;
let usage: UsageEvents;
let firmA: string;
let firmB: string;
let items: Map<string, string>;

type Who = { id: string; cred: string; firm: string; role: Role };

function call(
  method: 'GET' | 'POST',
  url: string,
  cred: string,
  on: NestFastifyApplication = app,
  payload?: unknown,
) {
  const headers: Record<string, string> = { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return on.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

async function who(role: Role, firm = firmA, on: NestFastifyApplication = app): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  const cred = await loginAs(on, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: randomUUID(),
  });
  return { id, cred, firm, role };
}
/** Another session (the phone) of the same person. */
const phoneOf = (w: Who, on = app) =>
  loginAs(on, {
    personId: w.id,
    firmId: w.firm,
    role: w.role,
    kind: 'phone',
    deviceId: randomUUID(),
  });

async function current(cred: string, on = app) {
  const r = await call('GET', '/v1/announcements/current', cred, on);
  expect(r.statusCode, r.body).toBe(200);
  return AnnouncementResponse.parse(r.json()).data;
}

interface Ann {
  code: string;
  text?: string;
  priority?: 'urgent' | 'normal';
  from?: string;
  till?: string;
  firms?: string[];
  link?: [string, string | null];
  publishedAt?: Date;
}
async function put(a: Ann): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.announcement (code, text, priority, link_target, link_ref, valid_from,
       valid_till, published_at, audience_all)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      a.code,
      a.text ?? `Synthetic notice ${a.code}`,
      a.priority ?? 'normal',
      a.link?.[0] ?? null,
      a.link?.[1] ?? null,
      a.from ?? today,
      a.till ?? day(3),
      a.publishedAt ?? new Date(clock - DAY),
      a.firms === undefined,
    ],
  );
  const id = r.rows[0]!.id;
  for (const f of a.firms ?? [])
    await seed.sync.query(
      'INSERT INTO dealer.announcement_firm (announcement_id, firm_id) VALUES ($1, $2)',
      [id, f],
    );
  return id;
}
const synced = (at = new Date(clock)) =>
  seed.sync.query(
    `INSERT INTO catalogue.announcement_sync_state (id, synced_at, announcements) VALUES (true, $1, 0)
     ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
    [at],
  );

async function eventsOf(personId: string) {
  await usage.flush();
  return (
    await seed.admin.query<{
      kind: string;
      subject_type: string | null;
      subject_id: string | null;
    }>(
      `SELECT kind, subject_type, subject_id FROM analytics.event WHERE person_id = $1 ORDER BY occurred_at, kind`,
      [personId],
    )
  ).rows;
}

beforeAll(async () => {
  await useIsolatedDatabase('announce_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' }, undefined, { clock: { now: () => clock } });
  off = await makeApp({ ORDERING_ENABLED: 'false' }, undefined, { clock: { now: () => clock } });
  usage = app.get(UsageEvents);
  const cat = new CatalogueSeed(seed.sync);
  const offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  items = await cat.items([
    {
      code: 'LAP-1',
      name: 'Synth Laptop 14',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 50_000,
    },
  ]);
  await offers.offer({
    code: 'OFF-1',
    brand: 'B1',
    category: 'IT',
    title: 'Synthetic card offer',
    validFrom: day(-5),
    validTo: day(5),
    lines: [{ appliesTo: 'brand' }],
  });
  firmA = await seed.firm();
  firmB = await seed.firm();
});
beforeEach(async () => {
  await seed.sync.query('DELETE FROM catalogue.announcement');
  await synced();
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.announcement');
  await seed.sync.query('DELETE FROM catalogue.announcement_sync_state');
  await Promise.all([app.close(), off.close()]);
  await seed.close();
});

describe('GET /v1/announcements/current', () => {
  it("two-dealer leak: the announcement bar shows only the session firm's audience", async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await put({ code: 'FOR-A', firms: [firmA], priority: 'urgent', text: 'Only for firm A' });
    expect((await current(a.cred))?.text).toBe('Only for firm A');
    expect(await current(b.cred)).toBeNull();
    await put({ code: 'ALL', text: 'For every firm' });
    expect((await current(b.cred))?.text).toBe('For every firm');
    // The answer never names the code, the dates, the audience or who made it.
    const raw = (await call('GET', '/v1/announcements/current', a.cred)).body;
    expect(raw).not.toMatch(/FOR-A|audience|validTill|approved|firm_id/);
  });

  it('role: every role sees the announcement bar; a link only for a role that may open it', async () => {
    await put({
      code: 'ORD',
      link: ['orders', null],
      text: 'Orders after 6 PM go next working day',
    });
    for (const role of ROLES) {
      const w = await who(role);
      const got = await current(w.cred);
      expect(got?.text, role).toBe('Orders after 6 PM go next working day');
      expect(got?.link, role).toEqual(
        role === 'owner' || role === 'purchaser' ? { target: 'orders' } : null,
      );
    }
    const none = await app.inject({
      method: 'GET',
      url: '/v1/announcements/current',
      headers: { 'user-agent': CHROME_UA },
    });
    expect(none.statusCode).toBe(401);
  });

  it('one at a time: urgent first, then the newest; only current days', async () => {
    const w = await who('owner');
    await put({ code: 'N-NEW', text: 'Normal newest', publishedAt: new Date(clock - 1000) });
    await put({
      code: 'U-OLD',
      priority: 'urgent',
      text: 'Urgent older',
      publishedAt: new Date(clock - 5 * DAY),
    });
    await put({
      code: 'U-NEW',
      priority: 'urgent',
      text: 'Urgent newer',
      publishedAt: new Date(clock - 2 * DAY),
    });
    await put({ code: 'FUTURE', priority: 'urgent', text: 'Not yet', from: day(1), till: day(2) });
    await put({ code: 'PAST', priority: 'urgent', text: 'Over', from: day(-5), till: day(-1) });
    expect((await current(w.cred))?.text).toBe('Urgent newer');
  });

  it('nothing when the feed has not been confirmed for 24 hours (a withdrawn one never lingers)', async () => {
    const w = await who('owner');
    await put({ code: 'ALL' });
    await synced(new Date(clock - 25 * 3_600_000));
    const r = await call('GET', '/v1/announcements/current', w.cred);
    expect(AnnouncementResponse.parse(r.json()).data).toBeNull();
    await seed.sync.query('DELETE FROM catalogue.announcement_sync_state');
    expect(await current(w.cred)).toBeNull();
  });

  it('withdrawn (gone from the feed) leaves the bar at the next read', async () => {
    const w = await who('owner');
    await put({ code: 'ALL', text: 'Holiday on 25 Dec' });
    expect((await current(w.cred))?.text).toBe('Holiday on 25 Dec');
    await seed.sync.query(`DELETE FROM catalogue.announcement WHERE code = 'ALL'`);
    expect(await current(w.cred)).toBeNull();
  });

  it('links resolve to what this firm can open; a target not there is text only', async () => {
    const w = await who('owner');
    const cases: [Ann['link'], unknown][] = [
      [['product', 'LAP-1'], { target: 'product', id: items.get('LAP-1') }],
      [['product', 'GONE-9'], null],
      [['offer', 'OFF-1'], { target: 'offer', id: expect.any(String) }],
      [['offer', 'NOPE'], null],
      [['brand', 'B1'], { target: 'brand', slug: 'synthobrand' }],
      [['outstanding', null], { target: 'outstanding' }],
      [['help', 'report'], { target: 'help', page: 'report' }],
      [['letter', 'PL-1'], null],
    ];
    for (const [link, want] of cases) {
      await seed.sync.query('DELETE FROM catalogue.announcement');
      await put({ code: 'L', link });
      expect((await current(w.cred))?.link, JSON.stringify(link)).toEqual(want);
    }
    // Orders while ordering is off: no link (the tab is not there).
    await seed.sync.query('DELETE FROM catalogue.announcement');
    await put({ code: 'L', link: ['orders', null] });
    const o = await who('owner', firmA, off);
    expect((await current(o.cred, off))?.link).toBeNull();
  });
});

describe('POST /v1/announcements/:id/dismiss', () => {
  it("two-dealer leak: another firm's announcement cannot be dismissed; a dismissal is the caller's own", async () => {
    const a = await who('owner', firmA);
    const a2 = await who('purchaser', firmA);
    const b = await who('owner', firmB);
    const forB = await put({ code: 'FOR-B', firms: [firmB] });
    expect((await call('POST', `/v1/announcements/${forB}/dismiss`, a.cred)).statusCode).toBe(404);
    expect((await current(b.cred))?.id).toBe(forB);
    const all = await put({ code: 'ALL' });
    expect((await call('POST', `/v1/announcements/${all}/dismiss`, a.cred)).statusCode).toBe(204);
    expect(await current(a.cred)).toBeNull();
    // Another person of the same firm, and another firm, still see it.
    expect((await current(a2.cred))?.id).toBe(all);
    const rows = await seed.admin.query<{ firm_id: string; person_id: string }>(
      'SELECT firm_id, person_id FROM dealer.announcement_dismissal WHERE announcement_id = $1',
      [all],
    );
    expect(rows.rows).toEqual([{ firm_id: firmA, person_id: a.id }]);
  });

  it('role: every role can dismiss an announcement; a bad id is 404', async () => {
    const id = await put({ code: 'ALL' });
    for (const role of ROLES) {
      const w = await who(role);
      expect((await call('POST', `/v1/announcements/${id}/dismiss`, w.cred)).statusCode, role).toBe(
        204,
      );
      expect((await call('POST', `/v1/announcements/${id}/dismiss`, w.cred)).statusCode, role).toBe(
        204,
      );
      expect((await call('POST', '/v1/announcements/not-a-uuid/dismiss', w.cred)).statusCode).toBe(
        404,
      );
      expect(
        (await call('POST', `/v1/announcements/${randomUUID()}/dismiss`, w.cred)).statusCode,
      ).toBe(404);
    }
  });

  it('the web and the phone agree: closed on one, gone on the other; the next one shows', async () => {
    const w = await who('owner');
    const phone = await phoneOf(w);
    const first = await put({ code: 'U', priority: 'urgent', text: 'Urgent first' });
    await put({ code: 'N', text: 'Then this' });
    expect((await current(phone))?.id).toBe(first);
    expect((await call('POST', `/v1/announcements/${first}/dismiss`, w.cred)).statusCode).toBe(204);
    expect((await current(phone))?.text).toBe('Then this');
    expect((await current(w.cred))?.text).toBe('Then this');
  });

  it('usage: announcement_dismiss once from the API; announcement_view only for a visible one', async () => {
    const w = await who('viewer');
    const id = await put({ code: 'ALL' });
    const other = await put({ code: 'FOR-B', firms: [firmB] });
    await call('POST', `/v1/announcements/${id}/dismiss`, w.cred);
    await call('POST', `/v1/announcements/${id}/dismiss`, w.cred);
    const ev = await call('POST', '/v1/events', w.cred, app, {
      events: [
        { kind: 'announcement_view', subjectId: id },
        { kind: 'announcement_view', subjectId: other },
      ],
    });
    expect(ev.statusCode).toBe(204);
    expect(await eventsOf(w.id)).toEqual([
      { kind: 'announcement_dismiss', subject_type: 'announcement', subject_id: id },
      { kind: 'announcement_view', subject_type: 'announcement', subject_id: id },
    ]);
  });
});
