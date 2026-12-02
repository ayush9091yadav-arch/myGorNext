import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { PROVISIONING_HEADERS as H } from '../src/provisioning/contract.js';
import { buildProvisioningServer } from '../src/provisioning/server.js';
import { sign } from '../src/provisioning/signature.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

const KEY = Buffer.alloc(32, 9);
const ALLOWED = '10.0.0.7';
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let app: FastifyInstance;
let lines: string[] = [];
let card: string;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_provsrv');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
  app = buildProvisioningServer({
    pool: sync,
    keys: new Map([['k1', KEY]]),
    allowedIps: [ALLOWED],
    log: createLogger({ write: (s: string) => void lines.push(s) }, 'debug'),
    limits: { dailyNewUsers: 10, dailyContactChanges: 3 },
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  await admin.query(
    `TRUNCATE provisioning.event, provisioning.quarantine, provisioning.held_change, audit.alert,
              auth.message_outbox, auth.membership, auth.person, core.firm CASCADE`,
  );
  card = `C-${randomUUID().slice(0, 8)}`;
  await seed.firm({ cardCode: card });
  lines = [];
});

function body(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'user.upsert',
    personRef: `PU-${randomUUID().slice(0, 8)}`,
    seq: 1,
    displayName: 'Test Person',
    mobile: testMobile(),
    email: null,
    status: 'active',
    memberships: [{ cardCode: card, role: 'owner', status: 'active' }],
    secondApprovalForMoreThan3Firms: false,
    ...over,
  });
}

function signed(raw: string, o: { eventId?: string; key?: Buffer; ts?: string } = {}) {
  const eventId = o.eventId ?? randomUUID();
  const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
  return {
    'content-type': 'application/json',
    [H.keyId]: 'k1',
    [H.timestamp]: ts,
    [H.eventId]: eventId,
    [H.signature]: sign(o.key ?? KEY, 'k1', ts, eventId, Buffer.from(raw)),
  };
}

const post = (payload: string, headers: Record<string, string>, remoteAddress = ALLOWED) =>
  app.inject({ method: 'POST', url: '/provisioning/v1/events', payload, headers, remoteAddress });

async function recorded(): Promise<number> {
  const r = await admin.query('SELECT 1 FROM provisioning.event');
  return r.rowCount ?? 0;
}

describe('POST /provisioning/v1/events', () => {
  it('request from a non-allowed IP is 403 before any parsing', async () => {
    const raw = body();
    for (const [payload, headers] of [
      [raw, signed(raw)],
      ['{not json', { 'content-type': 'application/json' }],
      ['x'.repeat(300 * 1024), { 'content-type': 'application/json' }],
      ['a=1', { 'content-type': 'text/plain' }],
    ] as const) {
      const res = await post(payload, headers, '10.0.0.8');
      expect(res.statusCode).toBe(403);
    }
    expect(await recorded()).toBe(0);
  });

  it('an IPv4-mapped IPv6 address of an allowed host is allowed', async () => {
    const raw = body();
    const res = await post(raw, signed(raw), `::ffff:${ALLOWED}`);
    expect(res.statusCode).toBe(200);
  });

  it('bad signature is 401 and records nothing', async () => {
    const raw = body();
    const cases: Record<string, string>[] = [
      signed(raw, { key: Buffer.alloc(32, 1) }),
      { ...signed(raw), [H.keyId]: 'k9' },
      signed(raw, { ts: String(Math.floor(Date.now() / 1000) - 301) }),
      { 'content-type': 'application/json' },
    ];
    for (const headers of cases) {
      const res = await post(raw, headers);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'unauthorized' });
    }
    // A signature over another body.
    const res = await post(raw.replace('"seq":1', '"seq":2'), signed(raw));
    expect(res.statusCode).toBe(401);
    expect(await recorded()).toBe(0);
  });

  it('a signed event is applied; its retry is a 200 duplicate', async () => {
    const raw = body();
    const eventId = randomUUID();
    const first = await post(raw, signed(raw, { eventId }));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ outcome: 'applied' });
    // A retry carries a fresh timestamp and the same event id.
    const retry = await post(raw, signed(raw, { eventId }));
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual({ outcome: 'duplicate' });
    expect(await recorded()).toBe(1);
  });

  it('a quarantine is a 200 with the outcome, never an error', async () => {
    const raw = body({
      memberships: [{ cardCode: 'C-NOT-ACTIVE', role: 'owner', status: 'active' }],
    });
    const res = await post(raw, signed(raw));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
  });

  it('a signed body that breaks the contract is 400 and recorded as rejected', async () => {
    for (const raw of [
      body({ mobile: '9876543210' }),
      body({ extra: 1 }),
      '{"type":"user.delete"}',
      'not json',
    ]) {
      const eventId = randomUUID();
      const res = await post(raw, signed(raw, { eventId }));
      expect(res.statusCode, raw).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_event' });
      const row = await admin.query<{ outcome: string; reason: string }>(
        'SELECT outcome, reason FROM provisioning.event WHERE event_id = $1',
        [eventId],
      );
      expect(row.rows).toEqual([{ outcome: 'rejected', reason: 'invalid_event' }]);
    }
  });

  it('a malformed event id header is 400; a body over 256 KB is 413', async () => {
    const raw = body();
    const bad = await post(raw, { ...signed(raw, { eventId: 'not-a-uuid' }) });
    expect(bad.statusCode).toBe(400);
    const big = JSON.stringify({ pad: 'x'.repeat(257 * 1024) });
    const res = await post(big, signed(big));
    expect(res.statusCode).toBe(413);
    expect(await recorded()).toBe(0);
  });

  it('never logs the signature, the key or the mobile', async () => {
    const mobile = testMobile();
    const raw = body({ mobile });
    const headers = signed(raw);
    await post(raw, headers);
    await post(raw, { ...headers, [H.signature]: 'AAAA' });
    const text = lines.join('\n');
    expect(text).toContain('provisioning event');
    expect(text).not.toContain(headers[H.signature]);
    expect(text).not.toContain(KEY.toString('base64'));
    expect(text).not.toContain(mobile.slice(-10));
  });
});
