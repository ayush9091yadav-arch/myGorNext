import {
  LetterResponse,
  LettersResponse,
  NotificationsResponse,
  type Role,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 401: letters. Fixed clock 2026-11-23 11:30 IST. Every firm, letter and file is synthetic.
const NOW = Date.parse('2026-11-23T06:00:00.000Z');
const PDF = Buffer.from('%PDF-1.4\n% synthetic letter\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2]);

let app: NestFastifyApplication;
let seed: Seeder;
let usage: UsageEvents;
let firmA: string;
let firmB: string;
const L: Record<string, { id: string; file: string }> = {};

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

async function who(role: Role, firm: string, kind: 'pc' | 'phone' = 'pc') {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return { id: p, cred: await loginAs(app, { personId: p, firmId: firm, role, kind }) };
}

async function letter(
  key: string,
  o: {
    firms?: string[];
    all?: boolean;
    kind?: string;
    brand?: string | null;
    validTill?: string | null;
    ready?: boolean;
    bytes?: Buffer;
    type?: string;
  },
): Promise<void> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.letter (code, kind, brand_code, title, note, letter_date, valid_till,
                                published_at, audience_all, ready)
     VALUES ($1, $2, $3, $4, 'Read before 1 December.', '2026-11-20', $5, now(), $6, $7)
     RETURNING id`,
    [
      `PL-${key}`,
      o.kind ?? 'price_change',
      o.brand ?? null,
      `Letter ${key}`,
      o.validTill ?? null,
      o.all ?? false,
      o.ready ?? true,
    ],
  );
  const id = r.rows[0]!.id;
  for (const f of o.firms ?? [])
    await seed.sync.query('INSERT INTO dealer.letter_firm (letter_id, firm_id) VALUES ($1, $2)', [
      id,
      f,
    ]);
  const bytes = o.bytes ?? PDF;
  const fr = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.letter_file (letter_id, ord, sha256, name, type, bytes, content, fetched_at)
     VALUES ($1, 0, $2, $3, $4, $5, $6, now()) RETURNING id`,
    [
      id,
      key.padEnd(64, '0').replace(/[^0-9a-f]/g, 'a'),
      `Letter ${key}.pdf`,
      o.type ?? 'pdf',
      bytes.length,
      o.ready === false ? null : bytes,
    ],
  );
  L[key] = { id, file: fr.rows[0]!.id };
}

beforeAll(async () => {
  await useIsolatedDatabase('letters_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  usage = app.get(UsageEvents);
  await seed.sync.query('DELETE FROM catalogue.letter');
  await seed.sync.query('DELETE FROM catalogue.brand WHERE code = $1', ['LTB']);
  await seed.sync.query(
    `INSERT INTO catalogue.brand (code, slug, name) VALUES ('LTB', 'ltb-brand', 'Synthobrand')`,
  );
  await seed.sync.query(
    `INSERT INTO catalogue.letter_sync_state (id, synced_at, letters, notices_from)
     VALUES (true, '2026-11-23T05:30:00Z', 5, '2026-11-01T00:00:00Z')
     ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
  );
  firmA = await seed.firm();
  firmB = await seed.firm();
  await letter('a', { firms: [firmA], brand: 'LTB' });
  await letter('b', { firms: [firmB] });
  await letter('all', { all: true, kind: 'gronext_scheme' });
  await letter('old', { firms: [firmA], validTill: '2026-06-30', kind: 'policy' });
  await letter('gone', { firms: [firmA], validTill: '2025-06-30' });
  await letter('wait', { firms: [firmA], ready: false });
  await letter('img', { firms: [firmA], bytes: PNG, type: 'png', kind: 'launch' });
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.letter');
  await app.close();
  await seed.close();
});

const codesOf = (body: unknown) => LettersResponse.parse(body).data.letters.map((l) => l.id);

describe('GET /v1/letters', () => {
  it("two-dealer leak: the letters list shows only the session firm's audience", async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB, 'phone');
    const ra = await call('GET', '/v1/letters', a.cred);
    expect(ra.statusCode, ra.body).toBe(200);
    const listA = codesOf(ra.json());
    expect(listA.sort()).toEqual([L['a']!.id, L['all']!.id, L['old']!.id, L['img']!.id].sort());
    const rb = await call('GET', '/v1/letters', b.cred);
    expect(codesOf(rb.json()).sort()).toEqual([L['b']!.id, L['all']!.id].sort());
    expect(rb.body).not.toContain(L['a']!.id);
    // a client-supplied firm id is ignored
    expect(
      codesOf((await call('GET', `/v1/letters?firmId=${firmB}`, a.cred)).json()).sort(),
    ).toEqual(listA.sort());
    const body = LettersResponse.parse(ra.json());
    expect(body.asOf).toBe('2026-11-23T05:30:00.000Z');
    const card = body.data.letters.find((l) => l.id === L['a']!.id)!;
    expect(card).toMatchObject({
      brand: 'Synthobrand',
      brandCode: 'LTB',
      unread: true,
      older: false,
    });
    expect(body.data.letters.find((l) => l.id === L['old']!.id)!.older).toBe(true);
    // unread counts the current letters only (not the older one)
    expect(body.data.unread).toBe(3);
    expect(body.data.brands).toEqual([{ code: 'LTB', name: 'Synthobrand' }]);
    const kind = await call('GET', '/v1/letters?kind=gronext_scheme', a.cred);
    expect(codesOf(kind.json())).toEqual([L['all']!.id]);
    const brand = await call('GET', '/v1/letters?brand=LTB', a.cred);
    expect(codesOf(brand.json())).toEqual([L['a']!.id]);
    expect((await call('GET', '/v1/letters?kind=nope', a.cred)).statusCode).toBe(400);
  });

  it('role: only owner and purchaser can read letters', async () => {
    for (const [role, code] of [
      ['owner', 200],
      ['purchaser', 200],
      ['accounts', 403],
      ['viewer', 403],
    ] as const) {
      const w = await who(role, firmA);
      expect((await call('GET', '/v1/letters', w.cred)).statusCode, role).toBe(code);
    }
  });
});

describe('GET /v1/letters/:id', () => {
  it("two-dealer leak: firm A cannot open firm B's letter by id", async () => {
    const a = await who('purchaser', firmA);
    const r = await call('GET', `/v1/letters/${L['a']!.id}`, a.cred);
    expect(r.statusCode, r.body).toBe(200);
    const d = LetterResponse.parse(r.json()).data;
    expect(d.note).toBe('Read before 1 December.');
    expect(d.files).toEqual([
      { id: L['a']!.file, name: 'Letter a.pdf', type: 'pdf', bytes: PDF.length },
    ]);
    for (const id of [L['b']!.id, L['wait']!.id, L['gone']!.id, 'not-a-uuid'])
      expect((await call('GET', `/v1/letters/${id}`, a.cred)).statusCode, id).toBe(404);
    // opened: read for this person, still unread for another
    const list = LettersResponse.parse((await call('GET', '/v1/letters', a.cred)).json());
    expect(list.data.letters.find((l) => l.id === L['a']!.id)!.unread).toBe(false);
    const other = await who('owner', firmA);
    const list2 = LettersResponse.parse((await call('GET', '/v1/letters', other.cred)).json());
    expect(list2.data.letters.find((l) => l.id === L['a']!.id)!.unread).toBe(true);
  });

  it('role: viewer and accounts cannot open a letter', async () => {
    for (const role of ['viewer', 'accounts'] as const) {
      const w = await who(role, firmA);
      expect((await call('GET', `/v1/letters/${L['a']!.id}`, w.cred)).statusCode).toBe(403);
    }
  });
});

describe('GET /v1/letters/:id/files/:fileId', () => {
  it("two-dealer leak: firm A cannot fetch firm B's letter file by id", async () => {
    const a = await who('owner', firmA);
    const view = await call('GET', `/v1/letters/${L['a']!.id}/files/${L['a']!.file}`, a.cred);
    expect(view.statusCode).toBe(200);
    expect(view.rawPayload.equals(PDF)).toBe(true);
    expect(view.headers['content-type']).toBe('application/pdf');
    expect(view.headers['x-content-type-options']).toBe('nosniff');
    expect(view.headers['content-disposition']).toBe('inline; filename="Letter a.pdf"');
    expect(view.headers['cache-control']).toBe('no-store');
    expect(view.headers['content-security-policy']).toBe("frame-ancestors 'self'");
    expect(view.headers['x-frame-options']).toBe('SAMEORIGIN');
    const img = await call('GET', `/v1/letters/${L['img']!.id}/files/${L['img']!.file}`, a.cred);
    expect(img.headers['content-type']).toBe('image/png');
    for (const [l, f] of [
      [L['b']!.id, L['b']!.file],
      [L['a']!.id, L['b']!.file],
      [L['b']!.id, L['a']!.file],
      [L['wait']!.id, L['wait']!.file],
    ])
      expect((await call('GET', `/v1/letters/${l}/files/${f}`, a.cred)).statusCode).toBe(404);
    expect(
      (await call('GET', `/v1/letters/${L['a']!.id}/files/${L['a']!.file}?as=x`, a.cred))
        .statusCode,
    ).toBe(400);
  });

  it('role: only owner and purchaser can fetch a letter file; a download is a usage event', async () => {
    const v = await who('viewer', firmA);
    expect(
      (await call('GET', `/v1/letters/${L['a']!.id}/files/${L['a']!.file}`, v.cred)).statusCode,
    ).toBe(403);
    const p = await who('purchaser', firmA, 'phone');
    const dl = await call(
      'GET',
      `/v1/letters/${L['a']!.id}/files/${L['a']!.file}?as=download`,
      p.cred,
    );
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toBe('attachment; filename="Letter a.pdf"');
    await usage.flush();
    const ev = await seed.admin.query<{ kind: string; subject_id: string; props: unknown }>(
      `SELECT kind, subject_id, props FROM analytics.event WHERE person_id = $1`,
      [p.id],
    );
    expect(ev.rows).toEqual([
      { kind: 'letter_download', subject_id: L['a']!.id, props: { type: 'pdf' } },
    ]);
  });
});

describe('letters in the notification centre and usage events', () => {
  it('a letter notice opens the letter, and only while the letter is there', async () => {
    const a = await who('owner', firmA);
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, created_at)
       VALUES ($1, 'letter', 'letter:PL-a', 'PL-a', 'Letter a', now()),
              ($1, 'letter', 'letter:PL-wait', 'PL-wait', 'Letter wait', now())`,
      [firmA],
    );
    const r = NotificationsResponse.parse((await call('GET', '/v1/notifications', a.cred)).json());
    const letters = r.data.items.filter((n) => n.kind === 'letter');
    expect(letters.map((n) => n.link)).toEqual([{ page: 'letter', id: L['a']!.id }]);
    expect(letters[0]!.title).toBe('New letter from GroNext');
    const acc = await who('accounts', firmA);
    const ra = NotificationsResponse.parse(
      (await call('GET', '/v1/notifications', acc.cred)).json(),
    );
    expect(ra.data.items.some((n) => n.kind === 'letter')).toBe(false);
  });

  it("letter_view is recorded for the firm's own letters only", async () => {
    const a = await who('owner', firmA);
    const r = await call('POST', '/v1/events', a.cred, {
      events: [
        { kind: 'letter_view', subjectId: L['a']!.id },
        { kind: 'letter_view', subjectId: L['b']!.id },
      ],
    });
    expect(r.statusCode).toBe(204);
    await usage.flush();
    const ev = await seed.admin.query<{ subject_id: string }>(
      `SELECT subject_id FROM analytics.event WHERE person_id = $1 AND kind = 'letter_view'`,
      [a.id],
    );
    expect(ev.rows).toEqual([{ subject_id: L['a']!.id }]);
    const v = await who('viewer', firmA);
    await call('POST', '/v1/events', v.cred, {
      events: [{ kind: 'letter_view', subjectId: L['a']!.id }],
    });
    await usage.flush();
    const none = await seed.admin.query(`SELECT 1 FROM analytics.event WHERE person_id = $1`, [
      v.id,
    ]);
    expect(none.rowCount).toBe(0);
  });
});
