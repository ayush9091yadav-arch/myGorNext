import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OrderIssuePush, OrderIssueStatusAnswer, OrderIssueStatusEntry } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeOrderChannel, HttpOrderChannel } from '../src/orders/channel.js';
import { OrderIssuePushJob } from '../src/order-issues/push.js';
import { purgeRefusedOrderIssuePhotos } from '../src/order-issues/retention.js';
import { OrderIssueStatusJob } from '../src/order-issues/status.js';
import { createLogger } from '../src/logger.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 405: "Help with this order" over the SC-7 sibling endpoints, against a local Sales Connect.
const KEY = Buffer.alloc(32, 9);
const KEYS = new Map([['o1', KEY]]);
const NOW = new Date('2026-11-23T06:00:00.000Z');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);
let firmA: string;
let firmB: string;
let personA: string;

type Mode = 'ack' | 'dup' | 'refuse' | 'refuse_unsigned' | 'down' | 'wrong_kind' | 'other_event';
let mode: Mode = 'ack';
let statusDoc: (ids: string[]) => unknown = (ids) => ({
  v: 1,
  kind: 'order_issue_status',
  generatedAt: NOW.toISOString(),
  issues: [],
  unknown: ids,
});
const received: { path: string; body: Buffer; verified: boolean }[] = [];
let server: Server;
let base: string;

function answer(res: ServerResponse, status: number, doc: unknown, eventId: string, signed = true) {
  const body = Buffer.from(JSON.stringify(doc));
  const ts = String(Math.floor(Date.now() / 1000));
  res.writeHead(status, {
    'content-type': 'application/json',
    ...(signed && {
      'x-portal-key-id': 'o1',
      'x-portal-timestamp': ts,
      'x-portal-event-id': eventId,
      'x-portal-signature': sign(KEY, 'o1', ts, eventId, body),
    }),
  });
  res.end(body);
}

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_order_issues');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  [firmA, firmB, personA] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [f, card] of [
    [firmA, `IA-${tag}`],
    [firmB, `IB-${tag}`],
  ] as const)
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', true)`,
      [f, card],
    );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, ext_ref)
     VALUES ($1, $2, 'Partner One', 'active', $3)`,
    [personA, `+9100${(Date.now() % 1e7) * 10 + 3}`, `PU-${tag}`],
  );
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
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
      received.push({ path: req.url ?? '', body, verified: v.ok });
      const ev = h('x-portal-event-id');
      if (!v.ok) return answer(res, 401, {}, ev, false);
      const doc = JSON.parse(body.toString()) as { id?: string; ids?: string[] };
      if (req.url === '/issue-status') return answer(res, 200, statusDoc(doc.ids ?? []), ev);
      const ack = { v: 1, kind: 'order_issue_ack', id: doc.id, name: 'PI-2026-00007' };
      if (mode === 'ack') return answer(res, 200, ack, ev);
      if (mode === 'dup') return answer(res, 409, ack, ev);
      if (mode === 'refuse') return answer(res, 422, { error: 'unknown_order' }, ev);
      if (mode === 'refuse_unsigned') return answer(res, 422, { error: 'x' }, ev, false);
      if (mode === 'down') return answer(res, 503, {}, ev, false);
      if (mode === 'wrong_kind') return answer(res, 200, { ...ack, kind: 'order_ack' }, ev);
      return answer(res, 200, ack, randomUUID());
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await admin.query('DELETE FROM dealer.order_request WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personA]);
  await sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [[firmA, firmB]]);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  mode = 'ack';
  received.length = 0;
  lines.length = 0;
  await admin.query('DELETE FROM dealer.notification WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await admin.query('DELETE FROM dealer.order_request WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await admin.query('TRUNCATE audit.alert');
});

const channel = () =>
  new HttpOrderChannel({
    pushUrl: `${base}/push`,
    statusUrl: `${base}/status`,
    issuePushUrl: `${base}/issue-push`,
    issueStatusUrl: `${base}/issue-status`,
    keys: KEYS,
  });
const pushJob = (ch: HttpOrderChannel | FakeOrderChannel = channel()) =>
  new OrderIssuePushJob({ pool: sync, channel: ch, log, now: () => NOW });
const statusJob = (now = NOW, ch: HttpOrderChannel | FakeOrderChannel = channel()) =>
  new OrderIssueStatusJob({ pool: sync, channel: ch, log, now: () => now });

async function order(push: 'pending' | 'sent' | 'refused' = 'sent', firm = firmA) {
  return (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
         total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code, push_state, pushed_at,
         sc_name)
       VALUES ($1, $2, 'purchaser', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 1,
               '100.00', 'Shop', ARRAY['Lane'], false, $3, CASE WHEN $3 = 'sent' THEN now() END,
               CASE WHEN $3 = 'sent' THEN 'SOA-9' END)
       RETURNING id`,
      [firm, personA, push],
    )
  ).rows[0]!.id;
}

async function issue(orderId: string, firm = firmA, photos = 1, note: string | null = 'Box torn') {
  const id = (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type, body, photo_count,
         created_at, next_push_at)
       VALUES ($1, $2, $3, 'purchaser', 'damaged_item', $4, $5, $6, $6) RETURNING id`,
      [orderId, firm, personA, note, photos, NOW],
    )
  ).rows[0]!.id;
  for (let n = 1; n <= photos; n++)
    await admin.query(
      `INSERT INTO dealer.order_issue_photo (issue_id, firm_id, n, content_type, bytes)
       VALUES ($1, $2, $3, 'image/jpeg', $4)`,
      [id, firm, n, JPEG],
    );
  return id;
}

/** Marks an issue as acknowledged by Sales Connect. */
async function sent(id: string) {
  await admin.query(
    `UPDATE dealer.order_issue SET push_state = 'sent', pushed_at = now(), sc_name = 'PI-1' WHERE id = $1`,
    [id],
  );
}

const row = async (id: string) =>
  (
    await admin.query<{
      push_state: string;
      push_tries: number;
      sc_name: string | null;
      status: string;
      photos: number;
    }>(
      `SELECT push_state, push_tries, sc_name, status,
              (SELECT count(*)::int FROM dealer.order_issue_photo p WHERE p.issue_id = i.id) AS photos
         FROM dealer.order_issue i WHERE id = $1`,
      [id],
    )
  ).rows[0]!;
const alerts = async () =>
  (await admin.query<{ code: string }>('SELECT code FROM audit.alert')).rows.map((r) => r.code);

describe('OrderIssuePushJob', () => {
  it('sends one signed order_issue with the photos; the ack marks it sent and drops the photos', async () => {
    const o = await order();
    const id = await issue(o, firmA, 2);
    expect(await pushJob().runOnce()).toEqual({ outcome: 'ok', sent: 1, refused: 0, retry: 0 });
    expect(received).toHaveLength(1);
    expect(received[0]!.path).toBe('/issue-push');
    expect(received[0]!.verified).toBe(true);
    const body = OrderIssuePush.parse(JSON.parse(received[0]!.body.toString()));
    expect(body).toMatchObject({
      kind: 'order_issue',
      id,
      orderId: o,
      firm: `IA-${tag}`,
      placedBy: { ref: `PU-${tag}`, name: 'Partner One', role: 'purchaser' },
      type: 'damaged_item',
      text: 'Box torn',
      createdAt: NOW.toISOString(),
    });
    expect(body.photos.map((p) => Buffer.from(p.data, 'base64'))).toEqual([JPEG, JPEG]);
    expect(await row(id)).toMatchObject({
      push_state: 'sent',
      sc_name: 'PI-2026-00007',
      photos: 0,
    });
    // sent once only
    await pushJob().runOnce();
    expect(received).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('Box torn');
  });

  it('Ruling 527: an issue of a demo firm is never sent or asked about; a real one is', async () => {
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [firmB]);
    try {
      const demoOrder = await order('sent', firmB);
      const demoIssue = await issue(demoOrder, firmB);
      const realOrder = await order();
      const realIssue = await issue(realOrder);
      expect(await pushJob().runOnce()).toMatchObject({ outcome: 'ok', sent: 1 });
      expect(received).toHaveLength(1);
      expect(JSON.parse(received[0]!.body.toString())).toMatchObject({ id: realIssue });
      expect(await row(demoIssue)).toMatchObject({ push_state: 'pending', push_tries: 0 });
      // Marked sent anyway: the status pull still never asks about it.
      await sent(demoIssue);
      await sent(realIssue);
      const asked: string[] = [];
      statusDoc = (ids) => {
        asked.push(...ids);
        return {
          v: 1,
          kind: 'order_issue_status',
          generatedAt: NOW.toISOString(),
          issues: [],
          unknown: ids,
        };
      };
      await statusJob().runOnce();
      expect(asked).toEqual([realIssue]);
    } finally {
      await admin.query('UPDATE core.firm SET demo = false WHERE id = $1', [firmB]);
    }
  });

  it('waits for its order; an issue on an order GroNext refused is refused', async () => {
    const waiting = await issue(await order('pending'));
    const lost = await issue(await order('refused'));
    await pushJob().runOnce();
    expect(received).toHaveLength(0);
    expect((await row(waiting)).push_state).toBe('pending');
    expect((await row(lost)).push_state).toBe('refused');
    // Ruling 549 (review finding 10): a refused request for help that is still open is alerted, by id.
    const a = await admin.query<{ detail: { issues: string[] } }>(
      `SELECT detail FROM audit.alert WHERE code = 'order_issue_push_refused'`,
    );
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]!.detail.issues).toContain(lost);
  });

  it('409 counts as received; a signed 422 is final; an unsigned one or a 503 is tried again', async () => {
    mode = 'dup';
    const a = await issue(await order(), firmA, 0, null);
    await pushJob().runOnce();
    expect((await row(a)).push_state).toBe('sent');
    mode = 'refuse';
    const b = await issue(await order());
    await pushJob().runOnce();
    expect((await row(b)).push_state).toBe('refused');
    for (const m of ['refuse_unsigned', 'down', 'wrong_kind', 'other_event'] as const) {
      mode = m;
      const c = await issue(await order());
      await pushJob().runOnce();
      expect(await row(c), m).toMatchObject({ push_state: 'pending', push_tries: 1, photos: 1 });
      await admin.query('DELETE FROM dealer.order_issue WHERE id = $1', [c]);
    }
  });

  it('the fake channel acknowledges in development and test only', async () => {
    expect(() => new FakeOrderChannel('production')).toThrow();
    const fake = new FakeOrderChannel('test');
    const id = await issue(await order());
    await pushJob(fake).runOnce();
    expect((await row(id)).push_state).toBe('sent');
    expect(fake.gotIssues.map((g) => [g.id, g.photos])).toEqual([[id, 1]]);
  });
});

describe('purgeRefusedOrderIssuePhotos (privacy: 30 days)', () => {
  const DAY = 86_400_000;
  const later = (days: number) => new Date(NOW.getTime() + days * DAY);

  it('deletes the photos of refused issues after 30 days, never those of sent or pending ones', async () => {
    const o = await order('sent');
    const refused = await issue(o);
    const pending = await issue(o);
    const acked = await issue(o);
    await admin.query(`UPDATE dealer.order_issue SET push_state = 'refused' WHERE id = $1`, [
      refused,
    ]);
    await sent(acked);
    // Day 29: nothing yet.
    expect(await purgeRefusedOrderIssuePhotos(sync, later(29))).toBe(0);
    // Day 31: only the refused one's photo goes; the issue itself stays.
    expect(await purgeRefusedOrderIssuePhotos(sync, later(31))).toBe(1);
    expect((await row(refused)).photos).toBe(0);
    expect(await row(refused)).toMatchObject({ push_state: 'refused' });
    expect((await row(pending)).photos).toBe(1);
    expect((await row(acked)).photos).toBe(1);
    // Idempotent.
    expect(await purgeRefusedOrderIssuePhotos(sync, later(40))).toBe(0);
  });
});

describe('OrderIssueStatusJob', () => {
  const entry = (id: string, over: Partial<OrderIssueStatusEntry> = {}): OrderIssueStatusEntry => ({
    id,
    firm: `IA-${tag}`,
    status: 'open',
    statusAt: NOW.toISOString(),
    replies: [],
    ...over,
  });

  it('asks signed about sent issues only; stores status and partner replies; one notice each', async () => {
    const o = await order();
    const id = await issue(o);
    const waiting = await issue(o);
    await sent(id);
    statusDoc = (ids) => ({
      v: 1,
      kind: 'order_issue_status',
      generatedAt: NOW.toISOString(),
      issues: ids.map((x) =>
        entry(x, {
          status: 'closed',
          statusAt: '2026-11-23T05:30:00.000Z',
          replies: [
            {
              id: 'c-1',
              text: 'We are sending a\u0000 replacement',
              at: '2026-11-23T05:00:00.000Z',
            },
            { id: 'c-2', text: 'Done', at: '2026-11-23T05:20:00.000Z' },
          ],
        }),
      ),
      unknown: [],
    });
    const run = await statusJob().runOnce();
    expect(run).toEqual({ outcome: 'ok', asked: 1, changed: 1, replies: 2, unknown: 0 });
    const asked = JSON.parse(received[0]!.body.toString()) as { kind: string; ids: string[] };
    expect([received[0]!.path, received[0]!.verified, asked.kind, asked.ids]).toEqual([
      '/issue-status',
      true,
      'order_issue_status_request',
      [id],
    ]);
    expect(asked.ids).not.toContain(waiting);
    expect((await row(id)).status).toBe('closed');
    const replies = await admin.query<{ body: string }>(
      'SELECT body FROM dealer.order_issue_reply WHERE issue_id = $1 ORDER BY at',
      [id],
    );
    expect(replies.rows.map((r) => r.body)).toEqual(['We are sending a replacement', 'Done']);
    const n = await admin.query<{ issue_event: string; order_id: string }>(
      `SELECT issue_event, order_id FROM dealer.notification WHERE issue_id = $1 ORDER BY issue_event`,
      [id],
    );
    expect(n.rows).toEqual([
      { issue_event: 'closed', order_id: o },
      { issue_event: 'reply', order_id: o },
      { issue_event: 'reply', order_id: o },
    ]);
    // the same answer again adds nothing
    await statusJob(new Date(NOW.getTime() + 300_000)).runOnce();
    expect(
      (await admin.query('SELECT 1 FROM dealer.notification WHERE issue_id = $1', [id])).rowCount,
    ).toBe(3);
  });

  it('a closed issue is followed 7 days more, then never asked again', async () => {
    const id = await issue(await order());
    await sent(id);
    await admin.query(
      `UPDATE dealer.order_issue SET status = 'closed', status_at = $2 WHERE id = $1`,
      [id, new Date(NOW.getTime() - 8 * 86_400_000)],
    );
    expect(await statusJob().runOnce()).toEqual({ outcome: 'idle' });
  });

  it("an entry for another firm's card is ignored and alerted; unknown ids are alerted", async () => {
    const a = await issue(await order());
    const b = await issue(await order());
    await sent(a);
    await sent(b);
    statusDoc = () => ({
      v: 1,
      kind: 'order_issue_status',
      generatedAt: NOW.toISOString(),
      issues: [entry(a, { firm: `IB-${tag}`, status: 'closed' })],
      unknown: [b],
    });
    await statusJob().runOnce();
    expect((await row(a)).status).toBe('open');
    expect((await alerts()).sort()).toEqual([
      'order_issue_status_unknown',
      'order_issue_status_wrong_firm',
    ]);
  });

  it('an entry with an author, an internal note or a stock key is left out, never applied (Ruling 549)', async () => {
    const id = await issue(await order());
    await sent(id);
    for (const extra of [
      { replies: [{ id: 'c', text: 'x', at: NOW.toISOString(), by: 'Back office' }] },
      { closingNote: 'internal' },
      { stock: 4 },
    ]) {
      statusDoc = () => ({
        v: 1,
        kind: 'order_issue_status',
        generatedAt: NOW.toISOString(),
        issues: [{ ...entry(id, { status: 'closed' }), ...extra }],
        unknown: [],
      });
      const r = await statusJob().runOnce();
      expect(r.outcome, JSON.stringify(extra)).toBe('ok');
      expect((await row(id)).status).toBe('open');
    }
    expect(await alerts()).toContain('order_issue_status_refused');
    expect(
      (await admin.query('SELECT 1 FROM dealer.order_issue_reply WHERE issue_id = $1', [id]))
        .rowCount,
    ).toBe(0);
  });

  it('the fake channel answers from what is set on it', async () => {
    const fake = new FakeOrderChannel('test');
    const id = await issue(await order());
    await pushJob(fake).runOnce();
    expect(fake.setIssue(id, 'closed', [{ id: 'r1', text: 'Sorted' }])).toBe(true);
    await statusJob(NOW, fake).runOnce();
    expect((await row(id)).status).toBe('closed');
  });
});

describe('order help contract (docs/order-request-contract.md section 9)', () => {
  const doc = readFileSync(
    new URL('../../../docs/order-request-contract.md', import.meta.url),
    'utf8',
  );
  it('every field of the wire shapes is documented', () => {
    const section = doc.slice(doc.indexOf('## 9.'));
    expect(section.length).toBeGreaterThan(100);
    const keys = (s: Record<string, unknown>) => Object.keys(s);
    for (const f of new Set([
      ...keys(OrderIssuePush.shape),
      ...keys(OrderIssueStatusAnswer.shape),
      ...keys(OrderIssueStatusEntry.shape),
      ...keys(OrderIssueStatusEntry.shape.replies.element.shape),
      'contentType',
      'data',
    ]))
      expect(section, f).toContain(`\`${f}\``);
  });
});

describe('dev order-issues routes', () => {
  it('list what the fake got and set a status with replies', async () => {
    const { buildHealthServer } = await import('../src/health.js');
    const checks = { checkRedis: async () => true, checkDb: async () => true };
    const fake = new FakeOrderChannel('test');
    const id = randomUUID();
    await fake.pushIssue(
      id,
      Buffer.from(JSON.stringify({ orderId: randomUUID(), firm: 'C1', type: 'other', photos: [] })),
    );
    const app = buildHealthServer(checks, undefined, undefined, undefined, fake);
    const r = await app.inject({ method: 'GET', url: '/dev/order-issues' });
    expect((r.json() as { issues: unknown[] }).issues).toHaveLength(1);
    const bad = await app.inject({
      method: 'POST',
      url: `/dev/order-issues/${id}/status`,
      payload: { status: 'done' },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST',
      url: `/dev/order-issues/${id}/status`,
      payload: { status: 'closed', replies: [{ id: 'c1', text: 'Replacement sent' }] },
    });
    expect(ok.statusCode).toBe(200);
    const none = await app.inject({
      method: 'POST',
      url: `/dev/order-issues/${randomUUID()}/status`,
      payload: { status: 'closed' },
    });
    expect(none.statusCode).toBe(404);
    await app.close();
  });
});
