import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  BANNED_ORDER_WORDS,
  ORDER_STATE_LABELS,
  ORDER_STATE_NOTES,
  OrderChangePush,
  OrderRequestPush,
  OrderRequestPushV1,
  OrderRequestPushV2,
  WirePickup,
  WirePickupStatus,
  OrderStatusAnswer,
  OrderStatusEntry,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeOrderChannel, HttpOrderChannel } from '../src/orders/channel.js';
import { FAILING_AFTER_TRIES, GIVE_UP_AFTER_TRIES } from '../src/issues/push.js';
import { OrderPushJob } from '../src/orders/push.js';
import { purgeOldOrders } from '../src/orders/retention.js';
import { OrderStatusJob } from '../src/orders/status.js';
import { createLogger } from '../src/logger.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Plan 13: SC-7 order intake (docs/order-request-contract.md), against a local Sales Connect.
const KEY = Buffer.alloc(32, 7);
const KEYS = new Map([['o1', KEY]]);
const NOW = new Date('2026-11-22T06:00:00.000Z');
const REMARKS = 'Deliver after 4 pm please';

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;

// ---------------------------------------------------------------- a local Sales Connect
type Mode =
  | 'ack'
  | 'dup'
  | 'bad_request'
  | 'bad_request_unsigned'
  | 'item_no_category'
  | 'bad_request_other_event'
  | 'down'
  | 'unsigned'
  | 'other_event'
  | 'wrong_id'
  | 'wrong_kind'
  | 'not_found';
let mode: Mode = 'ack';
/** What the status endpoint answers (the server signs it for the request's event). */
let statusDoc: (ids: string[]) => unknown = (ids) => ({
  v: 1,
  kind: 'order_status',
  generatedAt: NOW.toISOString(),
  orders: [],
  unknown: ids,
});
let statusEvent: 'same' | 'other' = 'same';
/** The highest status version the stub Sales Connect reads (an older one refuses v3). */
let statusMaxV = 3;
const received: { path: string; body: Buffer; verified: boolean }[] = [];
let server: Server;
let base: string;

function answer(
  res: ServerResponse,
  status: number,
  doc: unknown,
  eventId: string,
  signed = true,
): void {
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
  const db = await useIsolatedDatabase('worker_orders');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  [firmA, firmB, personA, personB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [f, card] of [
    [firmA, `OA-${tag}`],
    [firmB, `OB-${tag}`],
  ] as const)
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', true)`,
      [f, card],
    );
  for (const [p, name, n] of [
    [personA, 'Partner One', 1],
    [personB, 'Partner Two', 2],
  ] as const)
    await sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status, ext_ref)
       VALUES ($1, $2, $3, 'active', $4)`,
      [p, `+9100${(Date.now() % 1e7) * 10 + n}`, name, `PU-${tag}-${n}`],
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
      if (!v.ok) return answer(res, 401, { error: 'unsigned' }, ev);
      const doc = JSON.parse(body.toString()) as {
        id?: string;
        kind: string;
        ids?: string[];
        v?: number;
      };
      if (req.url === '/status' && (doc.v ?? 1) > statusMaxV)
        return answer(res, 422, { error: 'version' }, ev);
      if (req.url === '/status')
        return answer(
          res,
          200,
          statusDoc(doc.ids ?? []),
          statusEvent === 'same' ? ev : randomUUID(),
        );
      const ack = {
        v: 1,
        kind: doc.kind === 'order_change' ? 'order_change_ack' : 'order_ack',
        id: doc.id,
        name: doc.kind === 'order_change' ? 'SOA-CR-0001' : 'SOA-2026-00001',
      };
      if (mode === 'ack') return answer(res, 200, ack, ev);
      if (mode === 'dup') return answer(res, 409, ack, ev);
      if (mode === 'bad_request') return answer(res, 422, { error: 'bad' }, ev);
      if (mode === 'item_no_category') return answer(res, 422, { error: 'item_no_category' }, ev);
      if (mode === 'bad_request_unsigned') return answer(res, 422, { error: 'bad' }, ev, false);
      if (mode === 'bad_request_other_event')
        return answer(res, 400, { error: 'bad' }, randomUUID());
      if (mode === 'down') return answer(res, 503, { error: 'down' }, ev);
      if (mode === 'not_found') return answer(res, 404, { error: 'none' }, ev, false);
      if (mode === 'unsigned') return answer(res, 200, ack, ev, false);
      if (mode === 'other_event') return answer(res, 200, ack, randomUUID());
      if (mode === 'wrong_kind') return answer(res, 200, { ...ack, kind: 'order_change_ack' }, ev);
      return answer(res, 200, { ...ack, id: randomUUID() }, ev);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await admin.query('DELETE FROM dealer.order_request WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await sync.query('DELETE FROM auth.person WHERE id = ANY($1)', [[personA, personB]]);
  await sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [[firmA, firmB]]);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  mode = 'ack';
  statusEvent = 'same';
  received.length = 0;
  lines.length = 0;
  await admin.query('DELETE FROM dealer.notification WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await admin.query('DELETE FROM dealer.order_request');
  await admin.query('TRUNCATE audit.alert');
});

const channel = () =>
  new HttpOrderChannel({ pushUrl: `${base}/push`, statusUrl: `${base}/status`, keys: KEYS });
const pushJob = (now = NOW, ch: FakeOrderChannel | HttpOrderChannel = channel()) =>
  new OrderPushJob({ pool: sync, channel: ch, log, now: () => now });
const statusJob = (now = NOW, ch: FakeOrderChannel | HttpOrderChannel = channel()) =>
  new OrderStatusJob({ pool: sync, channel: ch, log, now: () => now });

/** An order as the API writes it: two lines, the second a bundle. */
async function order(
  firm = firmA,
  person = personA,
  opts: { created?: Date; remarks?: string | null } = {},
): Promise<string> {
  const created = opts.created ?? NOW;
  const id = (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
         total_incl_gst, ship_to_address, ship_to_lines, remarks, partner_ref, confirmed_by_code,
         created_at, state_at, next_push_at)
       VALUES ($1, $2, 'purchaser', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 3, 2,
               '91500.00', 'Shop', ARRAY['12 Market Lane', 'Ahmedabad 380009'], $3, 'PO-77', true,
               $4, $4, $4)
       RETURNING id`,
      [firm, person, opts.remarks === undefined ? REMARKS : opts.remarks, created],
    )
  ).rows[0]!.id;
  await admin.query(
    `INSERT INTO dealer.order_line (order_id, firm_id, line_no, item_code, item_name, brand,
       category, units, unit_price_incl_gst, bundle_code, add_ons)
     VALUES ($1, $2, 1, 'LP-1', 'Laptop 14', 'Brand A', 'IT', 2, '30500.00', NULL, NULL),
            ($1, $2, 2, 'TV-55', 'TV 55', 'Brand B', 'CE', 1, '30500.00', 'BND-9',
             '[{"itemCode":"WB-1","name":"Wall bracket","units":1}]'::jsonb)`,
    [id, firm],
  );
  return id;
}

async function change(orderId: string, firm = firmA, person = personA): Promise<string> {
  return (
    await admin.query<{ id: string }>(
      `INSERT INTO dealer.order_change (order_id, firm_id, person_id, role, type, body, created_at,
         next_push_at)
       VALUES ($1, $2, $3, 'purchaser', 'change', 'Make the TV two units', $4, $4) RETURNING id`,
      [orderId, firm, person, NOW],
    )
  ).rows[0]!.id;
}

const row = async (id: string) =>
  (
    await admin.query<{
      push_state: string;
      push_tries: number;
      sc_name: string | null;
      next_push_at: Date;
      state: string;
    }>(
      `SELECT push_state, push_tries, sc_name, next_push_at, state FROM dealer.order_request
        WHERE id = $1`,
      [id],
    )
  ).rows[0]!;
const notices = async (id: string) =>
  (
    await admin.query<{ event_key: string; order_state: string; kind: string }>(
      `SELECT event_key, order_state, kind FROM dealer.notification WHERE order_id = $1
        ORDER BY created_at, event_key`,
      [id],
    )
  ).rows;
const alerts = async () =>
  (await admin.query<{ code: string; detail: unknown }>('SELECT code, detail FROM audit.alert'))
    .rows;

describe('OrderPushJob', () => {
  it('sends one signed order_request with the contract fields; an ack marks it sent once', async () => {
    const id = await order();
    expect(await pushJob().runOnce()).toMatchObject({ outcome: 'ok', sent: 1 });
    expect(received).toHaveLength(1);
    expect(received[0]!.path).toBe('/push');
    expect(received[0]!.verified).toBe(true);
    const body = OrderRequestPush.parse(JSON.parse(received[0]!.body.toString()));
    expect(body).toMatchObject({
      id,
      ref: `MG-${id.slice(0, 8).toUpperCase()}`,
      channel: 'myGroNext',
      firm: `OA-${tag}`,
      placedBy: { ref: `PU-${tag}-1`, name: 'Partner One', role: 'purchaser' },
      createdAt: NOW.toISOString(),
      confirmedByCode: true,
      fulfilment: 'delivery',
      shipTo: { sapAddress: 'Shop' },
      partnerRef: 'PO-77',
      remarks: REMARKS,
      totalInclGst: '91500.00',
    });
    expect(body.lines).toEqual([
      {
        lineNo: 1,
        kind: 'item',
        itemCode: 'LP-1',
        itemName: 'Laptop 14',
        category: 'IT',
        units: 2,
        unitPriceInclGst: '30500.00',
        bundle: null,
      },
      {
        lineNo: 2,
        kind: 'bundle',
        itemCode: 'TV-55',
        itemName: 'TV 55',
        category: 'CE',
        units: 1,
        unitPriceInclGst: '30500.00',
        bundle: { code: 'BND-9', addOns: [{ itemCode: 'WB-1', name: 'Wall bracket', units: 1 }] },
      },
    ]);
    expect(await row(id)).toMatchObject({ push_state: 'sent', sc_name: 'SOA-2026-00001' });
    const ev = await admin.query<{ state: string; at: Date }>(
      'SELECT state, at FROM dealer.order_event WHERE order_id = $1',
      [id],
    );
    expect(ev.rows).toEqual([{ state: 'received', at: NOW }]);
    expect(await notices(id)).toEqual([
      { event_key: `order:${id}:received`, order_state: 'received', kind: 'order' },
    ]);
    // Nothing more to send; no second notice.
    expect(await pushJob().runOnce()).toMatchObject({ sent: 0 });
    expect(received).toHaveLength(1);
    expect(await notices(id)).toHaveLength(1);
    // The log names ids and counts only.
    const text = lines.join('\n');
    expect(text).not.toContain('Partner One');
    expect(text).not.toContain(REMARKS);
    expect(text).not.toContain('91500');
  });

  it('Ruling 525: a demo firm order is never pushed: held for good, the rest go as usual', async () => {
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [firmB]);
    try {
      const demo = await order(firmB, personB);
      const real = await order();
      expect(await pushJob().runOnce()).toMatchObject({ outcome: 'ok', sent: 1 });
      expect(received).toHaveLength(1);
      expect(JSON.parse(received[0]!.body.toString())).toMatchObject({ id: real });
      expect(await row(demo)).toMatchObject({ push_state: 'pending', push_tries: 0 });
      const heldForGood = await admin.query(
        `SELECT 1 FROM dealer.order_request WHERE id = $1 AND next_push_at = 'infinity'`,
        [demo],
      );
      expect(heldForGood.rowCount).toBe(1);
      // Days later, still never sent.
      await pushJob(new Date(NOW.getTime() + 30 * 86_400_000)).runOnce();
      expect(received).toHaveLength(1);
      expect(await notices(demo)).toEqual([]);
    } finally {
      await admin.query('UPDATE core.firm SET demo = false WHERE id = $1', [firmB]);
    }
  });

  it('Ruling 527: a demo firm never reaches Sales Connect by any job; a real firm still does', async () => {
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [firmB]);
    try {
      const demo = await order(firmB, personB);
      const real = await order();
      const realChange = await change(real);
      // The real order and its change go; nothing of the demo firm does.
      expect(await pushJob().runOnce()).toMatchObject({ outcome: 'ok', sent: 1, changesSent: 1 });
      expect(received).toHaveLength(2);
      expect(received.map((r) => JSON.parse(r.body.toString()).id)).toEqual([real, realChange]);
      // Force the demo order into "sent" (as if the firm turned demo later): its change and its
      // status are still never sent or asked.
      await admin.query(
        `UPDATE dealer.order_request SET push_state = 'sent', sc_name = 'X', pushed_at = now() WHERE id = $1`,
        [demo],
      );
      const demoChange = await change(demo, firmB, personB);
      expect(await pushJob().runOnce()).toMatchObject({ sent: 0, changesSent: 0 });
      expect(received).toHaveLength(2);
      const ch = await admin.query(`SELECT push_state FROM dealer.order_change WHERE id = $1`, [
        demoChange,
      ]);
      expect(ch.rows[0]!.push_state).toBe('pending');
      // The status pull asks about the real order only.
      const asked: string[] = [];
      statusDoc = (ids) => {
        asked.push(...ids);
        return {
          v: 1,
          kind: 'order_status',
          generatedAt: NOW.toISOString(),
          orders: [],
          unknown: ids,
        };
      };
      await statusJob().runOnce();
      expect(asked).toContain(real);
      expect(asked).not.toContain(demo);
    } finally {
      await admin.query('UPDATE core.firm SET demo = false WHERE id = $1', [firmB]);
    }
  });

  it('409 (Sales Connect already has it) also counts as received', async () => {
    const id = await order();
    mode = 'dup';
    await pushJob().runOnce();
    expect((await row(id)).push_state).toBe('sent');
  });

  it('a 422 is final: refused, alerted by id, and a change on it is refused too', async () => {
    const id = await order();
    await change(id);
    mode = 'bad_request';
    expect(await pushJob().runOnce()).toMatchObject({ refused: 1 });
    expect((await row(id)).push_state).toBe('refused');
    expect(await notices(id)).toEqual([]);
    mode = 'ack';
    expect(await pushJob().runOnce()).toMatchObject({ changesSent: 0 });
    const ch = await admin.query<{ push_state: string }>(
      'SELECT push_state FROM dealer.order_change WHERE order_id = $1',
      [id],
    );
    expect(ch.rows).toEqual([{ push_state: 'refused' }]);
    const a = await alerts();
    expect(a).toEqual([{ code: 'order_push_refused', detail: { count: 1, orders: [id] } }]);
  });

  it('a signed 422 item_no_category is final and reads "Not received by GroNext", never stock (Ruling 278)', async () => {
    const id = await order();
    mode = 'item_no_category';
    expect(await pushJob().runOnce()).toMatchObject({ refused: 1 });
    expect((await row(id)).push_state).toBe('refused');
    expect(await notices(id)).toEqual([]);
    // the partner-facing state of a refused push is not_sent (apps/api orders.repo)
    expect(ORDER_STATE_LABELS.not_sent).toBe('Not received by GroNext');
    expect(ORDER_STATE_NOTES.not_sent).not.toMatch(BANNED_ORDER_WORDS);
    const a = await alerts();
    expect(JSON.stringify(a)).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('a refusal counts only when Sales Connect signed it for this request (Ruling 274)', async () => {
    // A 400 or 422 from a proxy, a framework error page or a replayed refusal loses no order.
    const id = await order();
    let tries = 0;
    for (const m of ['bad_request_unsigned', 'bad_request_other_event'] as const) {
      mode = m;
      await admin.query('UPDATE dealer.order_request SET next_push_at = $2 WHERE id = $1', [
        id,
        NOW,
      ]);
      expect(await pushJob().runOnce(), m).toMatchObject({ refused: 0, retry: 1 });
      tries += 1;
      const r = await row(id);
      expect([r.push_state, r.push_tries], m).toEqual(['pending', tries]);
    }
    expect(await alerts()).toEqual([]);
    mode = 'ack';
    await admin.query('UPDATE dealer.order_request SET next_push_at = $2 WHERE id = $1', [id, NOW]);
    expect(await pushJob().runOnce()).toMatchObject({ sent: 1 });
  });

  it('a 404, 503, unsigned answer, an answer for another event, id or kind is tried again', async () => {
    const id = await order();
    let tries = 0;
    for (const m of [
      'not_found',
      'down',
      'unsigned',
      'other_event',
      'wrong_id',
      'wrong_kind',
    ] as const) {
      mode = m;
      await admin.query('UPDATE dealer.order_request SET next_push_at = $2 WHERE id = $1', [
        id,
        NOW,
      ]);
      await pushJob().runOnce();
      tries += 1;
      const r = await row(id);
      expect(r.push_state, m).toBe('pending');
      expect(r.push_tries, m).toBe(tries);
      expect(r.next_push_at.getTime(), m).toBeGreaterThan(NOW.getTime());
    }
    // From the 6th failed try: order_push_failing.
    expect(tries).toBe(FAILING_AFTER_TRIES);
    expect((await alerts()).map((a) => a.code)).toEqual(['order_push_failing']);
  });

  it('no order is retried for ever: after about a week it is refused', async () => {
    const id = await order();
    await admin.query('UPDATE dealer.order_request SET push_tries = $2 WHERE id = $1', [
      id,
      GIVE_UP_AFTER_TRIES - 1,
    ]);
    mode = 'down';
    await pushJob().runOnce();
    expect((await row(id)).push_state).toBe('refused');
  });

  it('a change request goes only after its order is received, signed, as order_change', async () => {
    const id = await order();
    const ch = await change(id);
    mode = 'down';
    await pushJob().runOnce();
    expect(received.map((r) => JSON.parse(r.body.toString()).kind)).toEqual(['order_request']);
    mode = 'ack';
    await admin.query('UPDATE dealer.order_request SET next_push_at = $1', [NOW]);
    expect(await pushJob().runOnce()).toMatchObject({ sent: 1, changesSent: 1 });
    const body = OrderChangePush.parse(JSON.parse(received.at(-1)!.body.toString()));
    expect(body).toMatchObject({
      id: ch,
      orderId: id,
      firm: `OA-${tag}`,
      type: 'change',
      text: 'Make the TV two units',
    });
    const r = await admin.query<{ push_state: string; sc_name: string }>(
      'SELECT push_state, sc_name FROM dealer.order_change WHERE id = $1',
      [ch],
    );
    expect(r.rows).toEqual([{ push_state: 'sent', sc_name: 'SOA-CR-0001' }]);
  });

  it('oldest first, at most 20 a run; a second run under the lock is busy', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 21; i++)
      ids.push(await order(firmA, personA, { created: new Date(NOW.getTime() - (21 - i) * 1000) }));
    const held = await sync.connect();
    await held.query(`SELECT pg_advisory_lock(hashtext('order_push'))`);
    expect(await pushJob().runOnce()).toEqual({ outcome: 'busy' });
    await held.query(`SELECT pg_advisory_unlock(hashtext('order_push'))`);
    held.release();
    expect(await pushJob().runOnce()).toMatchObject({ sent: 20 });
    expect((await row(ids[20]!)).push_state).toBe('pending');
    expect((await row(ids[0]!)).push_state).toBe('sent');
  });

  it('the fake channel acknowledges in development and test only', async () => {
    expect(() => new FakeOrderChannel('production')).toThrow(/development or test/);
    const fake = new FakeOrderChannel('test');
    const id = await order();
    await pushJob(NOW, fake).runOnce();
    expect((await row(id)).sc_name).toBe('SOA-DEV-00001');
    expect(fake.recent(5).map((r) => r.id)).toEqual([id]);
  });
});

describe('OrderStatusJob', () => {
  async function sent(firm = firmA, person = personA): Promise<string> {
    const id = await order(firm, person);
    await pushJob().runOnce();
    return id;
  }
  const entry = (id: string, firm: string, extra: Partial<OrderStatusEntry> = {}) => ({
    id,
    firm,
    state: 'approved',
    stateAt: '2026-11-22T07:00:00.000Z',
    lines: [],
    invoices: [],
    changes: [],
    ...extra,
  });

  it('asks only for received, open orders, signed; applies state, steps, lines, invoices, changes', async () => {
    const id = await sent();
    const ch = await change(id);
    await pushJob().runOnce();
    const pending = await order(); // not yet received by Sales Connect: never asked about
    statusDoc = (ids) => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [
        entry(id, `OA-${tag}`, {
          state: 'part_billed',
          lines: [
            {
              lineNo: 1,
              outcome: 'accepted',
              approvedUnits: 2,
              approvedUnitPriceInclGst: '30500.00',
            },
            { lineNo: 2, outcome: 'declined', approvedUnits: 0, approvedUnitPriceInclGst: null },
          ],
          invoices: [{ docNum: '26110042', docDate: '2026-11-22' }],
          changes: [{ id: ch, state: 'declined' }],
        }),
      ],
      unknown: ids.filter((x) => x !== id),
    });
    received.length = 0;
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', asked: 1, changed: 1 });
    expect(received).toHaveLength(1);
    expect(received[0]!.verified).toBe(true);
    expect(JSON.parse(received[0]!.body.toString())).toEqual({
      v: 3,
      kind: 'order_status_request',
      ids: [id],
    });
    expect(JSON.stringify(received[0]!.body.toString())).not.toContain(pending);
    expect((await row(id)).state).toBe('part_billed');
    const l = await admin.query(
      `SELECT line_no, outcome, approved_units, approved_unit_price::text AS p
         FROM dealer.order_line WHERE order_id = $1 ORDER BY line_no`,
      [id],
    );
    expect(l.rows).toEqual([
      { line_no: 1, outcome: 'accepted', approved_units: 2, p: '30500.00' },
      { line_no: 2, outcome: 'declined', approved_units: 0, p: null },
    ]);
    const inv = await admin.query(
      `SELECT doc_num, to_char(doc_date, 'YYYY-MM-DD') AS d FROM dealer.order_invoice
        WHERE order_id = $1`,
      [id],
    );
    expect(inv.rows).toEqual([{ doc_num: '26110042', d: '2026-11-22' }]);
    const c = await admin.query('SELECT state FROM dealer.order_change WHERE id = $1', [ch]);
    expect(c.rows).toEqual([{ state: 'declined' }]);
    expect((await notices(id)).map((n) => n.order_state).sort()).toEqual([
      'part_billed',
      'received',
    ]);
    // The same answer again: no new step, no new notice.
    expect(await statusJob().runOnce()).toMatchObject({ changed: 0 });
    expect(await notices(id)).toHaveLength(2);
    const ev = await admin.query('SELECT state FROM dealer.order_event WHERE order_id = $1', [id]);
    expect(ev.rows.map((r: { state: string }) => r.state).sort()).toEqual([
      'part_billed',
      'received',
    ]);
  });

  it('a declined line with a 0.00 price is read as no price; the order is still applied (Ruling 273)', async () => {
    const id = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [
        entry(id, `OA-${tag}`, {
          state: 'approved',
          lines: [
            {
              lineNo: 1,
              outcome: 'accepted',
              approvedUnits: 2,
              approvedUnitPriceInclGst: '30500.00',
            },
            { lineNo: 2, outcome: 'declined', approvedUnits: 0, approvedUnitPriceInclGst: '0.00' },
          ],
        }),
      ],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
    expect((await row(id)).state).toBe('approved');
    const l = await admin.query(
      `SELECT outcome, approved_unit_price::text AS p FROM dealer.order_line
        WHERE order_id = $1 ORDER BY line_no`,
      [id],
    );
    expect(l.rows).toEqual([
      { outcome: 'accepted', p: '30500.00' },
      { outcome: 'declined', p: null },
    ]);
    expect(await alerts()).toEqual([]);
  });

  it('a status that cannot be stored is alerted by id, and the other orders are applied (Ruling 273)', async () => {
    const bad = await sent();
    const good = await sent(firmB, personB);
    await admin.query(
      `CREATE FUNCTION dealer.test_refuse_invoice() RETURNS trigger LANGUAGE plpgsql AS
       $f$ BEGIN RAISE EXCEPTION 'refused in a test'; END $f$`,
    );
    await admin.query(
      `CREATE TRIGGER test_refuse_invoice BEFORE INSERT ON dealer.order_invoice
         FOR EACH ROW EXECUTE FUNCTION dealer.test_refuse_invoice()`,
    );
    try {
      statusDoc = () => ({
        v: 1,
        kind: 'order_status',
        generatedAt: NOW.toISOString(),
        orders: [
          entry(bad, `OA-${tag}`, {
            state: 'billed',
            invoices: [{ docNum: '26110099', docDate: '2026-11-22' }],
          }),
          entry(good, `OB-${tag}`),
        ],
        unknown: [],
      });
      expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
    } finally {
      await admin.query('DROP TRIGGER test_refuse_invoice ON dealer.order_invoice');
      await admin.query('DROP FUNCTION dealer.test_refuse_invoice()');
    }
    expect((await row(bad)).state).toBe('received');
    expect((await row(good)).state).toBe('approved');
    expect(await alerts()).toEqual([
      { code: 'order_status_not_applied', detail: { count: 1, orders: [bad] } },
    ]);
  });

  it('a billed order is final: never asked again', async () => {
    const id = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [entry(id, `OA-${tag}`, { state: 'billed' })],
      unknown: [],
    });
    await statusJob().runOnce();
    expect((await row(id)).state).toBe('billed');
    expect(await statusJob().runOnce()).toEqual({ outcome: 'idle' });
  });

  it("an entry naming another firm's card is ignored and alerted (two firms)", async () => {
    const a = await sent(firmA, personA);
    const b = await sent(firmB, personB);
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [entry(a, `OB-${tag}`), entry(b, `OB-${tag}`, { state: 'on_hold' })],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ changed: 1, ignored: 1 });
    expect((await row(a)).state).toBe('received');
    expect((await row(b)).state).toBe('on_hold');
    expect(await alerts()).toEqual([{ code: 'order_status_wrong_firm', detail: { orders: [a] } }]);
  });

  it('Ruling 549: an entry with a stock-like key is left out (and alerted), never applied', async () => {
    const id = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [
        { ...entry(id, `OA-${tag}`), lines: [{ lineNo: 1, outcome: 'declined', stockQty: 0 }] },
      ],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    expect((await row(id)).state).toBe('received');
    expect((await alerts()).map((a) => a.code)).toEqual(['order_status_stock_refused']);
  });

  it('Ruling 549: one bad entry no longer stops the rest of the answer', async () => {
    const bad = await sent();
    const good = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [
        { ...entry(bad, `OA-${tag}`, { state: 'declined' }), reason: 'Credit hold' },
        entry(good, `OA-${tag}`, { state: 'on_hold' }),
      ],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
    expect((await row(bad)).state).toBe('received');
    expect((await row(good)).state).toBe('on_hold');
    const a = await alerts();
    expect(a.map((x) => x.code)).toEqual(['order_status_refused']);
    expect(a[0]?.detail).toMatchObject({ count: 1, orders: [bad] });
  });

  it('Ruling 549: an entry with a reason or any unknown field is left out (strict shape)', async () => {
    const id = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [{ ...entry(id, `OA-${tag}`, { state: 'declined' }), reason: 'Credit hold' }],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    expect((await row(id)).state).toBe('received');
  });

  it('Ruling 397: a v2 answer moves an order through part_approved and confirmed, with steps and notices', async () => {
    const id = await sent();
    for (const state of ['part_approved', 'confirmed'] as const) {
      statusDoc = () => ({
        v: 2,
        kind: 'order_status',
        generatedAt: NOW.toISOString(),
        orders: [entry(id, `OA-${tag}`, { state, stateAt: NOW.toISOString() })],
        unknown: [],
      });
      expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
      expect((await row(id)).state).toBe(state);
    }
    expect((await notices(id)).map((n) => n.order_state).sort()).toEqual([
      'confirmed',
      'part_approved',
      'received',
    ]);
    const ev = await admin.query('SELECT state FROM dealer.order_event WHERE order_id = $1', [id]);
    expect(ev.rows.map((r: { state: string }) => r.state).sort()).toEqual([
      'confirmed',
      'part_approved',
      'received',
    ]);
  });

  it('Ruling 397: a v1 answer is still applied; a v1 entry with a v2 state is left out', async () => {
    const id = await sent();
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [entry(id, `OA-${tag}`, { state: 'confirmed' })],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    expect((await row(id)).state).toBe('received');
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [entry(id, `OA-${tag}`, { state: 'approved' })],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
    expect((await row(id)).state).toBe('approved');
  });

  it('Ruling 397: an entry with approval detail (which check, approver, SAP order) is left out', async () => {
    const id = await sent();
    for (const extra of [
      { approvals: [{ check: 'credit', category: null, state: 'done' }] },
      { approver: 'Credit Head' },
      { sapSalesOrder: '26110001' },
    ]) {
      statusDoc = () => ({
        v: 2,
        kind: 'order_status',
        generatedAt: NOW.toISOString(),
        orders: [{ ...entry(id, `OA-${tag}`, { state: 'part_approved' }), ...extra }],
        unknown: [],
      });
      expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    }
    // and an entry with a stock-like key too
    statusDoc = () => ({
      v: 2,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [{ ...entry(id, `OA-${tag}`, { state: 'confirmed' }), warehouse: 'W1' }],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    expect((await row(id)).state).toBe('received');
  });

  it('a signed answer for another request (other event id) does not count', async () => {
    const id = await sent();
    statusEvent = 'other';
    statusDoc = () => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [entry(id, `OA-${tag}`)],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toEqual({
      outcome: 'failed',
      reason: 'answer_other_event',
    });
    expect((await row(id)).state).toBe('received');
  });

  it('ids Sales Connect does not know are alerted; an order unchecked for 2 hours too', async () => {
    const id = await sent();
    statusDoc = (ids) => ({
      v: 1,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [],
      unknown: ids,
    });
    expect(await statusJob().runOnce()).toMatchObject({ unknown: 1 });
    const later = new Date(NOW.getTime() + 3 * 3600_000);
    mode = 'ack';
    statusEvent = 'other';
    await statusJob(later).runOnce();
    expect((await alerts()).map((a) => a.code).sort()).toEqual([
      'order_status_stale',
      'order_status_unknown',
    ]);
    expect((await alerts()).find((a) => a.code === 'order_status_unknown')?.detail).toEqual({
      count: 1,
      orders: [id],
    });
  });

  it('the fake channel answers from the states set on it', async () => {
    const fake = new FakeOrderChannel('test');
    const id = await order();
    await pushJob(NOW, fake).runOnce();
    expect(fake.setStatus(randomUUID(), 'approved')).toBe(false);
    expect(fake.setStatus(id, 'approved')).toBe(true);
    await statusJob(NOW, fake).runOnce();
    expect((await row(id)).state).toBe('approved');
    const a = await fake.status(Buffer.from(JSON.stringify({ ids: [id, randomUUID()] })));
    expect(a.kind).toBe('ok');
    if (a.kind === 'ok') expect(OrderStatusAnswer.safeParse(a.json).success).toBe(true);
    // Ruling 397: a v2 state is answered to a v2 request, and mapped back for a v1 request
    fake.setStatus(id, 'confirmed');
    const v2 = await fake.status(Buffer.from(JSON.stringify({ v: 2, ids: [id] })));
    const v1 = await fake.status(Buffer.from(JSON.stringify({ v: 1, ids: [id] })));
    if (v2.kind !== 'ok' || v1.kind !== 'ok') throw new Error('fake answered retry');
    expect(v2.json).toMatchObject({ v: 2, orders: [{ state: 'confirmed' }] });
    expect(v1.json).toMatchObject({ v: 1, orders: [{ state: 'approved' }] });
    expect(OrderStatusAnswer.safeParse(v1.json).success).toBe(true);
  });
});

describe('self-pickup (Ruling 402): push v2, status v3', () => {
  /** A pickup order as the API writes it (one line). */
  async function pickupOrder(collector: [string | null, string | null, string | null]) {
    const id = (
      await admin.query<{ id: string }>(
        `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
           total_incl_gst, ship_to_address, ship_to_lines, remarks, partner_ref, confirmed_by_code,
           created_at, state_at, next_push_at, fulfilment, pickup_branch, pickup_branch_name,
           pickup_date, pickup_slot, pickup_slot_label, collector_name, collector_phone,
           collector_vehicle, pickup_state)
         VALUES ($1, $2, 'owner', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 1,
                 '30500.00', NULL, '{}', NULL, NULL, false, $3, $3, $3, 'pickup', 'SRT', 'Surat',
                 '2026-11-25', '12-14', '12–2 PM', $4, $5, $6, 'booked')
         RETURNING id`,
        [firmA, personA, NOW, ...collector],
      )
    ).rows[0]!.id;
    await admin.query(
      `INSERT INTO dealer.order_line (order_id, firm_id, line_no, item_code, item_name, brand,
         category, units, unit_price_incl_gst) VALUES ($1, $2, 1, 'LP-1', 'Laptop 14', 'Brand A', 'IT', 1, '30500.00')`,
      [id, firmA],
    );
    return id;
  }
  const v3 = (id: string, state: string, pickup: unknown) => () => ({
    v: 3,
    kind: 'order_status',
    generatedAt: NOW.toISOString(),
    orders: [
      {
        id,
        firm: `OA-${tag}`,
        state,
        stateAt: '2026-11-22T07:00:00.000Z',
        lines: [],
        invoices: [],
        changes: [],
        pickup,
      },
    ],
    unknown: [],
  });
  const pick = async (id: string) =>
    (
      await admin.query<{
        state: string;
        pickup_state: string;
        pickup_state_at: Date | null;
        d: string;
        pickup_slot: string;
        pickup_slot_label: string;
      }>(
        `SELECT state, pickup_state, pickup_state_at, to_char(pickup_date, 'YYYY-MM-DD') AS d,
                pickup_slot, pickup_slot_label FROM dealer.order_request WHERE id = $1`,
        [id],
      )
    ).rows[0]!;

  it('a pickup order goes as v2: fulfilment pickup, shipTo null, the booking and who collects', async () => {
    const id = await pickupOrder(['Ramesh', '9876543210', null]);
    const del = await order();
    expect(await pushJob().runOnce()).toMatchObject({ outcome: 'ok', sent: 2 });
    const bodies = received.map((r) => JSON.parse(r.body.toString()) as Record<string, unknown>);
    const p = bodies.find((b) => b['id'] === id)!;
    expect(OrderRequestPushV2.safeParse(p).success).toBe(true);
    expect(Object.keys(p)).toEqual([
      'v',
      'kind',
      'id',
      'ref',
      'channel',
      'firm',
      'placedBy',
      'createdAt',
      'confirmedByCode',
      'fulfilment',
      'shipTo',
      'pickup',
      'partnerRef',
      'remarks',
      'lines',
      'totalInclGst',
    ]);
    expect(p).toMatchObject({
      v: 2,
      fulfilment: 'pickup',
      shipTo: null,
      pickup: {
        branch: 'SRT',
        date: '2026-11-25',
        slot: '12-14',
        collector: { name: 'Ramesh', phone: '9876543210', vehicle: null },
      },
    });
    // a delivery order is the v1 body as before: no pickup key at all
    const d = bodies.find((b) => b['id'] === del)!;
    expect([d['v'], 'pickup' in d, d['fulfilment']]).toEqual([1, false, 'delivery']);
    expect(OrderRequestPushV1.safeParse(d).success).toBe(true);
    // nobody collecting named: collector null
    received.length = 0;
    const none = await pickupOrder([null, null, null]);
    await pushJob().runOnce();
    const n = JSON.parse(received[0]!.body.toString()) as {
      id: string;
      pickup: { collector: unknown };
    };
    expect([n.id, n.pickup.collector]).toEqual([none, null]);
  });

  it('status v3: ready makes a step and a notice; a billed pickup is asked until collected', async () => {
    const id = await pickupOrder([null, null, 'GJ05AB1234']);
    await pushJob().runOnce();
    const booking = { branch: 'SRT', date: '2026-11-25', slot: '12-14' };
    statusDoc = v3(id, 'billed', { state: 'ready', at: '2026-11-22T08:00:00.000Z', ...booking });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
    expect(await pick(id)).toMatchObject({ pickup_state: 'ready' });
    expect((await pick(id)).pickup_state_at?.toISOString()).toBe('2026-11-22T08:00:00.000Z');
    expect((await notices(id)).map((x) => x.order_state).sort()).toEqual([
      'billed',
      'ready_for_pickup',
      'received',
    ]);
    // billed but not collected: still asked
    received.length = 0;
    statusDoc = v3(id, 'billed', {
      state: 'collected',
      at: '2026-11-22T09:00:00.000Z',
      ...booking,
    });
    expect(await statusJob().runOnce()).toMatchObject({ asked: 1, changed: 1 });
    const ev = await admin.query('SELECT state FROM dealer.order_event WHERE order_id = $1', [id]);
    expect(ev.rows.map((r: { state: string }) => r.state).sort()).toEqual([
      'billed',
      'collected',
      'ready_for_pickup',
      'received',
    ]);
    // collected: final, never asked again; no notice for collected
    received.length = 0;
    expect(await statusJob().runOnce()).toEqual({ outcome: 'idle' });
    expect(received).toHaveLength(0);
    expect((await notices(id)).map((x) => x.order_state)).not.toContain('collected');
  });

  it('a booking the branch moved is followed, with its words; a delivery order ignores pickup null', async () => {
    const id = await pickupOrder([null, null, null]);
    const del = await order();
    await pushJob().runOnce();
    statusDoc = () => ({
      v: 3,
      kind: 'order_status',
      generatedAt: NOW.toISOString(),
      orders: [
        {
          id,
          firm: `OA-${tag}`,
          state: 'confirmed',
          stateAt: NOW.toISOString(),
          lines: [],
          invoices: [],
          changes: [],
          pickup: { state: 'booked', at: null, branch: 'SRT', date: '2026-11-26', slot: '16-18' },
        },
        {
          id: del,
          firm: `OA-${tag}`,
          state: 'approved',
          stateAt: NOW.toISOString(),
          lines: [],
          invoices: [],
          changes: [],
          pickup: null,
        },
      ],
      unknown: [],
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok' });
    expect(await pick(id)).toMatchObject({
      pickup_state: 'booked',
      d: '2026-11-26',
      pickup_slot: '16-18',
      pickup_slot_label: '4–6 PM',
    });
    expect((await row(del)).state).toBe('approved');
    const d = await admin.query('SELECT pickup_state FROM dealer.order_request WHERE id = $1', [
      del,
    ]);
    expect(d.rows[0]).toEqual({ pickup_state: null });
  });

  it('a Sales Connect without v3 (not yet deployed) is asked v2 again; pickup orders still follow their state', async () => {
    const id = await pickupOrder([null, null, null]);
    await pushJob().runOnce();
    statusMaxV = 2;
    try {
      received.length = 0;
      statusDoc = (ids) => ({
        v: 2,
        kind: 'order_status',
        generatedAt: NOW.toISOString(),
        orders: ids.map((x) => ({
          id: x,
          firm: `OA-${tag}`,
          state: 'approved',
          stateAt: '2026-11-22T07:00:00.000Z',
          lines: [],
          invoices: [],
          changes: [],
        })),
        unknown: [],
      });
      const job = statusJob();
      expect(await job.runOnce()).toMatchObject({ outcome: 'ok', changed: 1 });
      const asked = received
        .filter((r) => r.path === '/status')
        .map((r) => (JSON.parse(r.body.toString()) as { v: number }).v);
      expect(asked).toEqual([3, 2]);
      expect(await pick(id)).toMatchObject({ state: 'approved', pickup_state: 'booked' });
      // the same process asks v2 straight away for a while (no refused v3 each run)
      received.length = 0;
      await job.runOnce();
      expect(received.map((r) => (JSON.parse(r.body.toString()) as { v: number }).v)).toEqual([2]);
    } finally {
      statusMaxV = 3;
    }
  });

  it('a v3 entry without the pickup key, or with an extra pickup field, is left out', async () => {
    const id = await pickupOrder([null, null, null]);
    await pushJob().runOnce();
    statusDoc = () => {
      const doc = v3(id, 'billed', null)() as { orders: Record<string, unknown>[] };
      delete doc.orders[0]!['pickup'];
      return doc;
    };
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    statusDoc = v3(id, 'billed', {
      state: 'ready',
      at: null,
      branch: 'SRT',
      date: '2026-11-25',
      slot: '12-14',
      markedBy: 'someone',
    });
    expect(await statusJob().runOnce()).toMatchObject({ outcome: 'ok', changed: 0 });
    expect((await pick(id)).pickup_state).toBe('booked');
  });

  it('the fake channel answers v3 with the booking, and /dev/orders can mark it ready', async () => {
    const fake = new FakeOrderChannel('test');
    const id = await pickupOrder([null, null, null]);
    await pushJob(NOW, fake).runOnce();
    const { buildHealthServer } = await import('../src/health.js');
    const app = buildHealthServer(
      { checkRedis: async () => true, checkDb: async () => true },
      undefined,
      undefined,
      undefined,
      fake,
    );
    const r = await app.inject({
      method: 'POST',
      url: `/dev/orders/${id}/state`,
      payload: { state: 'billed', pickup: 'ready' },
    });
    expect(r.statusCode, r.body).toBe(200);
    await statusJob(NOW, fake).runOnce();
    expect((await pick(id)).pickup_state).toBe('ready');
    await app.close();
  });
});

describe('order retention (Ruling 267)', () => {
  it('orders older than 3 years go with their rows and notices; newer ones stay', async () => {
    const old = await order(firmA, personA, { created: new Date('2023-11-01T00:00:00Z') });
    const fresh = await order();
    await admin.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
       VALUES ($1, 'order', $2, $3, 'received')`,
      [firmA, `order:${old}:received`, old],
    );
    expect(await purgeOldOrders(sync, NOW)).toBe(1);
    const left = await admin.query<{ id: string }>('SELECT id FROM dealer.order_request');
    expect(left.rows.map((r) => r.id)).toEqual([fresh]);
    expect(await notices(old)).toEqual([]);
    const l = await admin.query('SELECT 1 FROM dealer.order_line WHERE order_id = $1', [old]);
    expect(l.rowCount).toBe(0);
  });
});

describe('SC-7 contract (docs/order-request-contract.md)', () => {
  const doc = readFileSync(
    new URL('../../../docs/order-request-contract.md', import.meta.url),
    'utf8',
  );

  it('the golden vector matches the worker signature', () => {
    const section = doc.slice(doc.indexOf('#### Golden vector'));
    const field = (label: string) => {
      const m = new RegExp(`- ${label}[^:]*: \`([^\`]+)\``).exec(section);
      if (!m?.[1]) throw new Error(`no ${label} in the contract`);
      return m[1];
    };
    const key = Buffer.from(field('Key'), 'base64');
    expect(key).toEqual(Buffer.from([...Array(32).keys()]));
    const body = field('Body');
    expect(OrderRequestPush.safeParse(JSON.parse(body)).success).toBe(true);
    expect(
      sign(key, field('Key id'), field('Timestamp'), field('Event id'), Buffer.from(body)),
    ).toBe(field('Signature'));
  });

  it('every field of the wire shapes is documented', () => {
    const keysOf = (shape: Record<string, unknown>): string[] => Object.keys(shape);
    const fields = new Set([
      ...keysOf(OrderRequestPushV1.shape),
      ...keysOf(OrderRequestPushV2.shape),
      ...keysOf(WirePickup.shape),
      ...keysOf(WirePickupStatus.shape),
      'collector',
      'vehicle',
      ...keysOf(OrderRequestPushV1.shape.lines.element.shape),
      ...keysOf(OrderRequestPushV1.shape.placedBy.shape),
      ...keysOf(OrderChangePush.shape),
      ...keysOf(OrderStatusEntry.shape),
      ...keysOf(OrderStatusEntry.shape.lines.element.shape),
      ...keysOf(OrderStatusAnswer.options[1].shape),
      'addOns',
      'sapAddress',
      'docNum',
      'docDate',
    ]);
    for (const f of fields) expect(doc, f).toContain(`\`${f}\``);
  });
});

describe('dev orders routes', () => {
  it('/dev/orders exists only with a fake channel, and walks an order through its states', async () => {
    const { buildHealthServer } = await import('../src/health.js');
    const checks = { checkRedis: async () => true, checkDb: async () => true };
    const without = buildHealthServer(checks);
    expect((await without.inject({ method: 'GET', url: '/dev/orders' })).statusCode).toBe(404);
    const fake = new FakeOrderChannel('test');
    const id = randomUUID();
    await fake.push(
      'order',
      id,
      Buffer.from(JSON.stringify({ kind: 'order_request', firm: 'C1' })),
    );
    const app = buildHealthServer(checks, undefined, undefined, undefined, fake);
    const r = await app.inject({ method: 'GET', url: '/dev/orders' });
    expect((r.json() as { orders: unknown[] }).orders).toHaveLength(1);
    const bad = await app.inject({
      method: 'POST',
      url: `/dev/orders/${id}/state`,
      payload: { state: 'shipped' },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST',
      url: `/dev/orders/${id}/state`,
      payload: { state: 'approved' },
    });
    expect(ok.statusCode).toBe(200);
    await Promise.all([without.close(), app.close()]);
  });
});
