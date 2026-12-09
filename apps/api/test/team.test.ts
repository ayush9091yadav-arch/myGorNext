import { ApiErrorBody, IssuesResponse, TeamResponse } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';
import type { Role } from '@mygronext/shared';

// Fixed clock 2026-11-22 11:30 IST. Every firm, person, name and number is synthetic.
const NOW = Date.parse('2026-11-22T06:00:00.000Z');
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

let app: NestFastifyApplication;
let seed: Seeder;
let firmA: string;
let firmB: string;
let clock = NOW;

function call(method: 'GET' | 'POST', url: string, cred: string, payload?: unknown) {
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
const raw = (r: { json: () => unknown }) => r.json() as Record<string, unknown>;

async function who(role: Role, firms = [firmA], kind: 'pc' | 'phone' = 'pc') {
  const p = await seed.person();
  for (const f of firms) await seed.membership(p, f, role);
  return {
    id: p,
    cred: await loginAs(app, { personId: p, firmId: firms[0]!, role, kind }),
  };
}

async function contact(
  firm: string,
  v: {
    territory?: string | null;
    buys?: string[];
    salesPerson?: string | null;
    owners?: [string | null, string | null, string | null] | null;
    syncedAt?: string;
  },
) {
  await seed.sync.query(
    `INSERT INTO dealer.team_contact (firm_id, territory, buys, sales_person, has_map,
                                      owner_it, owner_ce, owner_sda, synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (firm_id) DO UPDATE SET territory = EXCLUDED.territory, buys = EXCLUDED.buys,
       sales_person = EXCLUDED.sales_person, has_map = EXCLUDED.has_map,
       owner_it = EXCLUDED.owner_it, owner_ce = EXCLUDED.owner_ce,
       owner_sda = EXCLUDED.owner_sda, synced_at = EXCLUDED.synced_at`,
    [
      firm,
      v.territory ?? null,
      v.buys ?? [],
      v.salesPerson ?? null,
      v.owners !== null && v.owners !== undefined,
      v.owners?.[0] ?? null,
      v.owners?.[1] ?? null,
      v.owners?.[2] ?? null,
      v.syncedAt ?? '2026-11-22T05:45:00.000Z',
    ],
  );
}

beforeAll(async () => {
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clock } });
  firmA = await seed.firm();
  firmB = await seed.firm();
  await contact(firmA, {
    territory: 'Ahmedabad West',
    buys: ['IT', 'CE'],
    salesPerson: 'Ravi Patel',
    owners: ['Meera Shah', null, null],
  });
  await contact(firmB, { territory: 'Surat', buys: ['SDA'], salesPerson: 'Arjun Rao' });
});
afterAll(async () => {
  await app.close();
  await seed.close();
});
beforeEach(() => {
  clock = NOW;
});

describe('GET /v1/team', () => {
  it("two-dealer leak: the team card shows only the session firm's contacts", async () => {
    const a = await who('owner', [firmA]);
    const b = await who('owner', [firmB], 'phone');
    const ra = await call('GET', '/v1/team', a.cred);
    expect(ra.statusCode).toBe(200);
    const bodyA = TeamResponse.parse(ra.json());
    expect(bodyA.asOf).toBe('2026-11-22T05:45:00.000Z');
    expect(bodyA.data.territory).toBe('Ahmedabad West');
    expect(bodyA.data.home.map((c) => [c.categories, c.name])).toEqual([
      [['IT'], 'Meera Shah'],
      [['CE'], 'Ravi Patel'],
      [['SDA'], 'GroNext team'],
    ]);
    const textA = ra.body;
    expect(textA).not.toMatch(/Arjun|Surat/);
    const rb = await call('GET', '/v1/team', b.cred);
    const bodyB = TeamResponse.parse(rb.json());
    expect(bodyB.data.territory).toBe('Surat');
    expect(rb.body).not.toMatch(/Meera|Ravi|Ahmedabad/);
    expect(bodyB.data.byCategory.SDA.name).toBe('Arjun Rao');
    expect(bodyB.data.byCategory.IT.name).toBe('GroNext team');
    // a client-supplied firm id is ignored
    for (const q of [`?firmId=${firmB}`, `?firm=${firmB}`])
      expect((await call('GET', `/v1/team${q}`, a.cred)).body).toBe(textA);
    // only the strict keys
    expect(Object.keys(raw(ra)).sort()).toEqual(['asOf', 'data']);
    expect(Object.keys(raw(ra)['data'] as object).sort()).toEqual([
      'byCategory',
      'home',
      'territory',
    ]);
  });

  it('role: every role can read the team card', async () => {
    for (const role of ROLES) {
      const p = await who(role, [firmA]);
      const r = await call('GET', '/v1/team', p.cred);
      expect(r.statusCode, role).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
    }
    const none = await app.inject({ method: 'GET', url: '/v1/team' });
    expect(none.statusCode).toBe(401);
  });

  it('a firm with no contact, or a contact over 24 hours old, gets "GroNext team" cards only', async () => {
    const fresh = await seed.firm();
    const p = await who('viewer', [fresh]);
    const r = TeamResponse.parse((await call('GET', '/v1/team', p.cred)).json());
    expect(r.data.home.map((c) => [c.name, c.named])).toEqual([
      ['GroNext team', false],
      ['GroNext team', false],
    ]);
    expect(r.asOf).toBe(new Date(NOW).toISOString());
    await contact(fresh, {
      buys: ['IT'],
      salesPerson: 'Old Name',
      syncedAt: '2026-11-21T05:00:00.000Z',
    });
    const stale = await call('GET', '/v1/team', p.cred);
    expect(stale.statusCode).toBe(200);
    expect(stale.body).not.toMatch(/Old Name/);
  });

  it("review P1 point 17: a contact that is the dealer's own firm reads as GroNext team", async () => {
    const firm = await seed.firm();
    await seed.account(firm, {
      syncedAt: '2026-11-22T05:45:00.000Z',
      cardName: 'Synthetic Traders (Navsari)',
    });
    await contact(firm, {
      buys: ['IT', 'CE', 'SDA'],
      salesPerson: 'Synthetic Traders',
      owners: ['Synthetic Traders', 'Synthetic Sales Person', 'Synthetic Traders'],
    });
    const p = await who('viewer', [firm]);
    const r = TeamResponse.parse((await call('GET', '/v1/team', p.cred)).json());
    expect(r.data.byCategory.IT).toMatchObject({ name: 'GroNext team', named: false });
    expect(r.data.byCategory.CE).toMatchObject({ name: 'Synthetic Sales Person', named: true });
    expect(r.data.byCategory.SDA).toMatchObject({ name: 'GroNext team', named: false });
    expect(JSON.stringify(r.data)).not.toMatch(/Synthetic Traders/);
  });

  it('no phone number at all: a card names a person or GroNext team; calls go to the one GroNext number', async () => {
    const p = await who('owner', [firmA]);
    const body = (await call('GET', '/v1/team', p.cred)).body;
    expect(body.match(/\+\d{10,15}/g) ?? []).toEqual([]);
    expect(body).not.toMatch(/whatsapp|wa\.me|mobile|"line"/i);
  });
});

const post = (cred: string, payload: unknown) => call('POST', '/v1/issues', cred, payload);
const list = async (cred: string) =>
  IssuesResponse.parse((await call('GET', '/v1/issues', cred)).json()).data.items;

describe('GET /v1/issues', () => {
  it("two-dealer leak: reports list only the caller's own, in the session firm", async () => {
    const a = await who('owner', [firmA]);
    const a2 = await who('purchaser', [firmA]);
    const b = await who('owner', [firmB]);
    // the same person, two firms: each session lists its own firm's reports only
    const two = await seed.person();
    await seed.membership(two, firmA, 'viewer');
    await seed.membership(two, firmB, 'viewer');
    const twoA = await loginAs(app, { personId: two, firmId: firmA, role: 'viewer', kind: 'pc' });
    const twoB = await loginAs(app, { personId: two, firmId: firmB, role: 'viewer', kind: 'pc' });
    await post(a.cred, { type: 'delivery', text: 'Firm A owner: delivery note missing.' });
    await post(a2.cred, { type: 'other', text: 'Firm A purchaser: please call me.' });
    await post(b.cred, { type: 'login', text: 'Firm B owner cannot log in on the PC.' });
    await post(twoB, { type: 'privacy', text: 'Firm B viewer asks for a privacy copy.' });
    const la = await list(a.cred);
    expect(la.map((i) => i.text)).toEqual(['Firm A owner: delivery note missing.']);
    expect((await list(a2.cred)).map((i) => i.text)).toEqual(['Firm A purchaser: please call me.']);
    expect((await list(b.cred)).map((i) => i.text)).toEqual([
      'Firm B owner cannot log in on the PC.',
    ]);
    expect(await list(twoA)).toEqual([]);
    expect((await list(twoB)).map((i) => i.type)).toEqual(['privacy']);
    const body = (await call('GET', '/v1/issues', a.cred)).body;
    expect(body).not.toMatch(/"(push\w*|sc_name|person_id|firm_id|role|body)"/);
  });

  it('role: every role can list its reports', async () => {
    for (const role of ROLES) {
      const p = await who(role, [firmA]);
      const r = await call('GET', '/v1/issues', p.cred);
      expect(r.statusCode, role).toBe(200);
      expect(IssuesResponse.parse(r.json()).data.items).toEqual([]);
    }
    expect((await app.inject({ method: 'GET', url: '/v1/issues' })).statusCode).toBe(401);
  });
});

describe('POST /v1/issues', () => {
  it('two-dealer leak: a report is filed under the session firm and person only', async () => {
    const a = await who('accounts', [firmA, firmB]);
    // the body cannot choose the firm, the person, the status or the time
    const r = await post(a.cred, {
      type: 'ledger_mismatch',
      text: 'Opening balance differs from my books by 1,200.',
      firmId: firmB,
    });
    expect(r.statusCode).toBe(400);
    const ok = await post(a.cred, {
      type: 'ledger_mismatch',
      text: '  Opening balance differs\r\n\r\n\r\nfrom my books.\u0000 ',
    });
    expect(ok.statusCode).toBe(201);
    const issue = (ok.json() as { data: { id: string; ref: string; text: string; status: string } })
      .data;
    expect(issue).toMatchObject({
      status: 'open',
      text: 'Opening balance differs\n\nfrom my books.',
    });
    expect(issue.ref).toMatch(/^PP-[0-9A-F]{8}$/);
    const row = await seed.sync.query<{ firm_id: string; person_id: string; role: string }>(
      'SELECT firm_id, person_id, role FROM dealer.partner_issue WHERE id = $1',
      [issue.id],
    );
    expect(row.rows[0]).toEqual({ firm_id: firmA, person_id: a.id, role: 'accounts' });
  });

  it('role: every role can send a report; no session is 401', async () => {
    for (const role of ROLES) {
      const p = await who(role, [firmA], 'phone');
      const r = await post(p.cred, { type: 'other', text: `A ${role} has a question.` });
      expect(r.statusCode, role).toBe(201);
    }
    const none = await app.inject({
      method: 'POST',
      url: '/v1/issues',
      headers: { 'x-portal-csrf': '1', origin: ORIGIN },
      payload: { type: 'other', text: 'hello there everyone' },
    });
    expect(none.statusCode).toBe(401);
    // bearer (the app) works too
    const q = await seed.person();
    await seed.membership(q, firmA, 'viewer');
    const bearer = await loginAs(app, {
      personId: q,
      firmId: firmA,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    expect(
      (await post(bearer, { type: 'login', text: 'Login on the app is slow.' })).statusCode,
    ).toBe(201);
  });

  it('text rules: 10 to 1,000 characters, a known type, plain text kept as text', async () => {
    const p = await who('owner', [firmA]);
    const code = async (payload: unknown) => {
      const r = await post(p.cred, payload);
      return r.statusCode === 201 ? 201 : ApiErrorBody.parse(r.json()).error.code;
    };
    expect(await code({ type: 'other', text: 'short' })).toBe('issue_text_too_short');
    expect(await code({ type: 'other', text: 'x'.repeat(1001) })).toBe('issue_text_too_long');
    expect(await code({ type: 'scheme', text: 'hello there everyone' })).toBe('bad_request');
    expect(await code({ type: 'other' })).toBe('bad_request');
    expect(await code({ type: 'other', text: '<script>alert(1)</script> please' })).toBe(201);
    const items = await list(p.cred);
    // stored and returned as the same plain text; the UI renders it as text, never HTML
    expect(items[0]?.text).toBe('<script>alert(1)</script> please');
  });

  it('limits: 5 reports a person a day, 10 open a firm (429 issue_limit)', async () => {
    const firm = await seed.firm();
    const p = await who('owner', [firm]);
    for (let i = 0; i < 5; i++)
      expect(
        (await post(p.cred, { type: 'other', text: `Report number ${i} today` })).statusCode,
      ).toBe(201);
    const sixth = await post(p.cred, { type: 'other', text: 'Report number 6 today' });
    expect(sixth.statusCode).toBe(429);
    expect(ApiErrorBody.parse(sixth.json()).error.code).toBe('issue_limit');
    // the next IST day the person may report again, until the firm has 10 open (the day is the
    // database's: move today's reports to yesterday)
    const yesterday = `UPDATE dealer.partner_issue SET created_at = created_at - interval '1 day'
                        WHERE firm_id = $1`;
    await seed.admin.query(yesterday, [firm]);
    for (let i = 0; i < 5; i++)
      expect((await post(p.cred, { type: 'other', text: `Next day report ${i}` })).statusCode).toBe(
        201,
      );
    await seed.admin.query(yesterday, [firm]);
    const q = await who('viewer', [firm]);
    expect((await post(q.cred, { type: 'other', text: 'The eleventh open one' })).statusCode).toBe(
      429,
    );
    // a resolved report frees a place
    await seed.sync.query(
      `UPDATE dealer.partner_issue SET status = 'resolved' WHERE id = (
         SELECT id FROM dealer.partner_issue WHERE firm_id = $1 ORDER BY created_at LIMIT 1)`,
      [firm],
    );
    expect(
      (await post(q.cred, { type: 'other', text: 'Now there is room again' })).statusCode,
    ).toBe(201);
  });

  it('review 09-12 L9: other logins filling the open cap cannot block the Owner or a privacy request', async () => {
    const firm = await seed.firm();
    for (let k = 0; k < 2; k++) {
      const v = await who('viewer', [firm]);
      for (let i = 0; i < 5; i++)
        expect(
          (await post(v.cred, { type: 'other', text: `Viewer filler ${i} today` })).statusCode,
        ).toBe(201);
    }
    const third = await who('purchaser', [firm]);
    expect(
      (await post(third.cred, { type: 'other', text: 'Over the open cap now' })).statusCode,
    ).toBe(429);
    // a privacy request from anyone, and anything from the Owner, still goes through
    expect(
      (await post(third.cred, { type: 'privacy', text: 'Please delete my data now' })).statusCode,
    ).toBe(201);
    const owner = await who('owner', [firm]);
    expect(
      (await post(owner.cred, { type: 'other', text: 'The owner reports a problem' })).statusCode,
    ).toBe(201);
  });

  it('limits hold under a race: posts at the same moment never pass 5 a person or 10 a firm', async () => {
    const firm = await seed.firm();
    const p = await who('owner', [firm]);
    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        post(p.cred, { type: 'other', text: `Sent at the same moment ${i}` }),
      ),
    );
    expect(burst.filter((r) => r.statusCode === 201)).toHaveLength(5);
    expect(burst.filter((r) => r.statusCode === 429)).toHaveLength(7);
    // three people of one firm at once: the firm stops at 10 open
    const people = [];
    for (const r of ['accounts', 'purchaser', 'viewer'] as const) people.push(await who(r, [firm]));
    const second = await Promise.all(
      people.flatMap((q) =>
        Array.from({ length: 4 }, (_, i) =>
          post(q.cred, { type: 'other', text: `Another at the same moment ${i}` }),
        ),
      ),
    );
    expect(second.filter((r) => r.statusCode === 201)).toHaveLength(5);
    const n = await seed.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dealer.partner_issue WHERE firm_id = $1',
      [firm],
    );
    expect(n.rows[0]?.n).toBe(10);
  });

  it('a status from Sales Connect shows as the status and its time', async () => {
    const p = await who('owner', [firmA]);
    const r = await post(p.cred, { type: 'document_missing', text: 'CN 77 is not listed.' });
    const id = (r.json() as { data: { id: string } }).data.id;
    // An hour after the report was made: a fixed date here passed its own day (22-11-2026).
    const at = (
      await seed.sync.query<{ status_at: Date }>(
        `UPDATE dealer.partner_issue SET status = 'in_progress', status_at = created_at + interval '1 hour'
          WHERE id = $1 RETURNING status_at`,
        [id],
      )
    ).rows[0]!.status_at;
    const items = await list(p.cred);
    expect(items[0]).toMatchObject({
      status: 'in_progress',
      updatedAt: at.toISOString(),
    });
  });
});
