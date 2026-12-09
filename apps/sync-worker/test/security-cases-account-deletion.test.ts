import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeAccountDeletionChannel,
  HttpAccountDeletionChannel,
} from '../src/account-deletion/channel.js';
import { AccountDeletionPushJob } from '../src/account-deletion/push.js';
import { AccountDeletionStatusJob } from '../src/account-deletion/status.js';
import { createLogger } from '../src/logger.js';
import { sign } from '../src/provisioning/signature.js';
import { testMobile, useIsolatedDatabase } from './helpers/db.js';

/*
 * Security review 02-12-2026: attack cases against the signed "Delete my account" channel to
 * Sales Connect and against the erase. Each test is named after the attack it tries. A PASS
 * proves the control holds. Tests marked `VULNERABLE (finding ...)` assert the SAFE behaviour and
 * fail until the fix lands. Everything is local: the "Sales Connect" here is a server on
 * 127.0.0.1 run by the test, and every person and number is synthetic.
 */
const KEY = Buffer.alloc(32, 7);
const OTHER_FEED_KEY = Buffer.alloc(32, 9);
const KEYS = new Map([['a1', KEY]]);
const NOW = new Date(Date.now() + 3_600_000);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('secrev_worker_deletion');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});

afterAll(async () => {
  await clean();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(clean);

async function clean(): Promise<void> {
  await admin.query(
    `TRUNCATE audit.alert, audit.event, provisioning.event, provisioning.person_seq,
              provisioning.held_change, provisioning.quarantine, auth.message_outbox,
              otp.challenge, otp.request_log, otp.fail_log, otp.number_lock, otp.burnt_code,
              otp.lock_log, core.wa_stop, core.wa_keyword_seen, auth.deletion_request,
              auth.push_subscription, auth.trusted_device, auth.membership, auth.person,
              core.firm CASCADE`,
  );
}

// ------------------------------------------------------------------ a hostile "Sales Connect"

describe('signed channel: a hostile or impersonated Sales Connect cannot forge an answer', () => {
  type Mode =
    | 'honest'
    | 'replay_old_answer'
    | 'other_feed_key'
    | 'unknown_key_id'
    | 'altered_after_signing'
    | 'stale_timestamp'
    | 'unsigned_200'
    | 'echo_request'
    | 'oversized'
    | 'redirect';
  let mode: Mode = 'honest';
  let server: Server;
  let elsewhere: Server;
  let base: string;
  let elsewhereUrl: string;
  let elsewhereHits = 0;
  /** A real, validly signed answer captured from an earlier exchange (what a network attacker holds). */
  let captured: { headers: Record<string, string>; body: Buffer } | null = null;

  const approved = (ids: string[]) => ({
    v: 1,
    kind: 'account_deletion_status',
    generatedAt: new Date().toISOString(),
    requests: ids.map((id) => ({
      id,
      personRef: 'PU-VICTIM',
      status: 'approved',
      statusAt: new Date().toISOString(),
      reason: null,
    })),
    unknown: [],
  });

  function signedHeaders(
    body: Buffer,
    eventId: string,
    o: { key?: Buffer; keyId?: string; ts?: string } = {},
  ) {
    const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
    const keyId = o.keyId ?? 'a1';
    return {
      'content-type': 'application/json',
      'x-portal-key-id': keyId,
      'x-portal-timestamp': ts,
      'x-portal-event-id': eventId,
      'x-portal-signature': sign(o.key ?? KEY, keyId, ts, eventId, body),
    };
  }

  beforeAll(async () => {
    elsewhere = createServer((_req, res) => {
      elsewhereHits++;
      res.writeHead(200).end('{}');
    });
    await new Promise<void>((r) => elsewhere.listen(0, '127.0.0.1', r));
    elsewhereUrl = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/steal`;

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const reqBody = Buffer.concat(chunks);
        const ev = String(req.headers['x-portal-event-id'] ?? '');
        const ids = (JSON.parse(reqBody.toString()) as { ids?: string[] }).ids ?? [];
        const body = Buffer.from(JSON.stringify(approved(ids)));
        switch (mode) {
          case 'honest': {
            const headers = signedHeaders(body, ev);
            captured = { headers, body };
            return res.writeHead(200, headers).end(body);
          }
          case 'replay_old_answer':
            // byte-for-byte what Sales Connect really signed a moment ago, for another request
            return res.writeHead(200, captured!.headers).end(captured!.body);
          case 'other_feed_key':
            return res.writeHead(200, signedHeaders(body, ev, { key: OTHER_FEED_KEY })).end(body);
          case 'unknown_key_id':
            return res.writeHead(200, signedHeaders(body, ev, { keyId: 'zz' })).end(body);
          case 'altered_after_signing': {
            const headers = signedHeaders(
              Buffer.from(JSON.stringify({ ...approved(ids), requests: [] })),
              ev,
            );
            return res.writeHead(200, headers).end(body);
          }
          case 'stale_timestamp':
            return res
              .writeHead(
                200,
                signedHeaders(body, ev, { ts: String(Math.floor(Date.now() / 1000) - 600) }),
              )
              .end(body);
          case 'unsigned_200':
            return res.writeHead(200, { 'content-type': 'application/json' }).end(body);
          case 'echo_request': {
            // our own request, with our own valid signature headers, reflected back
            const h = (n: string) => String(req.headers[n] ?? '');
            return res
              .writeHead(200, {
                'content-type': 'application/json',
                'x-portal-key-id': h('x-portal-key-id'),
                'x-portal-timestamp': h('x-portal-timestamp'),
                'x-portal-event-id': h('x-portal-event-id'),
                'x-portal-signature': h('x-portal-signature'),
              })
              .end(reqBody);
          }
          case 'oversized': {
            const big = Buffer.from(JSON.stringify({ ...approved(ids), pad: 'x'.repeat(400_000) }));
            return res.writeHead(200, signedHeaders(big, ev)).end(big);
          }
          case 'redirect':
            return res.writeHead(307, { location: elsewhereUrl }).end();
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await new Promise((r) => elsewhere.close(r));
  });
  beforeEach(() => {
    mode = 'honest';
    elsewhereHits = 0;
  });

  const channel = () =>
    new HttpAccountDeletionChannel({
      pushUrl: `${base}/push`,
      statusUrl: `${base}/status`,
      keys: KEYS,
    });
  const ask = (id = randomUUID()) =>
    channel().status(
      Buffer.from(JSON.stringify({ v: 1, kind: 'account_deletion_status_request', ids: [id] })),
    );

  it('positive control: an honest, freshly signed answer for this request is accepted', async () => {
    const r = await ask();
    expect(r.kind).toBe('ok');
  });

  it('a replayed signed "approved" answer from an earlier exchange is refused', async () => {
    expect((await ask()).kind).toBe('ok'); // captures a genuine signed answer
    mode = 'replay_old_answer';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'answer_other_event' });
  });

  it("an answer signed with another feed's key is refused (one key, one job)", async () => {
    mode = 'other_feed_key';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'answer_bad_signature' });
    mode = 'unknown_key_id';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'answer_unknown_key' });
  });

  it('an answer whose body was changed after signing is refused', async () => {
    mode = 'altered_after_signing';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'answer_bad_signature' });
  });

  it('a correctly signed answer with a 10-minute-old timestamp is refused', async () => {
    mode = 'stale_timestamp';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'answer_stale' });
  });

  it('an unsigned 200 "approved" is refused', async () => {
    mode = 'unsigned_200';
    const r = await ask();
    expect(r.kind).toBe('retry');
  });

  it('our own signed request reflected back is not taken for an answer (push, cancel, status)', async () => {
    mode = 'echo_request';
    const id = randomUUID();
    const body = Buffer.from(JSON.stringify({ v: 1, kind: 'account_deletion_request', id }));
    expect((await channel().push(id, body)).kind).toBe('retry');
    const cancelBody = Buffer.from(
      JSON.stringify({
        v: 1,
        kind: 'account_deletion_cancel',
        id,
        cancelledAt: new Date().toISOString(),
      }),
    );
    expect((await channel().cancel(id, cancelBody)).kind).toBe('retry');
    // the status job, not the channel, checks the shape of a status answer: run it end to end
    const s = await seedPerson();
    const reqId = await sentRequest(s);
    const out = await new AccountDeletionStatusJob({
      pool: sync,
      channel: channel(),
      log,
      now: () => NOW,
    }).runOnce();
    expect(out.outcome).toBe('failed');
    expect(await requestRow(reqId)).toMatchObject({ status: 'requested' });
    expect(await person(s.personId)).toMatchObject({ status: 'active', erased_at: null });
  });

  it('an oversized signed answer is cut off, not read into memory', async () => {
    mode = 'oversized';
    expect(await ask()).toEqual({ kind: 'retry', reason: 'too_large' });
  });

  it('a redirect is not followed: the signed body never goes to another host', async () => {
    mode = 'redirect';
    const r = await ask();
    expect(r.kind).toBe('retry');
    expect(elsewhereHits).toBe(0);
  });
});

// ------------------------------------------------------------------ the status pull and the erase

interface Seeded {
  personId: string;
  ref: string;
  mobile: string;
  firm: string;
  card: string;
}

/** A unique, searchable name so a sweep of the database can find any copy left behind. */
const NAME = 'Zyxwv Qponm';

async function seedPerson(): Promise<Seeded> {
  const personId = randomUUID();
  const ref = `PU-${randomUUID().slice(0, 8)}`;
  const mobile = testMobile();
  const firm = randomUUID();
  const card = `S-${randomUUID().slice(0, 6)}`;
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Firm', 'g1', true)`,
    [firm, card],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, ext_ref, email, privacy_version)
     VALUES ($1, $2, $3, 'active', $4, $5, 'v1')`,
    [personId, mobile, NAME, ref, `${ref.toLowerCase()}@example.test`],
  );
  await sync.query(
    `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, 'owner', 'active')`,
    [personId, firm],
  );
  return { personId, ref, mobile, firm, card };
}

async function insertRequest(s: Seeded, note = 'Closing the shop'): Promise<string> {
  const r = await admin.query<{ id: string }>(
    `INSERT INTO auth.deletion_request (person_id, person_ref, name, mobile_last4, firms,
                                         last_owner_of, source, note)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'app', $7) RETURNING id`,
    [
      s.personId,
      s.ref,
      NAME,
      s.mobile.slice(-4),
      JSON.stringify([{ cardCode: s.card, role: 'owner' }]),
      [s.card],
      note,
    ],
  );
  return r.rows[0]!.id;
}

const fake = () => new FakeAccountDeletionChannel('test');
const pushJob = (ch: FakeAccountDeletionChannel) =>
  new AccountDeletionPushJob({ pool: sync, channel: ch, log, now: () => NOW });
const statusJob = (ch: FakeAccountDeletionChannel) =>
  new AccountDeletionStatusJob({ pool: sync, channel: ch, log, now: () => NOW });

/** A request Sales Connect acknowledged (push_state sent). */
async function sentRequest(s: Seeded, ch = fake(), note?: string): Promise<string> {
  const id = await insertRequest(s, note);
  await pushJob(ch).runOnce();
  return id;
}

const requestRow = async (id: string) =>
  (await sync.query('SELECT * FROM auth.deletion_request WHERE id = $1', [id])).rows[0] as Record<
    string,
    unknown
  >;
const person = async (id: string) =>
  (
    await sync.query(
      'SELECT status, erased_at, mobile, display_name FROM auth.person WHERE id = $1',
      [id],
    )
  ).rows[0] as Record<string, unknown>;

const statusDoc = (requests: unknown[]) => ({
  kind: 'ok' as const,
  json: {
    v: 1,
    kind: 'account_deletion_status',
    generatedAt: NOW.toISOString(),
    requests,
    unknown: [],
  },
});
const entry = (id: string, personRef: string, status: string, reason: string | null = null) => ({
  id,
  personRef,
  status,
  statusAt: NOW.toISOString(),
  reason,
});

/** Every table (any schema of ours) with a row whose text holds `needle`. */
async function tablesHolding(needle: string): Promise<string[]> {
  const tables = await admin.query<{ s: string; t: string }>(
    `SELECT table_schema AS s, table_name AS t FROM information_schema.tables
      WHERE table_type = 'BASE TABLE'
        AND table_schema IN ('auth', 'otp', 'core', 'dealer', 'audit', 'provisioning', 'analytics',
                             'catalogue')
      ORDER BY 1, 2`,
  );
  const hits: string[] = [];
  for (const { s, t } of tables.rows) {
    const r = await admin.query(
      `SELECT 1 FROM ${s}.${t} x WHERE x::text LIKE '%' || $1 || '%' LIMIT 1`,
      [needle],
    );
    if ((r.rowCount ?? 0) > 0) hits.push(`${s}.${t}`);
  }
  return hits;
}

describe('status pull: only the right decision, for the right person, erases', () => {
  it('positive control: "approved" for the asked request erases exactly that person', async () => {
    const victim = await seedPerson();
    const bystander = await seedPerson();
    const ch = fake();
    const id = await sentRequest(victim, ch);
    ch.decide(id, 'approved');
    expect(await statusJob(ch).runOnce()).toMatchObject({ outcome: 'ok', approved: 1 });
    expect(await person(victim.personId)).toMatchObject({
      status: 'blocked',
      mobile: `erased:${victim.personId}`,
      display_name: 'Former user',
    });
    expect(await person(bystander.personId)).toMatchObject({ status: 'active', erased_at: null });
  });

  it("an 'approved' that names my request id but another person's ref erases nobody", async () => {
    const victim = await seedPerson();
    const other = await seedPerson();
    const ch = fake();
    const id = await sentRequest(victim, ch);
    ch.nextStatus.push(statusDoc([entry(id, other.ref, 'approved')]));
    await statusJob(ch).runOnce();
    expect(await person(victim.personId)).toMatchObject({ status: 'active', erased_at: null });
    expect(await person(other.personId)).toMatchObject({ status: 'active', erased_at: null });
    expect(await requestRow(id)).toMatchObject({ status: 'requested' });
  });

  it("an 'approved' for an id we did not ask about (someone with no request) erases nobody", async () => {
    const asker = await seedPerson();
    const target = await seedPerson();
    const ch = fake();
    const id = await sentRequest(asker, ch);
    ch.nextStatus.push(
      statusDoc([entry(randomUUID(), target.ref, 'approved'), entry(id, asker.ref, 'in_review')]),
    );
    await statusJob(ch).runOnce();
    expect(await person(target.personId)).toMatchObject({ status: 'active', erased_at: null });
    expect(await person(asker.personId)).toMatchObject({ status: 'active', erased_at: null });
  });

  it("a late 'approved' for a request already rejected or cancelled erases nobody", async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sentRequest(s, ch);
    ch.decide(id, 'rejected', 'Open invoices');
    await statusJob(ch).runOnce();
    expect(await requestRow(id)).toMatchObject({ status: 'rejected' });
    // the decided request is no longer asked about; a forged or late answer still names it
    const s2 = await seedPerson();
    const id2 = await sentRequest(s2, ch);
    ch.nextStatus.push(statusDoc([entry(id, s.ref, 'approved'), entry(id2, s2.ref, 'in_review')]));
    await statusJob(ch).runOnce();
    expect(await person(s.personId)).toMatchObject({ status: 'active', erased_at: null });
    expect(await requestRow(id)).toMatchObject({ status: 'rejected' });
  });

  it('an entry with an unknown status or an extra field is left out (Ruling 549); a huge list is refused whole', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sentRequest(s, ch);
    const bad: unknown[][] = [
      [entry(id, s.ref, 'erase_now')],
      [{ ...entry(id, s.ref, 'approved'), force: true }],
      [{ ...entry(id, s.ref, 'approved'), reason: 'x' }],
      Array.from({ length: 5000 }, () => entry(randomUUID(), s.ref, 'approved')),
    ];
    for (const requests of bad) {
      ch.nextStatus.push(statusDoc(requests));
      const out = await statusJob(ch).runOnce();
      expect(out.outcome, JSON.stringify(requests).slice(0, 80)).toBe(
        requests.length > 1 ? 'failed' : 'ok',
      );
      expect(await person(s.personId)).toMatchObject({ status: 'active', erased_at: null });
    }
  });
});

describe('erase: what is left behind', () => {
  it('positive control: the tombstone, the firm and the audit event are all that name the person', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sentRequest(s, ch);
    ch.decide(id, 'approved');
    await statusJob(ch).runOnce();
    expect(await tablesHolding(s.mobile)).toEqual([]);
    expect(await tablesHolding(NAME)).toEqual([]);
    expect(await tablesHolding(`${s.ref.toLowerCase()}@example.test`)).toEqual([]);
  });

  it('an earlier rejected request of the same person is scrubbed too (name, note, last 4; finding M1 fixed)', async () => {
    const s = await seedPerson();
    const ch = fake();
    // first request: rejected by GroNext; the person asks again (allowed) and is approved
    const first = await sentRequest(s, ch, 'My private reason 4455');
    ch.decide(first, 'rejected', 'Open invoices');
    await statusJob(ch).runOnce();
    const second = await sentRequest(s, ch, 'Second ask');
    ch.decide(second, 'approved');
    expect(await statusJob(ch).runOnce()).toMatchObject({ approved: 1 });
    expect(await person(s.personId)).toMatchObject({ status: 'blocked' });

    const old = await requestRow(first);
    // SAFE: no request row of an erased person still holds the name, the note or the number's end.
    expect({ name: old['name'], note: old['note'], last4: old['mobile_last4'] }).not.toEqual({
      name: NAME,
      note: 'My private reason 4455',
      last4: s.mobile.slice(-4),
    });
    expect(await tablesHolding(NAME)).toEqual([]);
  });

  it('the full mobile number is in no table after the erase (WhatsApp STOP list, quarantined provisioning events; finding M2 fixed)', async () => {
    const s = await seedPerson();
    // The person once asked staff to stop WhatsApp alerts (stored with the full number) ...
    await admin.query(`SELECT core.staff_set_wa_stop($1, true)`, [s.mobile]);
    // ... and one of Sales Connect's user events for them was quarantined (the whole event is kept).
    await admin.query(
      `INSERT INTO provisioning.quarantine (event_id, reason, body)
       VALUES ($1, 'seq_gap', $2)`,
      [
        randomUUID(),
        { type: 'user.upsert', personRef: s.ref, mobile: s.mobile, displayName: NAME, seq: 9 },
      ],
    );
    const ch = fake();
    const id = await sentRequest(s, ch);
    ch.decide(id, 'approved');
    expect(await statusJob(ch).runOnce()).toMatchObject({ approved: 1 });
    // SAFE: nothing in the database still holds the erased person's number.
    expect(await tablesHolding(s.mobile)).toEqual([]);
  });

  it("an erased person's WhatsApp STOP still holds for the number (kept as a keyed hash), and START lifts it", async () => {
    const s = await seedPerson();
    const other = await seedPerson();
    await admin.query(`SELECT core.staff_set_wa_stop($1, true)`, [s.mobile]);
    const ch = fake();
    const id = await sentRequest(s, ch);
    ch.decide(id, 'approved');
    expect(await statusJob(ch).runOnce()).toMatchObject({ approved: 1 });
    expect(await tablesHolding(s.mobile)).toEqual([]);
    const stopped = async (m: string) =>
      (await sync.query<{ v: boolean }>('SELECT core.wa_stopped($1) AS v', [m])).rows[0]!.v;
    // the same number, now given to a new person, is still opted out; another number is not
    expect(await stopped(s.mobile)).toBe(true);
    expect(await stopped(other.mobile)).toBe(false);
    // the worker cannot read the hashed list or compute a key itself
    await expect(sync.query('SELECT * FROM core.wa_stop_erased')).rejects.toThrow(/permission/);
    await expect(sync.query('SELECT core.wa_number_hmac($1)', [s.mobile])).rejects.toThrow(
      /permission/,
    );
    // staff switching alerts on again lifts the opt-out
    await admin.query(`SELECT core.staff_set_wa_stop($1, false)`, [s.mobile]);
    expect(await stopped(s.mobile)).toBe(false);
  });

  it('an approval that erases nobody (the Partner User name moved) is not marked approved (finding L4)', async () => {
    const s = await seedPerson();
    const ch = fake();
    const id = await sentRequest(s, ch);
    await admin.query(
      `UPDATE auth.person SET ext_ref = ext_ref || '-moved', version = version + 1 WHERE id = $1`,
      [s.personId],
    );
    ch.decide(id, 'approved');
    expect(await statusJob(ch).runOnce()).toMatchObject({ outcome: 'ok', approved: 0 });
    expect(await requestRow(id)).toMatchObject({ status: 'requested', name: NAME });
    expect(await person(s.personId)).toMatchObject({ status: 'active', erased_at: null });
    const alerts = await admin.query(
      `SELECT 1 FROM audit.alert WHERE code = 'account_deletion_status_not_applied'`,
    );
    expect(alerts.rowCount).toBe(1);
  });
});
