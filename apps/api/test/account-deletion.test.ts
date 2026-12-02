import { randomUUID } from 'node:crypto';
import {
  AccountDeletionCreated,
  AccountDeletionState,
  OTP_LENGTH,
  type Role,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginDriver, readIssuedCode, resetOtpState, wrongCode } from './helpers/otp.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// "Delete my account" (Rulings 501-510). Every firm, person and number is synthetic.
const ROLES: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
let app: NestFastifyApplication;
let seed: Seeder;
let firmA: string;
let mobileN = 0;

interface Who {
  id: string;
  mobile: string;
  cred: string;
  ref: string;
}

function call(
  method: 'GET' | 'POST',
  url: string,
  cred: string | null,
  payload?: unknown,
  transport: 'cookie' | 'bearer' = 'cookie',
) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) headers[transport === 'bearer' ? 'authorization' : 'cookie'] = cred;
  if (method !== 'GET' && transport === 'cookie') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  if (method !== 'GET' && transport === 'bearer') headers['x-portal-csrf'] = '1';
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}
const code = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

/** A person with a real-looking mobile and a Partner User name, signed in on a firm. */
async function who(
  role: Role,
  o: { firm?: string; ref?: string | null; transport?: 'cookie' | 'bearer' } = {},
): Promise<Who> {
  const mobile =
    `+9161${String(Date.now() % 1e5).padStart(5, '0')}${String(++mobileN).padStart(3, '0')}`.slice(
      0,
      13,
    );
  const id = await seed.person('active', mobile);
  const ref = o.ref === undefined ? `PU-${randomUUID().slice(0, 8)}` : o.ref;
  if (ref !== null)
    await seed.admin.query(
      'UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1',
      [id, ref],
    );
  await seed.membership(id, o.firm ?? firmA, role);
  const cred = await loginAs(app, {
    personId: id,
    firmId: o.firm ?? firmA,
    role,
    kind: 'pc',
    ...(o.transport !== undefined && { transport: o.transport }),
  });
  return { id, mobile, cred, ref: ref ?? '' };
}

/** Asks for the code and reads it the way the worker would. */
async function codeFor(w: Who, transport: 'cookie' | 'bearer' = 'cookie'): Promise<string> {
  const r = await call('POST', '/v1/me/account-deletion/code', w.cred, undefined, transport);
  expect(r.statusCode, r.body).toBe(202);
  return readIssuedCode(w.mobile);
}

async function request(w: Who, note?: string, transport: 'cookie' | 'bearer' = 'cookie') {
  // the number's 60-second resend wait is its own test; a person who asks again waited it out
  await resetOtpState(seed.admin);
  await app
    .get(await import('../src/infra.js').then((m) => m.Infra))
    .redis.del(`rate:acctdel:gap:${w.id}`);
  const c = await codeFor(w, transport);
  return call(
    'POST',
    '/v1/me/account-deletion',
    w.cred,
    { code: c, ...(note !== undefined && { note }) },
    transport,
  );
}

const rows = async (personId: string) =>
  (
    await seed.admin.query(
      'SELECT * FROM auth.deletion_request WHERE person_id = $1 ORDER BY created_at',
      [personId],
    )
  ).rows as Record<string, unknown>[];

beforeAll(async () => {
  await useIsolatedDatabase('account_deletion_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  firmA = await seed.firm();
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
  await seed.admin.query('TRUNCATE audit.event');
  // No Redis wipe: every test has its own person, so its rate keys are its own, and a global wipe
  // would reset the limits of a test running at the same time in another file (shared Redis).
});

describe('the code step (a fresh code, never only the session)', () => {
  it('no request without a code, with a wrong code, or with an old code', async () => {
    const w = await who('owner');
    expect(code(await call('POST', '/v1/me/account-deletion', w.cred, { code: '12345678' }))).toBe(
      'deletion_code_expired',
    );
    const c = await codeFor(w);
    const wrong = await call('POST', '/v1/me/account-deletion', w.cred, { code: wrongCode(c) });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toMatchObject({
      error: { code: 'deletion_code_wrong', details: { triesLeft: 2 } },
    });
    expect(
      (await call('POST', '/v1/me/account-deletion', w.cred, { code: 'abc' })).statusCode,
    ).toBe(400);
    expect(await rows(w.id)).toEqual([]);
    // the right code then still works, once
    const ok = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(ok.statusCode, ok.body).toBe(201);
    expect((await call('POST', '/v1/me/account-deletion', w.cred, { code: c })).statusCode).toBe(
      422,
    );
    expect(await rows(w.id)).toHaveLength(1);
  });

  it('a trusted device alone is not enough, and a login code is not a deletion code', async () => {
    const w = await who('owner');
    // the person's login flow code (asked as a login) cannot be used here: there is no deletion flow
    const login = new LoginDriver(app);
    const req = await login.request(w.mobile.slice(3));
    expect(req.statusCode).toBe(202);
    const loginCode = await readIssuedCode(w.mobile);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: loginCode });
    expect(code(r)).toBe('deletion_code_expired');
    expect(await rows(w.id)).toEqual([]);
  });

  it('limits: the number waits 60 seconds between codes, and a person gets 5 asks an hour', async () => {
    const w = await who('owner');
    expect((await call('POST', '/v1/me/account-deletion/code', w.cred)).statusCode).toBe(202);
    const quick = await call('POST', '/v1/me/account-deletion/code', w.cred);
    expect(quick.statusCode).toBe(429);
    expect(code(quick)).toBe('rate_limited');
    const waited = async () => {
      await resetOtpState(seed.admin);
      await app
        .get(await import('../src/infra.js').then((m) => m.Infra))
        .redis.del(`rate:acctdel:gap:${w.id}`);
    };
    for (let i = 0; i < 3; i++) {
      await waited();
      expect((await call('POST', '/v1/me/account-deletion/code', w.cred)).statusCode).toBe(202);
    }
    await waited();
    const sixth = await call('POST', '/v1/me/account-deletion/code', w.cred);
    expect(sixth.statusCode).toBe(429);
    expect(code(sixth)).toBe('rate_limited');
  });

  it('does not change how a normal login works: a code asked here is not a login challenge for another number', async () => {
    const w = await who('owner');
    await call('POST', '/v1/me/account-deletion/code', w.cred);
    const login = new LoginDriver(app);
    const other = await who('owner');
    const r = await login.request(other.mobile.slice(3));
    expect(r.statusCode).toBe(202);
  });
});

describe('request, state, cancel', () => {
  it('the app (bearer) is source app; the snapshot has every active firm and the firms where the person is the only owner', async () => {
    const [f1, f2] = [await seed.firm(), await seed.firm()];
    const w = await who('owner', { transport: 'bearer', firm: f1 });
    await seed.membership(w.id, f2, 'owner');
    const co = await seed.person();
    await seed.membership(co, f2, 'owner');
    const r = await request(w, undefined, 'bearer');
    expect(r.statusCode, r.body).toBe(201);
    const [row] = await rows(w.id);
    const a = await seed.cardCode(f1);
    const b = await seed.cardCode(f2);
    expect(row).toMatchObject({ source: 'app', note: null, last_owner_of: [a] });
    expect((row!['firms'] as { cardCode: string }[]).map((f) => f.cardCode).sort()).toEqual(
      [a, b].sort(),
    );
    // the worker sends it with the person's name and the last 4 digits, never the whole number
    expect(JSON.stringify(row!['firms'])).not.toContain(w.mobile);
  });

  it('one open request per person: a second is 409, also from a second device at once', async () => {
    const w = await who('owner');
    expect((await request(w)).statusCode).toBe(201);
    const again = await call('POST', '/v1/me/account-deletion/code', w.cred);
    expect(again.statusCode).toBe(409);
    expect(code(again)).toBe('deletion_open');
    // two requests racing on two valid codes: the database admits exactly one
    const w2 = await who('owner');
    const c1 = await codeFor(w2);
    const [r1, r2] = await Promise.all([
      call('POST', '/v1/me/account-deletion', w2.cred, { code: c1 }),
      call('POST', '/v1/me/account-deletion', w2.cred, { code: c1 }),
    ]);
    expect([r1.statusCode, r2.statusCode].filter((s) => s === 201)).toHaveLength(1);
    expect(await rows(w2.id)).toHaveLength(1);
  });

  it('a person without a Partner User name cannot ask here (the push could not find them)', async () => {
    const w = await who('owner', { ref: null });
    const r = await call('POST', '/v1/me/account-deletion/code', w.cred);
    expect(r.statusCode).toBe(422);
    expect(code(r)).toBe('deletion_unavailable');
    const st = AccountDeletionState.parse(
      (await call('GET', '/v1/me/account-deletion', w.cred)).json(),
    );
    expect(st.data).toEqual({ request: null, canAsk: false });
  });

  it('a note over 500 characters is refused before the code is spent', async () => {
    const w = await who('owner');
    const c = await codeFor(w);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, {
      code: c,
      note: 'x'.repeat(600),
    });
    expect(code(r)).toBe('deletion_note_too_long');
    expect((await call('POST', '/v1/me/account-deletion', w.cred, { code: c })).statusCode).toBe(
      201,
    );
  });

  it('the state follows the worker: being reviewed, received, not received, rejected with the reason and one notice', async () => {
    const w = await who('owner');
    const created = AccountDeletionCreated.parse((await request(w)).json()).data;
    const get = async () =>
      AccountDeletionState.parse((await call('GET', '/v1/me/account-deletion', w.cred)).json())
        .data;
    expect((await get()).request).toMatchObject({ handover: 'sending' });
    await seed.sync.query(
      `UPDATE auth.deletion_request SET push_state = 'sent', pushed_at = now(), sc_name = 'PADR-1' WHERE id = $1`,
      [created.id],
    );
    expect((await get()).request).toMatchObject({ handover: 'received', status: 'requested' });
    await seed.sync.query(`UPDATE auth.deletion_request SET status = 'in_review' WHERE id = $1`, [
      created.id,
    ]);
    expect((await get()).request).toMatchObject({ status: 'in_review' });
    await seed.sync.query(
      `UPDATE auth.deletion_request SET status = 'rejected', partner_reason = 'Open invoices remain' WHERE id = $1`,
      [created.id],
    );
    const rej = await get();
    expect(rej.request).toMatchObject({
      status: 'rejected',
      reason: 'Open invoices remain',
      unseen: true,
    });
    expect(rej.canAsk).toBe(true);
    // opening it once clears the notice
    expect((await call('POST', '/v1/me/account-deletion/seen', w.cred)).statusCode).toBe(204);
    expect((await get()).request).toMatchObject({ unseen: false });
    // and the person may ask again
    expect((await request(w)).statusCode).toBe(201);
    expect(await rows(w.id)).toHaveLength(2);
  });

  it('a request Sales Connect refused for good reads Not received and lets the person ask again', async () => {
    const w = await who('owner');
    const created = AccountDeletionCreated.parse((await request(w)).json()).data;
    await seed.sync.query(`UPDATE auth.deletion_request SET push_state = 'refused' WHERE id = $1`, [
      created.id,
    ]);
    const s = AccountDeletionState.parse(
      (await call('GET', '/v1/me/account-deletion', w.cred)).json(),
    ).data;
    expect(s.request).toMatchObject({ handover: 'not_received' });
    expect(s.canAsk).toBe(true);
    expect((await request(w)).statusCode).toBe(201);
  });

  it('cancel with nothing open (none, decided or already cancelled) is 409', async () => {
    const w = await who('owner');
    expect(code(await call('POST', '/v1/me/account-deletion/cancel', w.cred))).toBe(
      'deletion_not_open',
    );
    const created = AccountDeletionCreated.parse((await request(w)).json()).data;
    await seed.sync.query(
      `UPDATE auth.deletion_request SET status = 'rejected', partner_reason = 'No' WHERE id = $1`,
      [created.id],
    );
    expect((await call('POST', '/v1/me/account-deletion/cancel', w.cred)).statusCode).toBe(409);
  });

  it('the person keeps full use of the app while the request waits', async () => {
    const w = await who('owner');
    await request(w);
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(200);
  });

  it('audit and logs carry ids only: no note, name, number or code', async () => {
    const w = await who('owner');
    await request(w, 'my secret reason');
    const a = await seed.admin.query(
      `SELECT detail FROM audit.event WHERE action = 'account_deletion.requested'`,
    );
    expect(JSON.stringify(a.rows)).not.toContain('secret');
    expect(JSON.stringify(a.rows)).not.toContain(w.mobile);
  });
});

describe('GET /v1/me/account-deletion', () => {
  it("two-person leak: account deletion state never shows another person's request", async () => {
    const a = await who('owner');
    const b = await who('owner');
    await request(a, 'private note');
    const sb = await call('GET', '/v1/me/account-deletion', b.cred);
    expect(AccountDeletionState.parse(sb.json()).data.request).toBeNull();
    const sa = await call('GET', '/v1/me/account-deletion', a.cred);
    // the note, the name and the number are never in the answer
    expect(sa.body).not.toContain('private note');
    expect(sa.body).not.toContain(a.mobile);
    expect(sa.body).not.toContain(a.ref);
  });

  it('role: every role can read its account deletion state', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const empty = AccountDeletionState.parse(
        (await call('GET', '/v1/me/account-deletion', w.cred)).json(),
      );
      expect(empty.data, role).toEqual({ request: null, canAsk: true });
      await request(w);
      const s = AccountDeletionState.parse(
        (await call('GET', '/v1/me/account-deletion', w.cred)).json(),
      );
      expect(s.data.request, role).toMatchObject({ status: 'requested', handover: 'sending' });
      expect(s.data.canAsk, role).toBe(false);
    }
    expect((await call('GET', '/v1/me/account-deletion', null)).statusCode).toBe(401);
  });

  it('an answer that reads approved clears the session and trusted-device cookies (review L5)', async () => {
    const w = await who('owner');
    const created = AccountDeletionCreated.parse((await request(w)).json()).data;
    const open = await call('GET', '/v1/me/account-deletion', w.cred);
    expect(open.headers['set-cookie']).toBeUndefined();
    await seed.admin.query(`UPDATE auth.deletion_request SET status = 'approved' WHERE id = $1`, [
      created.id,
    ]);
    const done = await call('GET', '/v1/me/account-deletion', w.cred);
    expect(AccountDeletionState.parse(done.json()).data.request).toMatchObject({
      status: 'approved',
    });
    const cookies = ([] as string[]).concat(done.headers['set-cookie'] ?? []).join('\n');
    expect(cookies).toMatch(/__Host-tdid=;[^\n]*Max-Age=0/);
    expect(cookies).toMatch(/__Host-sid=;[^\n]*Max-Age=0/);
  });
});

describe('POST /v1/me/account-deletion/code', () => {
  it("two-person leak: the deletion code goes to the session person's own number only", async () => {
    const a = await who('owner');
    const b = await who('owner');
    await call('POST', '/v1/me/account-deletion/code', a.cred);
    const mine = await seed.admin.query('SELECT mobile FROM otp.challenge WHERE send_state = $1', [
      'pending',
    ]);
    expect(mine.rows).toEqual([{ mobile: a.mobile }]);
    // the other person asking for a code never reaches a's number, and the code for a does not work for b
    const c = await readIssuedCode(a.mobile);
    const r = await call('POST', '/v1/me/account-deletion', b.cred, { code: c });
    expect(r.statusCode).toBe(422);
    expect(await rows(b.id)).toEqual([]);
    expect(await rows(a.id)).toEqual([]);
  });

  it('role: every role can ask for a deletion code; no session is 401', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/me/account-deletion/code', w.cred);
      expect(r.statusCode, role).toBe(202);
      expect(r.json(), role).toEqual({ resendAfterSeconds: 60, codeLength: OTP_LENGTH });
    }
    expect((await call('POST', '/v1/me/account-deletion/code', null)).statusCode).toBe(401);
  });
});

describe('POST /v1/me/account-deletion', () => {
  it('two-person leak: a deletion request is stored for the session person only', async () => {
    const a = await who('owner');
    const b = await who('owner');
    const c = await codeFor(a);
    // there is no way to name another person: the body is strict
    const pointed = await call('POST', '/v1/me/account-deletion', a.cred, {
      code: c,
      personId: b.id,
    });
    expect(pointed.statusCode).toBe(400);
    expect((await call('POST', '/v1/me/account-deletion', a.cred, { code: c })).statusCode).toBe(
      201,
    );
    expect(await rows(a.id)).toHaveLength(1);
    expect(await rows(b.id)).toEqual([]);
  });

  it('role: every role can request deletion with a fresh code', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await request(w, '  Closing  the shop\r\n ');
      expect(r.statusCode, `${role} ${r.body}`).toBe(201);
      const d = AccountDeletionCreated.parse(r.json()).data;
      expect(d).toMatchObject({
        status: 'requested',
        cancelling: false,
        handover: 'sending',
        reason: null,
        unseen: false,
      });
      expect(d.ref).toMatch(/^AD-[0-9A-F]{8}$/);
      const [row] = await rows(w.id);
      expect(row).toMatchObject({
        person_ref: w.ref,
        mobile_last4: w.mobile.slice(-4),
        source: 'web',
        note: 'Closing the shop',
        push_state: 'pending',
        status: 'requested',
      });
      expect(row!['firms']).toEqual([{ cardCode: await seed.cardCode(firmA), role }]);
    }
  });
});

describe('POST /v1/me/account-deletion/cancel', () => {
  it("two-person leak: cancel touches only the session person's deletion request", async () => {
    const a = await who('owner');
    const b = await who('owner');
    await request(a);
    await request(b);
    await call('POST', '/v1/me/account-deletion/cancel', a.cred);
    const [ra] = await rows(a.id);
    const [rb] = await rows(b.id);
    expect(ra!['cancel_requested_at']).toBeInstanceOf(Date);
    expect(rb!['cancel_requested_at']).toBeNull();
  });

  it('role: every role can cancel its own deletion request', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await request(w);
      const r = await call('POST', '/v1/me/account-deletion/cancel', w.cred);
      expect(r.statusCode, role).toBe(200);
      expect(AccountDeletionCreated.parse(r.json()).data, role).toMatchObject({
        status: 'requested',
        cancelling: true,
      });
      // pressing it again is the same answer, nothing more is written
      expect((await call('POST', '/v1/me/account-deletion/cancel', w.cred)).statusCode, role).toBe(
        200,
      );
      const a = await seed.admin.query(
        `SELECT count(*)::int AS n FROM audit.event WHERE actor_person_id = $1 AND action = 'account_deletion.cancel_requested'`,
        [w.id],
      );
      expect(a.rows[0].n, role).toBe(1);
    }
  });
});

describe('POST /v1/me/account-deletion/seen', () => {
  it("two-person leak: seen marks only the session person's deletion notice", async () => {
    const a = await who('owner');
    const b = await who('owner');
    for (const w of [a, b]) {
      const c = AccountDeletionCreated.parse((await request(w)).json()).data;
      await seed.sync.query(
        `UPDATE auth.deletion_request SET status = 'rejected', partner_reason = 'No' WHERE id = $1`,
        [c.id],
      );
    }
    await call('POST', '/v1/me/account-deletion/seen', a.cred);
    expect((await rows(a.id))[0]!['notice_seen_at']).toBeInstanceOf(Date);
    expect((await rows(b.id))[0]!['notice_seen_at']).toBeNull();
  });

  it('role: every role can mark its deletion notice seen', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      expect((await call('POST', '/v1/me/account-deletion/seen', w.cred)).statusCode, role).toBe(
        204,
      );
    }
    expect((await call('POST', '/v1/me/account-deletion/seen', null)).statusCode).toBe(401);
  });
});

describe('after the erase (Ruling 504 and 506)', () => {
  async function erase(w: Who) {
    // what the worker's erase leaves: a blocked tombstone with a higher version, no membership
    await seed.admin.query('DELETE FROM auth.membership WHERE person_id = $1', [w.id]);
    await seed.admin.query(
      `UPDATE auth.person SET mobile = 'erased:' || id, display_name = 'Former user',
              status = 'blocked', email = NULL, erased_at = now(), version = version + 1
        WHERE id = $1`,
      [w.id],
    );
  }

  it('every session of an erased person ends and no code or request is possible', async () => {
    const w = await who('owner');
    const other = await who('owner');
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(200);
    await erase(w);
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(401);
    expect((await call('POST', '/v1/me/account-deletion/code', w.cred)).statusCode).toBe(401);
    // nobody else is affected
    expect((await call('GET', '/v1/me', other.cred)).statusCode).toBe(200);
    // the number is free: the placeholder is not a number a login can match
    const login = new LoginDriver(app);
    expect((await login.request(w.mobile.slice(3))).statusCode).toBe(202);
    const dead = await seed.admin.query('SELECT 1 FROM otp.challenge WHERE person_id = $1', [w.id]);
    expect(dead.rowCount).toBe(0);
  });

  it('the firm still sees the orders the erased person placed, as "Former user"', async () => {
    const buyer = await who('owner');
    const colleague = await who('purchaser');
    const o = await seed.admin.query<{ id: string }>(
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
         total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
       VALUES ($1, $2, 'owner', $3, 1, 1, '100.00', 'Main', ARRAY['Shop'], false) RETURNING id`,
      [firmA, buyer.id, randomUUID().replace(/-/g, '').repeat(2)],
    );
    const before = await call('GET', '/v1/orders', colleague.cred);
    expect(before.statusCode, before.body).toBe(200);
    expect(
      (before.json() as { data: { items: { id: string; placedBy: string }[] } }).data.items.find(
        (i) => i.id === o.rows[0]!.id,
      )?.placedBy,
    ).toBe('Test');
    await erase(buyer);
    const after = await call('GET', '/v1/orders', colleague.cred);
    expect(
      (after.json() as { data: { items: { id: string; placedBy: string }[] } }).data.items.find(
        (i) => i.id === o.rows[0]!.id,
      )?.placedBy,
    ).toBe('Former user');
    await seed.admin.query('DELETE FROM dealer.order_request WHERE id = $1', [o.rows[0]!.id]);
  });
});
