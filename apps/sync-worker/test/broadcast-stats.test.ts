import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BroadcastStatsRequest,
  type BroadcastPeopleResponse,
  type BroadcastStatsResponse,
} from '../src/broadcast-stats/contract.js';
import { clearBroadcastStatsCache } from '../src/broadcast-stats/query.js';
import { createLogger } from '../src/logger.js';
import { PROVISIONING_HEADERS as H } from '../src/provisioning/contract.js';
import { buildProvisioningServer } from '../src/provisioning/server.js';
import { sign } from '../src/provisioning/signature.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

const KEY = Buffer.alloc(32, 7);
const ALLOWED = '10.0.0.7';
const URL_PATH = '/provisioning/v1/broadcast-stats';
const BID = 'MGN-2026-00002';
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let app: FastifyInstance;
let off: FastifyInstance;
let firmA: string;
let firmB: string;
let nA: string;
let nB: string;
const P: Record<string, string> = {};
const cardA = `CA-${randomUUID().slice(0, 6)}`;
const cardB = `CB-${randomUUID().slice(0, 6)}`;

const deps = (extra: Record<string, unknown> = {}) => ({
  pool: sync,
  keys: new Map([['k1', Buffer.alloc(32, 9)]]),
  allowedIps: [ALLOWED],
  log: createLogger({ write: () => undefined }, 'debug'),
  limits: { dailyNewUsers: 10, dailyContactChanges: 3 },
  ...extra,
});

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_bstats');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
  app = buildProvisioningServer(deps({ activityKeys: new Map([['a1', KEY]]) }));
  off = buildProvisioningServer(deps());
  await Promise.all([app.ready(), off.ready()]);
});

afterAll(async () => {
  await Promise.all([app.close(), off.close()]);
  await admin.query('DELETE FROM audit.event WHERE action = $1', ['broadcast_stats.lookup']);
  await seed.close().catch(() => undefined);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

const hash = (s: string) => createHash('sha256').update(s).digest();
async function phone(personId: string): Promise<void> {
  const d = (
    await admin.query<{ id: string }>(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
       VALUES ($1, $2, 'Phone', 'Android', now()) RETURNING id`,
      [personId, hash(randomUUID())],
    )
  ).rows[0]!.id;
  const tok = `fcm${randomUUID().replaceAll('-', '')}:APA91bSECRET`;
  await admin.query(
    `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
     VALUES ($1, $2, 'android', $3, $4)`,
    [personId, d, hash(tok), tok],
  );
}
const notice = async (firm: string, key = `broadcast:${BID}`, opens = 'scheme') =>
  (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, body, opens,
                                        broadcast_type, created_at, fanned_out)
       VALUES ($1, 'broadcast', $2, $3, 'Title', 'Text', $4, 'broadcast', now() - interval '1 hour', true)
       RETURNING id`,
      [firm, key, opens === 'home' ? null : 'SCH-1', opens],
    )
  ).rows[0]!.id;
const msg = (
  n: string,
  firm: string,
  person: string,
  state: string,
  delivered = {},
  reason?: string,
) =>
  admin.query(
    `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, state, reason,
                                      marketing, delivered, sent_at)
     VALUES ($1, $2, $3, 'push', $4, $5, false, $6, CASE WHEN $4 = 'sent' THEN now() END)`,
    [n, firm, person, state, reason ?? null, JSON.stringify(delivered)],
  );

beforeEach(async () => {
  clearBroadcastStatsCache();
  await admin.query(
    `TRUNCATE analytics.event, audit.event, core.notify_message, dealer.notification_read,
              dealer.notification, auth.push_subscription, auth.trusted_device, auth.membership,
              auth.person, core.firm CASCADE`,
  );
  firmA = await seed.firm({ cardCode: cardA });
  firmB = await seed.firm({ cardCode: cardB });
  const mk = async (key: string, name: string, firm: string, role: string) => {
    const p = await seed.person({ mobile: testMobile(), name });
    P[key] = p.id;
    await seed.membership(p.id, firm, role);
  };
  await mk('asha', 'Asha', firmA, 'owner'); // delivered, read, tapped, ordered nothing
  await mk('bela', 'Bela', firmA, 'purchaser'); // push failed, not read
  await mk('chet', 'Chet', firmA, 'viewer'); // no phone: notifications off
  await mk('dev', 'Dev', firmB, 'owner'); // live phone, push skipped daily_cap, read only
  await mk('esha', 'Esha', firmB, 'accounts'); // live phone, no push row
  await seed.membership(P.asha!, firmB, 'viewer'); // Asha is in two stores
  for (const k of ['asha', 'bela', 'dev', 'esha']) await phone(P[k]!);
  await phone(P.asha!); // two phones for Asha
  nA = await notice(firmA);
  nB = await notice(firmB);
  await msg(nA, firmA, P.asha!, 'sent', {
    [randomUUID()]: new Date().toISOString(),
    [randomUUID()]: new Date().toISOString(),
  });
  await msg(nA, firmA, P.bela!, 'failed', {}, 'sender_error');
  await msg(nB, firmB, P.dev!, 'skipped', {}, 'daily_cap');
  await admin.query(
    `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1,$2,$3),($4,$5,$6)`,
    [nA, firmA, P.asha, nB, firmB, P.dev],
  );
  await admin.query(
    `INSERT INTO analytics.event (firm_id, person_id, client, kind, subject_type, subject_id)
     VALUES ($1, $2, 'app', 'notification_open', 'notification', $3)`,
    [firmA, P.asha, nA],
  );
  await admin.query(
    `INSERT INTO analytics.event (firm_id, person_id, client, kind, subject_type, subject_id)
     VALUES ($1, $2, 'app', 'scheme_view', 'scheme', 'SCH-1')`,
    [firmA, P.asha],
  );
});

const body = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    kind: 'broadcast_stats_request',
    broadcastId: BID,
    requestedBy: 'staff@example.com',
    ...over,
  });
function signed(raw: string, o: { key?: Buffer; ts?: string } = {}) {
  const eventId = randomUUID();
  const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
  return {
    'content-type': 'application/json',
    [H.keyId]: 'a1',
    [H.timestamp]: ts,
    [H.eventId]: eventId,
    [H.signature]: sign(o.key ?? KEY, 'a1', ts, eventId, Buffer.from(raw)),
  };
}
const post = (payload: string, headers: Record<string, string>, srv = app, remote = ALLOWED) =>
  srv.inject({ method: 'POST', url: URL_PATH, payload, headers, remoteAddress: remote });
const ask = async <T>(over: Record<string, unknown> = {}): Promise<T> => {
  const raw = body(over);
  const r = await post(raw, signed(raw));
  expect(r.statusCode).toBe(200);
  return r.json() as T;
};

describe('broadcast stats read', () => {
  it('is off (404) without keys, refuses other addresses (403), bad signatures (401)', async () => {
    const raw = body();
    expect((await post(raw, signed(raw), off)).statusCode).toBe(404);
    expect((await post(raw, signed(raw), app, '10.9.9.9')).statusCode).toBe(403);
    expect((await post(raw, signed(raw, { key: Buffer.alloc(32, 1) }))).statusCode).toBe(401);
    expect((await post(raw, signed(raw, { ts: '1000' }))).statusCode).toBe(401);
  });

  it('refuses a malformed request (400) and an oversize one (413)', async () => {
    for (const over of [{ broadcastId: 'a b' }, { extra: 1 }, { limit: 500 }, { view: 'all' }]) {
      const raw = body(over);
      expect((await post(raw, signed(raw))).statusCode).toBe(400);
    }
    const big = body({ q: 'x'.repeat(3000) });
    expect((await post(big, signed(big))).statusCode).toBe(413);
  });

  it('summary: counts stores, people, push reach, notifications off, read, tapped', async () => {
    const r = await ask<BroadcastStatsResponse>();
    expect(r.found).toBe(true);
    expect(r.totals.stores).toBe(2);
    expect(r.totals.people).toBe(5);
    const p = r.totals.push;
    expect(p.people).toBe(3); // Asha, Bela, Dev have a push row
    expect(p.peopleDelivered).toBe(1);
    expect(p.peopleFailed).toBe(1);
    expect(p.skipped).toEqual({ daily_cap: 1 });
    expect(p.phonesDelivered).toBe(2);
    expect(p.phonesFailed).toBe(1);
    expect(p.phonesSentTo).toBe(3);
    expect(p.peopleNoPhone).toBe(1); // Chet
    expect(p.peopleNoApp).toBe(1);
    expect(p.peopleNoPush).toBe(1); // Esha
    expect(r.totals.read).toBe(2);
    expect(r.totals.tapped).toBe(1);
    expect(r.stores.map((s) => s.cardCode).sort()).toEqual([cardA, cardB].sort());
    const a = r.stores.find((s) => s.cardCode === cardA)!;
    expect(a).toMatchObject({ people: 3, pushSent: 1, read: 1, tapped: 1 });
  });

  it('carries no phone number, token or device id', async () => {
    const raw = body();
    const text =
      (await post(raw, signed(raw))).body + JSON.stringify(await ask({ view: 'people' }));
    expect(text).not.toMatch(/\+91|APA91b|token|device_id|mobile/i);
  });

  it('is found:false before the broadcasts sync made a notice', async () => {
    const r = await ask<BroadcastStatsResponse>({ broadcastId: 'MGN-2026-09999' });
    expect(r.found).toBe(false);
    expect(r.totals.people).toBe(0);
  });

  it('answers a signed body', async () => {
    const raw = body();
    const res = await post(raw, signed(raw));
    const h = res.headers;
    const key = Buffer.from(KEY);
    expect(
      sign(key, 'a1', String(h[H.timestamp]), String(h[H.eventId]), Buffer.from(res.body)),
    ).toBe(h[H.signature]);
  });

  it('people: words for each push state, read, tapped and what the scheme page shows', async () => {
    const r = await ask<BroadcastPeopleResponse>({ view: 'people' });
    expect(r.total).toBe(6); // Asha twice (two stores)
    expect(r.opens).toBe('scheme');
    expect(r.counts).toEqual({ all: 6, notRead: 4, read: 2, tapped: 1, off: 1 });
    const by = (n: string, card = '') =>
      r.rows.filter((x) => x.name === n && x.cardCode.includes(card));
    const asha = by('Asha', 'CA')[0]!;
    expect(asha).toMatchObject({ push: 'delivered', role: 'owner' });
    expect(asha.readAt).not.toBeNull();
    expect(asha.tappedAt).not.toBeNull();
    expect(asha.viewedAt).not.toBeNull();
    expect(by('Bela')[0]).toMatchObject({ push: 'failed', readAt: null, tappedAt: null });
    expect(by('Chet')[0]).toMatchObject({ push: 'no_app' });
    expect(by('Dev')[0]).toMatchObject({ push: 'skipped', pushReason: 'daily_cap' });
    expect(by('Esha')[0]).toMatchObject({ push: 'not_sent' });
    expect(by('Asha', 'CB')[0]).toMatchObject({ push: 'not_sent' });
  });

  it('people: filters, searches, sorts and pages', async () => {
    const f = async (over: Record<string, unknown>) =>
      (await ask<BroadcastPeopleResponse>({ view: 'people', ...over })).rows.map((x) => x.name);
    expect(await f({ filter: 'off' })).toEqual(['Chet']);
    expect(await f({ filter: 'tapped' })).toEqual(['Asha']);
    expect((await f({ filter: 'read' })).sort()).toEqual(['Asha', 'Dev']);
    expect((await f({ filter: 'not_read' })).sort()).toEqual(['Asha', 'Bela', 'Chet', 'Esha']);
    expect(await f({ q: 'bela' })).toEqual(['Bela']);
    expect(await f({ q: cardB.toLowerCase() })).toEqual(['Asha', 'Dev', 'Esha']);
    expect((await f({ sort: 'name', dir: 'desc' }))[0]).toBe('Esha');
    const page2 = await ask<BroadcastPeopleResponse>({ view: 'people', limit: 2, offset: 2 });
    expect(page2.rows).toHaveLength(2);
    expect(page2.total).toBe(6);
    expect(page2.offset).toBe(2);
  });

  it('writes one audit event per lookup that opens (offset 0), none for later pages', async () => {
    await ask({ view: 'people' });
    await ask({ view: 'people', offset: 2, limit: 2 });
    await ask({});
    const n = await admin.query(
      `SELECT detail FROM audit.event WHERE action = 'broadcast_stats.lookup'`,
    );
    expect(n.rowCount).toBe(2);
    expect(JSON.stringify(n.rows)).not.toMatch(/mobile|token/i);
  });

  it('matches the golden vector in docs/broadcast-stats-contract.md', () => {
    const doc = readFileSync(
      new URL('../../../docs/broadcast-stats-contract.md', import.meta.url),
      'utf8',
    );
    const raw = /body\s+`([^`]+)`/.exec(doc)?.[1] ?? '';
    const want = /gives signature `([^`]+)`/.exec(doc)?.[1];
    const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    expect(
      sign(key, 'a1', '1795000000', '00000000-0000-4000-8000-000000000008', Buffer.from(raw)),
    ).toBe(want);
    expect(BroadcastStatsRequest.safeParse(JSON.parse(raw)).success).toBe(true);
  });

  it('keeps the notice of another broadcast and of other kinds out', async () => {
    await notice(firmA, 'broadcast:MGN-2026-00003');
    const r = await ask<BroadcastStatsResponse>();
    expect(r.totals.people).toBe(5);
    void nB;
  });
});
