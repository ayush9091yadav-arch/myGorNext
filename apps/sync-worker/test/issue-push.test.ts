import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { IssuePush } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeIssueReceiver, HttpIssueReceiver } from '../src/issues/receiver.js';
import {
  FAILING_AFTER_TRIES,
  GIVE_UP_AFTER_TRIES,
  IssuePushJob,
  backoffMinutes,
} from '../src/issues/push.js';
import { createLogger } from '../src/logger.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';
import { useIsolatedDatabase } from './helpers/db.js';

const KEY = Buffer.alloc(32, 5);
const KEYS = new Map([['p1', KEY]]);
const NOW = new Date('2026-11-22T06:00:00.000Z');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);
let firmId: string;
let personId: string;

// ---------------------------------------------------------------- a local Sales Connect fake
type Mode =
  | 'ack'
  | 'dup'
  | 'bad_request'
  | 'proxy_400'
  | 'replayed_400'
  | 'down'
  | 'unsigned'
  | 'wrong_id'
  | 'not_found'
  | 'busy'
  | 'huge';
let mode: Mode = 'ack';
const received: { headers: IncomingMessage['headers']; body: Buffer; verified: boolean }[] = [];
let server: Server;
let url: string;

function answer(
  res: ServerResponse,
  status: number,
  doc: unknown,
  signed = true,
  echo?: string,
): void {
  const body = Buffer.from(JSON.stringify(doc));
  const ts = String(Math.floor(Date.now() / 1000));
  const ev = echo ?? randomUUID();
  res.writeHead(status, {
    'content-type': 'application/json',
    ...(signed && {
      'x-portal-key-id': 'p1',
      'x-portal-timestamp': ts,
      'x-portal-event-id': ev,
      'x-portal-signature': sign(KEY, 'p1', ts, ev, body),
    }),
  });
  res.end(body);
}

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_issues');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  firmId = randomUUID();
  personId = randomUUID();
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', true)`,
    [firmId, `IP-${tag}`],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, ext_ref)
     VALUES ($1, $2, 'Partner One', 'active', $3)`,
    [personId, `+9100${Date.now() % 1e8}`, `PU-${tag}`],
  );
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const h = (n: string) => String(req.headers[n] ?? '');
      const v = verifySignature(
        {
          keyId: h('x-portal-key-id'),
          timestamp: h('x-portal-timestamp'),
          eventId: h('x-portal-event-id'),
          signature: h('x-portal-signature'),
        },
        body,
        KEYS,
        Date.now(),
      );
      received.push({ headers: req.headers, body, verified: v.ok });
      const id = (JSON.parse(body.toString()) as { id: string }).id;
      const ack = { v: 1, kind: 'issue_ack', id, name: 'PI-2026-00001' };
      if (!v.ok) return answer(res, 401, { error: 'unsigned' });
      if (mode === 'ack') return answer(res, 200, ack);
      if (mode === 'dup') return answer(res, 409, ack);
      // Ruling 549: a refusal counts only signed for this request (the event id echoed).
      if (mode === 'bad_request')
        return answer(res, 400, { error: 'bad' }, true, h('x-portal-event-id'));
      if (mode === 'proxy_400') return answer(res, 400, { error: 'waf' }, false);
      if (mode === 'replayed_400') return answer(res, 400, { error: 'bad' });
      if (mode === 'down') return answer(res, 503, { error: 'down' });
      if (mode === 'not_found') return answer(res, 404, { error: 'no such method' }, false);
      if (mode === 'busy') return answer(res, 429, { error: 'slow down' }, false);
      if (mode === 'huge') return answer(res, 200, { ...ack, pad: 'x'.repeat(20_000) });
      if (mode === 'unsigned') return answer(res, 200, ack, false);
      return answer(res, 200, { ...ack, id: randomUUID() });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/issue`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await sync.query('DELETE FROM dealer.partner_issue WHERE firm_id = $1', [firmId]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personId]);
  await sync.query('DELETE FROM core.firm WHERE id = $1', [firmId]);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  mode = 'ack';
  received.length = 0;
  lines.length = 0;
  await admin.query('DELETE FROM dealer.partner_issue');
  await admin.query('TRUNCATE audit.alert');
});

const TEXT = 'Invoice IN 2611 is not in my documents.\nPlease check.';
async function issue(created = NOW): Promise<string> {
  const r = await admin.query<{ id: string }>(
    `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body, created_at, next_push_at)
     VALUES ($1, $2, 'accounts', 'document_missing', $3, $4, $4) RETURNING id`,
    [firmId, personId, TEXT, created],
  );
  return r.rows[0]!.id;
}
const job = (now = NOW) =>
  new IssuePushJob({
    pool: sync,
    receiver: new HttpIssueReceiver({ url, keys: KEYS }),
    log,
    now: () => now,
  });
const row = async (id: string) =>
  (
    await admin.query<{
      push_state: string;
      push_tries: number;
      next_push_at: Date;
      sc_name: string | null;
      pushed_at: Date | null;
    }>(
      'SELECT push_state, push_tries, next_push_at, sc_name, pushed_at FROM dealer.partner_issue WHERE id = $1',
      [id],
    )
  ).rows[0]!;
const alerts = async () =>
  (
    await admin.query<{ code: string; detail: unknown }>(
      'SELECT code, detail FROM audit.alert ORDER BY at, code',
    )
  ).rows;

describe('IssuePushJob', () => {
  it('Ruling 525: a report of a demo store is never sent and stays pending; a real one goes', async () => {
    const demoId = await issue();
    const realFirm = firmId;
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [realFirm]);
    try {
      expect(await job().runOnce()).toEqual({ outcome: 'ok', sent: 0, refused: 0, retry: 0 });
      expect(received).toHaveLength(0);
      expect(await row(demoId)).toMatchObject({ push_state: 'pending', push_tries: 0 });
    } finally {
      await admin.query('UPDATE core.firm SET demo = false WHERE id = $1', [realFirm]);
    }
    expect(await job().runOnce()).toEqual({ outcome: 'ok', sent: 1, refused: 0, retry: 0 });
    expect((await row(demoId)).push_state).toBe('sent');
  });

  it('sends one signed body with type, text, firm and user only; an ack marks it sent', async () => {
    const id = await issue();
    expect(await job().runOnce()).toEqual({ outcome: 'ok', sent: 1, refused: 0, retry: 0 });
    expect(received).toHaveLength(1);
    expect(received[0]?.verified).toBe(true);
    const body = JSON.parse(received[0]!.body.toString()) as unknown;
    expect(IssuePush.parse(body)).toEqual({
      v: 1,
      kind: 'issue',
      id,
      firm: `IP-${tag}`,
      user: { ref: `PU-${tag}`, name: 'Partner One', role: 'accounts' },
      type: 'document_missing',
      text: TEXT,
      createdAt: NOW.toISOString(),
    });
    expect(received[0]!.body.toString()).not.toMatch(/\+9100|mobile|device/);
    expect(await row(id)).toMatchObject({
      push_state: 'sent',
      push_tries: 1,
      sc_name: 'PI-2026-00001',
    });
    // nothing pending: the next run sends nothing
    expect(await job().runOnce()).toEqual({ outcome: 'ok', sent: 0, refused: 0, retry: 0 });
    expect(received).toHaveLength(1);
    // logs never carry the text or the name
    expect(lines.join('')).not.toMatch(/Invoice IN 2611|Partner One/);
  });

  it('409 (already there) also counts as delivered', async () => {
    mode = 'dup';
    const id = await issue();
    await job().runOnce();
    expect((await row(id)).push_state).toBe('sent');
  });

  it('a 400 (the body is refused) is final, with one alert naming the id only', async () => {
    mode = 'bad_request';
    const id = await issue();
    expect(await job().runOnce()).toMatchObject({ refused: 1 });
    expect(await row(id)).toMatchObject({ push_state: 'refused', push_tries: 1 });
    const a = await alerts();
    expect(a).toEqual([{ code: 'issue_push_refused', detail: { count: 1, issues: [id] } }]);
    expect(JSON.stringify(a)).not.toMatch(/Invoice/);
    await job(new Date(NOW.getTime() + 86_400_000)).runOnce();
    expect(received).toHaveLength(1);
  });

  it('a refusal on a day that already had one is not lost: the alert repeats until resolved', async () => {
    mode = 'bad_request';
    const first = await issue();
    await job().runOnce();
    const second = await issue(new Date(NOW.getTime() + 60_000));
    await job(new Date(NOW.getTime() + 3_600_000)).runOnce();
    // same day: still the one alert (at most one a day)
    expect(await alerts()).toHaveLength(1);
    // the next day, with nothing new to send, both are named
    await job(new Date(NOW.getTime() + 25 * 3_600_000)).runOnce();
    const a = await alerts();
    expect(a).toHaveLength(2);
    expect(a[1]?.detail).toEqual({ count: 2, issues: [first, second] });
    // once handled (resolved), it stops
    await admin.query(`UPDATE dealer.partner_issue SET status = 'resolved'`);
    await job(new Date(NOW.getTime() + 60 * 3_600_000)).runOnce();
    expect(await alerts()).toHaveLength(2);
  });

  it('a 401, 404 or 429, an unsigned 400 (a proxy or WAF page) or a 400 signed for another request says nothing about the report: tried again, never refused', async () => {
    for (const m of ['not_found', 'busy', 'proxy_400', 'replayed_400'] as const) {
      await admin.query('DELETE FROM dealer.partner_issue');
      mode = m;
      const id = await issue();
      expect(await job().runOnce(), m).toMatchObject({ retry: 1, refused: 0 });
      expect(await row(id), m).toMatchObject({ push_state: 'pending', push_tries: 1 });
    }
    expect(await alerts()).toEqual([]);
  });

  it('an answer over 16 KB is not read to the end and counts as not delivered', async () => {
    mode = 'huge';
    const id = await issue();
    expect(await job().runOnce()).toMatchObject({ retry: 1 });
    expect(await row(id)).toMatchObject({ push_state: 'pending', push_tries: 1 });
    expect(lines.join('')).toMatch(/too_large/);
  });

  it('no report is retried for ever: after about a week it is refused and alerted', async () => {
    mode = 'down';
    const id = await issue();
    await admin.query('UPDATE dealer.partner_issue SET push_tries = $2 WHERE id = $1', [
      id,
      GIVE_UP_AFTER_TRIES - 2,
    ]);
    expect(await job().runOnce()).toMatchObject({ retry: 1 });
    const due = (await row(id)).next_push_at;
    expect(await job(due).runOnce()).toMatchObject({ refused: 1 });
    expect(await row(id)).toMatchObject({
      push_state: 'refused',
      push_tries: GIVE_UP_AFTER_TRIES,
    });
    expect((await alerts()).map((x) => x.code).sort()).toEqual([
      'issue_push_failing',
      'issue_push_refused',
    ]);
    // 1 + 5 + 30 minutes, then hourly: between 6 and 8 days in all
    let minutes = 0;
    for (let t = 1; t < GIVE_UP_AFTER_TRIES; t++) minutes += backoffMinutes(t);
    expect(minutes / 1440).toBeGreaterThan(6);
    expect(minutes / 1440).toBeLessThan(8);
  });

  it('a receiver that throws is one failed try; the reports after it still go', async () => {
    const bad = await issue(new Date(NOW.getTime() - 60_000));
    const good = await issue();
    const fake = new FakeIssueReceiver('test');
    const flaky = {
      send: (id: string, body: Buffer) =>
        id === bad ? Promise.reject(new TypeError('boom')) : fake.send(id, body),
    };
    const run = await new IssuePushJob({
      pool: sync,
      receiver: flaky,
      log,
      now: () => NOW,
    }).runOnce();
    expect(run).toMatchObject({ retry: 1, sent: 1 });
    expect(await row(bad)).toMatchObject({ push_state: 'pending', push_tries: 1 });
    expect((await row(good)).push_state).toBe('sent');
  });

  it('5xx, an unsigned answer or an ack for another id is retried with backoff', async () => {
    for (const m of ['down', 'unsigned', 'wrong_id'] as const) {
      await admin.query('DELETE FROM dealer.partner_issue');
      mode = m;
      const id = await issue();
      expect(await job().runOnce(), m).toMatchObject({ retry: 1, sent: 0 });
      const r = await row(id);
      expect(r, m).toMatchObject({ push_state: 'pending', push_tries: 1, sc_name: null });
      expect(r.next_push_at.getTime() - NOW.getTime(), m).toBe(60_000);
      // not due yet: nothing is sent
      const before = received.length;
      await job(new Date(NOW.getTime() + 30_000)).runOnce();
      expect(received.length).toBe(before);
    }
    expect([1, 2, 3, 4, 5, 9].map(backoffMinutes)).toEqual([1, 5, 30, 60, 60, 60]);
  });

  it(`alerts issue_push_failing from the ${FAILING_AFTER_TRIES}th failed try, then delivers`, async () => {
    mode = 'down';
    const id = await issue();
    let t = NOW.getTime();
    for (let i = 0; i < FAILING_AFTER_TRIES; i++) {
      await job(new Date(t)).runOnce();
      t = (await row(id)).next_push_at.getTime();
    }
    expect((await alerts()).map((x) => x.code)).toEqual(['issue_push_failing']);
    mode = 'ack';
    await job(new Date(t)).runOnce();
    expect((await row(id)).push_state).toBe('sent');
  });

  it('a wrong key on the push is a 401 at Sales Connect: tried again once the key is right', async () => {
    const id = await issue();
    const wrong = new IssuePushJob({
      pool: sync,
      receiver: new HttpIssueReceiver({ url, keys: new Map([['p1', Buffer.alloc(32, 1)]]) }),
      log,
      now: () => NOW,
    });
    expect(await wrong.runOnce()).toMatchObject({ retry: 1 });
    expect(received[0]?.verified).toBe(false);
    expect((await row(id)).push_state).toBe('pending');
    await job(new Date(NOW.getTime() + 60_000)).runOnce();
    expect(await row(id)).toMatchObject({ push_state: 'sent', push_tries: 2 });
  });

  it('oldest first, at most 20 a run; a second run under the lock is busy', async () => {
    for (let i = 0; i < 22; i++) await issue(new Date(NOW.getTime() - (22 - i) * 1000));
    expect(await job().runOnce()).toMatchObject({ sent: 20 });
    expect(await job().runOnce()).toMatchObject({ sent: 2 });
    const c = await sync.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('issue_push'))`);
      expect(await job().runOnce()).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('issue_push'))`);
      c.release();
    }
  });

  it('the fake receiver acknowledges in development and test only', async () => {
    expect(() => new FakeIssueReceiver('production')).toThrow(/development or test/);
    const fake = new FakeIssueReceiver('test');
    const id = await issue();
    await new IssuePushJob({ pool: sync, receiver: fake, log, now: () => NOW }).runOnce();
    expect((await row(id)).sc_name).toBe('PI-DEV-00001');
    expect(fake.recent(5).map((r) => r.id)).toEqual([id]);
  });
});

describe('push signing (contract golden vector)', () => {
  it('matches docs/team-issues-contract.md', () => {
    const doc = readFileSync(
      new URL('../../../docs/team-issues-contract.md', import.meta.url),
      'utf8',
    );
    const section = doc.slice(doc.indexOf('#### Golden vector'));
    const field = (label: string) => {
      const m = new RegExp(`- ${label}[^:]*: \`([^\`]+)\``).exec(section);
      if (!m?.[1]) throw new Error(`no ${label} in the contract`);
      return m[1];
    };
    const key = Buffer.from(field('Key'), 'base64');
    expect(key).toEqual(Buffer.from([...Array(32).keys()]));
    const body = field('Body');
    expect(IssuePush.safeParse(JSON.parse(body)).success).toBe(true);
    expect(
      sign(key, field('Key id'), field('Timestamp'), field('Event id'), Buffer.from(body)),
    ).toBe(field('Signature'));
  });
});

describe('dev issues route', () => {
  it('/dev/issues exists only when a fake receiver is passed', async () => {
    const { buildHealthServer } = await import('../src/health.js');
    const checks = { checkRedis: async () => true, checkDb: async () => true };
    const without = buildHealthServer(checks);
    expect((await without.inject({ method: 'GET', url: '/dev/issues' })).statusCode).toBe(404);
    const fake = new FakeIssueReceiver('test');
    await fake.send(randomUUID(), Buffer.from('{"kind":"issue"}'));
    const withFake = buildHealthServer(checks, undefined, fake);
    const r = await withFake.inject({ method: 'GET', url: '/dev/issues' });
    expect((r.json() as { issues: unknown[] }).issues).toHaveLength(1);
    await Promise.all([without.close(), withFake.close()]);
  });
});
