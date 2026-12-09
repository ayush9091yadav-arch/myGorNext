import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AccountDeletionPush,
  AccountDeletionStatusAnswer,
  MAX_ACCOUNT_DELETION_PUSH_BYTES,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeAccountDeletionChannel,
  HttpAccountDeletionChannel,
} from '../src/account-deletion/channel.js';
import { AccountDeletionPushJob } from '../src/account-deletion/push.js';
import { AccountDeletionStatusJob } from '../src/account-deletion/status.js';
import { createLogger } from '../src/logger.js';
import { applyEvent } from '../src/provisioning/apply.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';
import { testMobile, useIsolatedDatabase } from './helpers/db.js';

// Ruling 502-504: "Delete my account" over its own signed channel, against a local Sales Connect.
const KEY = Buffer.alloc(32, 7);
const KEYS = new Map([['a1', KEY]]);
// After every default the database sets (next_push_at is now() when a row is made).
const NOW = new Date(Date.now() + 3_600_000);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_acct_deletion');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});

afterAll(async () => {
  await clean();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  lines.length = 0;
  await clean();
});

async function clean(): Promise<void> {
  await admin.query(
    `TRUNCATE audit.alert, audit.event, provisioning.event, provisioning.person_seq,
              provisioning.held_change, auth.message_outbox, otp.challenge, otp.request_log,
              otp.fail_log, otp.number_lock, otp.burnt_code, otp.lock_log,
              dealer.order_request, dealer.cart, dealer.wish_item, dealer.recent_view,
              dealer.search_history, dealer.notify_pref, analytics.event,
              auth.deletion_request, auth.push_subscription, auth.trusted_device,
              auth.membership, auth.person, core.firm CASCADE`,
  );
}

interface Seeded {
  personId: string;
  ref: string;
  mobile: string;
  firmA: string;
  firmB: string;
  codeA: string;
  codeB: string;
}

/** A person with two firms, a device, a push token, a cart, a wish and an order placed. */
async function seedPerson(over: { ref?: string; withOrder?: boolean } = {}): Promise<Seeded> {
  const personId = randomUUID();
  const ref = over.ref ?? `PU-${randomUUID().slice(0, 8)}`;
  const mobile = testMobile();
  const [firmA, firmB] = [randomUUID(), randomUUID()];
  const codeA = `A-${randomUUID().slice(0, 6)}`;
  const codeB = `B-${randomUUID().slice(0, 6)}`;
  for (const [f, c] of [
    [firmA, codeA],
    [firmB, codeB],
  ] as const)
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Firm', 'g1', true)`,
      [f, c],
    );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, ext_ref, email, privacy_version)
     VALUES ($1, $2, 'Partner One', 'active', $3, 'p@example.test', 'v1')`,
    [personId, mobile, ref],
  );
  await sync.query(
    `INSERT INTO auth.membership (person_id, firm_id, role, status)
     VALUES ($1, $2, 'owner', 'active'), ($1, $3, 'purchaser', 'active')`,
    [personId, firmA, firmB],
  );
  const dev = await sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
     VALUES ($1, $2, 'Phone', 'app') RETURNING id`,
    [personId, Buffer.from(randomUUID())],
  );
  await admin.query(
    `INSERT INTO auth.push_subscription (person_id, device_id, platform, token_hash, device_token)
     VALUES ($1, $2, 'android', $3, $4)`,
    [personId, dev.rows[0]!.id, randomBytes(32), 'a'.repeat(120)],
  );
  await admin.query(`INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2)`, [
    firmA,
    personId,
  ]);
  await admin.query(
    `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name)
     VALUES ($1, $2, 'LP-1', 'Laptop')`,
    [firmA, personId],
  );
  await admin.query(
    `INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref) VALUES ($1, $2, 'product', 'LP-1')`,
    [firmA, personId],
  );
  await admin.query(
    `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'laptop')`,
    [firmA, personId],
  );
  await admin.query(
    `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
     VALUES ($1, $2, ARRAY['documents'], 60, 120)`,
    [firmA, personId],
  );
  await admin.query(
    `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES ($1, $2, 'app', 'login')`,
    [firmA, personId],
  );
  await admin.query(
    `INSERT INTO otp.request_log (mobile, ip_key, net_key, trusted, real) VALUES ($1, 'ip', 'net', false, true)`,
    [mobile],
  );
  await admin.query(`INSERT INTO otp.fail_log (mobile, trusted) VALUES ($1, false)`, [mobile]);
  await sync.query(`INSERT INTO provisioning.person_seq (person_ref, seq) VALUES ($1, 5)`, [ref]);
  if (over.withOrder !== false)
    await admin.query(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
         total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
       VALUES ($1, $2, 'owner', $3, 1, 1, '100.00', 'Main', ARRAY['Shop'], false)`,
      [firmA, personId, randomUUID().replaceAll('-', '').repeat(2)],
    );
  return { personId, ref, mobile, firmA, firmB, codeA, codeB };
}

async function insertRequest(
  s: Seeded,
  over: { note?: string | null; source?: 'app' | 'web' } = {},
): Promise<string> {
  const r = await admin.query<{ id: string }>(
    `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms,
                                         last_owner_of, source, note)
     VALUES ($1, $2, 'Partner One', $3, $4::jsonb, $5, $6, $7) RETURNING id`,
    [
      s.personId,
      s.ref,
      s.mobile.slice(-4),
      JSON.stringify([
        { cardCode: s.codeA, role: 'owner' },
        { cardCode: s.codeB, role: 'purchaser' },
      ]),
      [s.codeA],
      over.source ?? 'app',
      over.note === undefined ? 'Closing the shop' : over.note,
    ],
  );
  return r.rows[0]!.id;
}

const row = async (id: string) =>
  (await sync.query('SELECT * FROM auth.deletion_request WHERE id = $1', [id])).rows[0] as Record<
    string,
    unknown
  >;

function pushJob(channel: FakeAccountDeletionChannel, now = NOW) {
  return new AccountDeletionPushJob({ pool: sync, channel, log, now: () => now });
}
function statusJob(channel: FakeAccountDeletionChannel, now = NOW) {
  return new AccountDeletionStatusJob({ pool: sync, channel, log, now: () => now });
}
const fake = () => new FakeAccountDeletionChannel('test');
const alerts = async (code: string) =>
  (await admin.query('SELECT detail FROM audit.alert WHERE code = $1', [code])).rows;

describe('demo stores (Ruling 525)', () => {
  it('a request whose firms are all demo is never sent; a mixed one still goes', async () => {
    const demo = await seedPerson({ withOrder: false });
    await admin.query('UPDATE core.firm SET demo = true WHERE id IN ($1, $2)', [
      demo.firmA,
      demo.firmB,
    ]);
    const mixed = await seedPerson({ withOrder: false });
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [mixed.firmA]);
    const demoId = await insertRequest(demo);
    const mixedId = await insertRequest(mixed);
    const ch = fake();
    expect(await pushJob(ch).runOnce()).toMatchObject({ outcome: 'ok', sent: 1 });
    expect(ch.recent(10).map((r) => r.id)).toEqual([mixedId]);
    expect(await row(demoId)).toMatchObject({ push_state: 'pending', push_tries: 0 });
    expect(await row(mixedId)).toMatchObject({ push_state: 'sent' });
  });
});

describe('the contract and its golden vector', () => {
  const doc = readFileSync(
    new URL('../../../docs/account-deletion-contract.md', import.meta.url),
    'utf8',
  );

  it('the golden vector matches the worker signature and the portal shape', () => {
    const section = doc.slice(doc.indexOf('#### Golden vector'));
    const field = (label: string) => {
      const m = new RegExp(`- ${label}[^:]*: \`([^\`]+)\``).exec(section);
      if (!m?.[1]) throw new Error(`no ${label} in the contract`);
      return m[1];
    };
    const key = Buffer.from(field('Key'), 'base64');
    expect(key).toEqual(Buffer.from([...Array(32).keys()]));
    const body = field('Body');
    expect(AccountDeletionPush.safeParse(JSON.parse(body)).success).toBe(true);
    // the body is exactly what the portal's own schema writes (key order and all)
    expect(JSON.stringify(AccountDeletionPush.parse(JSON.parse(body)))).toBe(body);
    expect(
      sign(key, field('Key id'), field('Timestamp'), field('Event id'), Buffer.from(body)),
    ).toBe(field('Signature'));
  });

  it('every field of the push and of the status answer is documented', () => {
    for (const k of [
      ...Object.keys(AccountDeletionPush.shape),
      'cardCode',
      'role',
      'cancelledAt',
      'generatedAt',
      'requests',
      'unknown',
      'personRef',
      'statusAt',
      'reason',
    ])
      expect(doc, k).toContain(k);
  });
});

describe('HttpAccountDeletionChannel against a local Sales Connect', () => {
  type Mode =
    | 'ack'
    | 'dup'
    | 'refuse'
    | 'refuse_unsigned'
    | 'down'
    | 'wrong_kind'
    | 'other_event'
    | 'decided';
  let mode: Mode = 'ack';
  const statusDoc: (ids: string[]) => unknown = (ids) => ({
    v: 1,
    kind: 'account_deletion_status',
    generatedAt: NOW.toISOString(),
    requests: [],
    unknown: ids,
  });
  const received: { path: string; body: Buffer; verified: boolean }[] = [];
  let server: Server;
  let base: string;

  function answer(
    res: ServerResponse,
    status: number,
    doc: unknown,
    eventId: string,
    signed = true,
  ) {
    const body = Buffer.from(JSON.stringify(doc));
    const ts = String(Math.floor(Date.now() / 1000));
    res.writeHead(status, {
      'content-type': 'application/json',
      ...(signed && {
        'x-portal-key-id': 'a1',
        'x-portal-timestamp': ts,
        'x-portal-event-id': eventId,
        'x-portal-signature': sign(KEY, 'a1', ts, eventId, body),
      }),
    });
    res.end(body);
  }

  beforeAll(async () => {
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
        const doc = JSON.parse(body.toString()) as { id?: string; ids?: string[]; kind?: string };
        if (req.url === '/status') return answer(res, 200, statusDoc(doc.ids ?? []), ev);
        const ack = { v: 1, kind: 'account_deletion_ack', id: doc.id, name: 'PADR-2026-00007' };
        if (mode === 'ack') return answer(res, 200, ack, ev);
        if (mode === 'dup') return answer(res, 409, ack, ev);
        if (mode === 'decided')
          return answer(
            res,
            409,
            { v: 1, kind: 'account_deletion_error', id: doc.id, error: 'already_decided' },
            ev,
          );
        if (mode === 'refuse') return answer(res, 422, { error: 'unknown_person' }, ev);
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
  });
  beforeEach(() => {
    mode = 'ack';
    received.length = 0;
  });

  const channel = () =>
    new HttpAccountDeletionChannel({
      pushUrl: `${base}/push`,
      statusUrl: `${base}/status`,
      keys: KEYS,
    });
  const ID = randomUUID();
  const body = Buffer.from(JSON.stringify({ v: 1, kind: 'account_deletion_request', id: ID }));

  it('a signed 200 ack and a signed 409 duplicate both acknowledge, with the same name', async () => {
    expect(await channel().push(ID, body)).toEqual({ kind: 'ack', name: 'PADR-2026-00007' });
    mode = 'dup';
    expect(await channel().push(ID, body)).toEqual({ kind: 'ack', name: 'PADR-2026-00007' });
    expect(received.every((r) => r.verified)).toBe(true);
    expect(received[0]!.body.equals(body)).toBe(true);
  });

  it('only a signed 400/413/422 refuses for good; everything else is tried again', async () => {
    mode = 'refuse';
    expect(await channel().push(ID, body)).toEqual({ kind: 'refused', status: 422 });
    for (const m of ['refuse_unsigned', 'down', 'wrong_kind', 'other_event'] as const) {
      mode = m;
      expect((await channel().push(ID, body)).kind, m).toBe('retry');
    }
    // an answer for another request id is not ours
    mode = 'ack';
    expect((await channel().push(randomUUID(), body)).kind).toBe('retry');
  });

  it('a cancel is acknowledged, or answers "already decided" (a signed 409)', async () => {
    const cancel = Buffer.from(JSON.stringify({ v: 1, kind: 'account_deletion_cancel', id: ID }));
    expect((await channel().cancel(ID, cancel)).kind).toBe('ack');
    mode = 'decided';
    expect(await channel().cancel(ID, cancel)).toEqual({ kind: 'decided' });
  });

  it('the status pull returns the signed JSON for the request', async () => {
    const r = await channel().status(Buffer.from(JSON.stringify({ ids: [ID] })));
    expect(r.kind).toBe('ok');
    expect(received.at(-1)!.path).toBe('/status');
  });

  it('without a key nothing is sent', async () => {
    const none = new HttpAccountDeletionChannel({
      pushUrl: `${base}/push`,
      statusUrl: `${base}/status`,
      keys: new Map(),
    });
    expect(await none.push(ID, body)).toEqual({ kind: 'retry', reason: 'no_key' });
    expect(received).toHaveLength(0);
  });
});

describe('the push job', () => {
  it('sends a pending request once, with the contract shape and never the full mobile', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    const ch = fake();
    const run = await pushJob(ch).runOnce();
    expect(run).toMatchObject({ outcome: 'ok', sent: 1, refused: 0, retry: 0 });
    const r = await row(id);
    expect(r).toMatchObject({ push_state: 'sent', push_tries: 1 });
    expect(String(r['sc_name'])).toMatch(/^PADR-DEV-/);
    const got = ch.recent(1)[0]!;
    expect(got).toMatchObject({ id, personRef: s.ref, mobileLast4: s.mobile.slice(-4), firms: 2 });
    // a second run sends nothing (dedupe: it is sent)
    expect(await pushJob(ch).runOnce()).toMatchObject({ sent: 0 });
    expect(ch.recent(10)).toHaveLength(1);
    const text = JSON.stringify(ch.recent(1));
    expect(text).not.toContain(s.mobile);
    expect(lines.join('')).not.toContain(s.mobile);
  });

  it('sends the body the schema describes: firms, last-owner firms, source, note', async () => {
    const s = await seedPerson();
    await insertRequest(s, { source: 'web', note: null });
    let seen: AccountDeletionPush | undefined;
    const ch = fake();
    const orig = ch.push.bind(ch);
    ch.push = (id, body) => {
      seen = AccountDeletionPush.parse(JSON.parse(body.toString()));
      return orig(id, body);
    };
    await pushJob(ch).runOnce();
    expect(seen).toMatchObject({
      v: 1,
      kind: 'account_deletion_request',
      personRef: s.ref,
      name: 'Partner One',
      source: 'web',
      reason: null,
      lastOwnerOf: [s.codeA],
      createdAt: expect.any(String),
    });
    expect(seen!.firms).toEqual([
      { cardCode: s.codeA, role: 'owner' },
      { cardCode: s.codeB, role: 'purchaser' },
    ]);
    expect(Buffer.byteLength(JSON.stringify(seen))).toBeLessThan(MAX_ACCOUNT_DELETION_PUSH_BYTES);
  });

  it('a signed refusal marks it refused for good; the partner may ask again', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    const ch = fake();
    ch.nextAnswers = [{ kind: 'refused', status: 422 }];
    expect(await pushJob(ch).runOnce()).toMatchObject({ sent: 0, refused: 1 });
    expect((await row(id))['push_state']).toBe('refused');
    expect(await pushJob(ch).runOnce()).toMatchObject({ sent: 0, refused: 0 });
    // the open-request index no longer holds the person: a new request is allowed
    await expect(insertRequest(s)).resolves.toBeTruthy();
  });

  it('a failure is tried again later with backoff, alerts from the 6th try, and gives up after a week', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    const ch = fake();
    let now = NOW;
    for (let i = 1; i <= 6; i++) {
      ch.nextAnswers = [{ kind: 'retry', reason: 'http_503' }];
      expect(await pushJob(ch, now).runOnce()).toMatchObject({ retry: 1 });
      const r = await row(id);
      expect(r['push_tries']).toBe(i);
      now = new Date((r['next_push_at'] as Date).getTime() + 1000);
    }
    expect((await alerts('account_deletion_push_failing')).length).toBe(1);
    await sync.query('UPDATE auth.deletion_request SET push_tries = 169 WHERE id = $1', [id]);
    ch.nextAnswers = [{ kind: 'retry', reason: 'http_503' }];
    expect(await pushJob(ch, now).runOnce()).toMatchObject({ refused: 1 });
    expect((await row(id))['push_state']).toBe('refused');
    expect(lines.join('')).not.toContain('Partner One');
  });

  it('a cancel before the push is withdrawn without telling Sales Connect', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    await sync.query('UPDATE auth.deletion_request SET cancel_requested_at = now() WHERE id = $1', [
      id,
    ]);
    const ch = fake();
    expect(await pushJob(ch).runOnce()).toMatchObject({ sent: 0, cancelled: 1 });
    expect(await row(id)).toMatchObject({ status: 'cancelled', push_state: 'withdrawn' });
    expect(ch.recent(5)).toHaveLength(0);
    expect(ch.cancels).toHaveLength(0);
  });

  it('a cancel after the push tells Sales Connect, which cancels it', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    const ch = fake();
    await pushJob(ch).runOnce();
    await sync.query('UPDATE auth.deletion_request SET cancel_requested_at = now() WHERE id = $1', [
      id,
    ]);
    expect(await pushJob(ch).runOnce()).toMatchObject({ cancelled: 1 });
    expect(await row(id)).toMatchObject({ status: 'cancelled' });
    expect(ch.cancels).toEqual([id]);
    // the person may ask again
    await expect(insertRequest(s)).resolves.toBeTruthy();
  });

  it('a cancel that came too late drops the cancel and follows the status pull', async () => {
    const s = await seedPerson();
    const id = await insertRequest(s);
    const ch = fake();
    await pushJob(ch).runOnce();
    ch.decide(id, 'rejected', 'Open orders');
    await sync.query('UPDATE auth.deletion_request SET cancel_requested_at = now() WHERE id = $1', [
      id,
    ]);
    await pushJob(ch).runOnce();
    expect(await row(id)).toMatchObject({
      status: 'requested',
      cancel_requested_at: null,
      status_checked_at: null,
    });
    await statusJob(ch).runOnce();
    expect(await row(id)).toMatchObject({ status: 'rejected', partner_reason: 'Open orders' });
  });

  it('a second run while one is going answers busy', async () => {
    const c = await sync.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('account_deletion_push'))`);
      expect(await pushJob(fake()).runOnce()).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('account_deletion_push'))`);
      c.release();
    }
  });
});

describe('the status pull', () => {
  const doc = (requests: unknown[], unknown: string[] = []) => ({
    kind: 'ok' as const,
    json: {
      v: 1,
      kind: 'account_deletion_status',
      generatedAt: NOW.toISOString(),
      requests,
      unknown,
    },
  });
  const entry = (id: string, personRef: string, status: string, reason: string | null = null) => ({
    id,
    personRef,
    status,
    statusAt: NOW.toISOString(),
    reason,
  });

  async function sent(s: Seeded, ch: FakeAccountDeletionChannel): Promise<string> {
    const id = await insertRequest(s);
    await pushJob(ch).runOnce();
    return id;
  }

  it('nothing to ask: idle', async () => {
    expect(await statusJob(fake()).runOnce()).toEqual({ outcome: 'idle' });
  });

  it('in_review is stored; the person keeps full use (no erase)', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    ch.decide(id, 'in_review');
    expect(await statusJob(ch).runOnce()).toMatchObject({ outcome: 'ok', asked: 1, changed: 1 });
    expect((await row(id))['status']).toBe('in_review');
    const p = await sync.query('SELECT status, erased_at FROM auth.person WHERE id = $1', [
      s.personId,
    ]);
    expect(p.rows[0]).toMatchObject({ status: 'active', erased_at: null });
  });

  it('a rejection stores the reason as cleaned plain text and ends the wait', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    ch.nextStatus = [
      doc([entry(id, s.ref, 'rejected', '  Open  invoices \u0007 remain.\r\n\r\n\r\nCall us.  ')]),
    ];
    await statusJob(ch).runOnce();
    const r = await row(id);
    expect(r).toMatchObject({ status: 'rejected' });
    expect(r['partner_reason']).toBe('Open invoices remain.\n\nCall us.');
    // no longer followed
    expect(await statusJob(ch).runOnce()).toEqual({ outcome: 'idle' });
  });

  it('a cancelled answer closes the request', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    ch.nextStatus = [doc([entry(id, s.ref, 'cancelled')])];
    await statusJob(ch).runOnce();
    expect((await row(id))['status']).toBe('cancelled');
  });

  it('the answer is strict: a bad entry is left out (Ruling 549), a bad envelope or a stock key refuses it all', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    const bad = [
      doc([{ ...entry(id, s.ref, 'approved'), extra: 1 }]),
      doc([entry(id, s.ref, 'approved', 'a reason')]),
      doc([entry(id, s.ref, 'rejected', null)]),
      { kind: 'ok' as const, json: { ...doc([]).json, note: 'x' } },
      { kind: 'ok' as const, json: { ...doc([entry(id, s.ref, 'approved')]).json, stock: 3 } },
    ];
    for (const [i, b] of bad.entries()) {
      ch.nextStatus = [b];
      const run = await statusJob(ch).runOnce();
      expect(run.outcome).toBe(i < 3 ? 'ok' : 'failed');
    }
    expect((await row(id))['status']).toBe('requested');
    const p = await sync.query('SELECT erased_at FROM auth.person WHERE id = $1', [s.personId]);
    expect(p.rows[0]!['erased_at']).toBeNull();
    expect((await alerts('account_deletion_status_refused')).length).toBe(1);
    expect(
      AccountDeletionStatusAnswer.safeParse(doc([entry(id, s.ref, 'in_review')]).json).success,
    ).toBe(true);
  });

  it('an entry for another person is ignored and alerted; nothing is erased', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    ch.nextStatus = [doc([entry(id, 'PU-SOMEONE-ELSE', 'approved')])];
    expect(await statusJob(ch).runOnce()).toMatchObject({ outcome: 'ok', changed: 0, approved: 0 });
    expect((await row(id))['status']).toBe('requested');
    expect((await alerts('account_deletion_status_wrong_person')).length).toBe(1);
    const p = await sync.query('SELECT erased_at FROM auth.person WHERE id = $1', [s.personId]);
    expect(p.rows[0]!['erased_at']).toBeNull();
  });

  it('an id not asked about is ignored; unknown ids are alerted', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    const stranger = randomUUID();
    ch.nextStatus = [doc([entry(stranger, s.ref, 'approved')], [id])];
    await statusJob(ch).runOnce();
    expect((await row(id))['status']).toBe('requested');
    expect((await alerts('account_deletion_status_wrong_person')).length).toBe(1);
    expect((await alerts('account_deletion_status_unknown')).length).toBe(1);
  });

  it('a failed pull changes nothing', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sent(s, ch);
    ch.nextStatus = [{ kind: 'retry', reason: 'http_503' }];
    expect(await statusJob(ch).runOnce()).toEqual({ outcome: 'failed', reason: 'http_503' });
    expect((await row(id))['status']).toBe('requested');
  });
});

describe('erase on approval (Ruling 504)', () => {
  async function approve(s: Seeded) {
    const ch = fake();
    const id = await insertRequest(s);
    await pushJob(ch).runOnce();
    ch.decide(id, 'approved');
    const run = await statusJob(ch).runOnce();
    return { id, run };
  }
  const count = async (sql: string, args: unknown[]) =>
    Number((await admin.query<{ n: string }>(sql, args)).rows[0]!.n);

  it('deletes the login data, keeps the tombstone and the firm records, in one go', async () => {
    const s = await seedPerson();
    const other = await seedPerson();
    const { id, run } = await approve(s);
    expect(run).toMatchObject({ outcome: 'ok', approved: 1 });
    const q = (table: string, col = 'person_id') =>
      count(`SELECT count(*) AS n FROM ${table} WHERE ${col} = $1`, [s.personId]);
    for (const t of [
      'auth.trusted_device',
      'auth.push_subscription',
      'auth.membership',
      'dealer.cart',
      'dealer.wish_item',
      'dealer.recent_view',
      'dealer.search_history',
      'dealer.notify_pref',
      'analytics.event',
    ])
      expect(await q(t), t).toBe(0);
    for (const t of ['otp.request_log', 'otp.fail_log'])
      expect(await count(`SELECT count(*) AS n FROM ${t} WHERE mobile = $1`, [s.mobile]), t).toBe(
        0,
      );
    // the tombstone
    const p = (await sync.query('SELECT * FROM auth.person WHERE id = $1', [s.personId]))
      .rows[0] as Record<string, unknown>;
    expect(p).toMatchObject({
      ext_ref: s.ref,
      status: 'blocked',
      display_name: 'Former user',
      email: null,
      privacy_version: null,
      mobile: `erased:${s.personId}`,
    });
    expect(p['erased_at']).toBeInstanceOf(Date);
    // the firm's records stay: the order keeps who placed it (the name reads Former user)
    expect(await q('dealer.order_request')).toBe(1);
    // the request keeps no personal data
    expect(await row(id)).toMatchObject({
      status: 'approved',
      name: 'Former user',
      mobile_last4: '0000',
      note: null,
    });
    expect((await row(id))['firms']).toEqual([]);
    // the seq is kept (a later upsert is stale or erased, never new)
    expect(
      await count(`SELECT count(*) AS n FROM provisioning.person_seq WHERE person_ref = $1`, [
        s.ref,
      ]),
    ).toBe(1);
    // the audit event: personRef, time, the Sales Connect document; no personal data
    const a = await admin.query(
      `SELECT detail FROM audit.event WHERE action = 'provisioning.user_erased'`,
    );
    expect(a.rows).toHaveLength(1);
    const detail = a.rows[0]!['detail'] as Record<string, string>;
    expect(Object.keys(detail).sort()).toEqual(['at', 'personRef', 'scName']);
    expect(detail['personRef']).toBe(s.ref);
    expect(JSON.stringify(detail)).not.toContain(s.mobile);
    // another person is untouched
    expect(
      await count('SELECT count(*) AS n FROM auth.membership WHERE person_id = $1', [
        other.personId,
      ]),
    ).toBe(2);
    expect(
      await count('SELECT count(*) AS n FROM dealer.cart WHERE person_id = $1', [other.personId]),
    ).toBe(1);
    expect(
      await count('SELECT count(*) AS n FROM otp.fail_log WHERE mobile = $1', [other.mobile]),
    ).toBe(1);
    expect(lines.join('')).not.toContain(s.mobile);
  });

  it('raises the person version, so every session ends', async () => {
    const s = await seedPerson();
    const before = Number(
      (await sync.query('SELECT version FROM auth.person WHERE id = $1', [s.personId])).rows[0]![
        'version'
      ],
    );
    await approve(s);
    const after = Number(
      (await sync.query('SELECT version FROM auth.person WHERE id = $1', [s.personId])).rows[0]![
        'version'
      ],
    );
    expect(after).toBeGreaterThan(before);
  });

  it('is atomic: a failure inside the erase leaves the person and the request untouched', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await insertRequest(s);
    await pushJob(ch).runOnce();
    ch.decide(id, 'approved');
    // a held change the erase must remove, made to fail by a trigger
    await admin.query(`CREATE OR REPLACE FUNCTION audit.boom() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
    await admin.query(`CREATE TRIGGER boom BEFORE INSERT ON audit.event
      FOR EACH ROW WHEN (NEW.action = 'provisioning.user_erased') EXECUTE FUNCTION audit.boom()`);
    try {
      expect(await statusJob(ch).runOnce()).toMatchObject({ outcome: 'ok', approved: 0 });
    } finally {
      await admin.query('DROP TRIGGER boom ON audit.event');
      await admin.query('DROP FUNCTION audit.boom()');
    }
    expect((await row(id))['status']).toBe('requested');
    const p = await sync.query('SELECT erased_at, status FROM auth.person WHERE id = $1', [
      s.personId,
    ]);
    expect(p.rows[0]).toMatchObject({ erased_at: null, status: 'active' });
    expect(
      await count('SELECT count(*) AS n FROM auth.membership WHERE person_id = $1', [s.personId]),
    ).toBe(2);
    expect(
      await count('SELECT count(*) AS n FROM dealer.cart WHERE person_id = $1', [s.personId]),
    ).toBe(1);
    expect((await alerts('account_deletion_status_not_applied')).length).toBe(1);
    // the next pull retries and succeeds
    expect(await statusJob(ch).runOnce()).toMatchObject({ approved: 1 });
  });
});

describe('a later user.upsert for an erased person (Ruling 504)', () => {
  const upsert = (personRef: string, seq: number) => ({
    type: 'user.upsert' as const,
    personRef,
    seq,
    displayName: 'Partner One',
    mobile: testMobile(),
    email: null,
    status: 'active' as const,
    memberships: [],
    secondApprovalForMoreThan3Firms: false,
  });
  async function apply(ev: Parameters<typeof applyEvent>[2]) {
    const c = await sync.connect();
    try {
      return await applyEvent(c, randomUUID(), ev, new Date(), { keyId: 'k1' });
    } finally {
      c.release();
    }
  }

  it('is rejected `erased`, however new its seq; logout_all and unlock too; nothing comes back', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await insertRequest(s);
    await pushJob(ch).runOnce();
    ch.decide(id, 'approved');
    await statusJob(ch).runOnce();
    expect(await apply(upsert(s.ref, 99))).toEqual({ outcome: 'rejected', reason: 'erased' });
    expect(await apply({ type: 'user.logout_all', personRef: s.ref, seq: 100 })).toEqual({
      outcome: 'rejected',
      reason: 'erased',
    });
    expect(
      await apply({
        type: 'user.unlock_login',
        personRef: s.ref,
        seq: 101,
        unlockedBy: 'sm@gronext.in',
      }),
    ).toEqual({ outcome: 'rejected', reason: 'erased' });
    const p = await sync.query(
      'SELECT status, mobile, display_name FROM auth.person WHERE ext_ref = $1',
      [s.ref],
    );
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({ status: 'blocked', display_name: 'Former user' });
    // a person who was not erased still upserts as before
    expect((await apply(upsert(`PU-NEW-${tag}`, 1))).outcome).toBe('applied');
  });
});
