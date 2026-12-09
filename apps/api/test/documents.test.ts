import { randomUUID } from 'node:crypto';
import { ApiErrorBody, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DOWNLOADS_PER_FIRM_DAY,
  DOWNLOADS_PER_PERSON_HOUR,
  downloadKeys,
} from '../src/account/download-limit.js';
import { Infra } from '../src/infra.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Every fixture is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF_A = '2026-11-20T05:45:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PDF_A = Buffer.from('%PDF-1.4 synthetic firm A invoice');
const PDF_B = Buffer.from('%PDF-1.4 synthetic firm B invoice');

const rawBody = (res: { json: () => unknown }): Record<string, unknown> =>
  res.json() as Record<string, unknown>;

interface Doc {
  code: 'IN' | 'CN' | 'GR';
  number: string;
  date: string;
  total: string;
  dueOn?: string | null;
  cancelled?: boolean;
  pdf?: boolean;
}

const DOCS_A: Doc[] = [
  {
    code: 'IN',
    number: 'IN-2001',
    date: '2026-11-18',
    total: '1180.00',
    dueOn: '2026-12-18',
    pdf: true,
  },
  { code: 'IN', number: 'IN-2002', date: '2026-11-18', total: '59.00', dueOn: '2026-12-18' },
  { code: 'CN', number: 'CN-301', date: '2026-11-10', total: '236.50', pdf: true },
  { code: 'GR', number: 'GR-41', date: '2026-10-02', total: '100.00', cancelled: true },
  {
    code: 'IN',
    number: 'IN-1999',
    date: '2026-09-15',
    total: '5000.00',
    dueOn: '2026-10-15',
    pdf: true,
  },
];

describe('documents', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  const idsA = new Map<string, string>();
  let idB: string;

  const get = (cred: string, url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
  const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
  };
  const sessionWithPerson = async (firmId: string, role: Role = 'owner') => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return { personId: p, cred: await loginAs(app, { personId: p, firmId, role, kind: 'pc' }) };
  };
  const seedDocs = async (
    firmId: string,
    docs: Doc[],
    bytes: Buffer,
    into?: Map<string, string>,
  ) => {
    for (const d of docs) {
      const id = await seed.document(firmId, d);
      into?.set(d.number, id);
      if (d.pdf === true) await seed.documentPdf(id, firmId, bytes);
    }
  };
  const numbers = (body: Record<string, unknown>): string[] =>
    ((body['data'] as { items: { number: string }[] }).items ?? []).map((i) => i.number);

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    await seed.account(firmA, { syncedAt: ASOF_A });
    await seed.account(firmB, { syncedAt: ASOF_A });
    await seedDocs(firmA, DOCS_A, PDF_A, idsA);
    idB = await seed.document(firmB, {
      code: 'IN',
      number: 'IN-B900',
      date: '2026-11-19',
      total: '77777.77',
    });
    await seed.documentPdf(idB, firmB, PDF_B);
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  describe('GET /v1/documents', () => {
    it('two-dealer leak: documents never list firm B', async () => {
      const res = await get(await session(firmA), '/v1/documents');
      expect(res.statusCode).toBe(200);
      // Raw body: a zod parse could strip an extra (leaked) key.
      expect(rawBody(res)).toEqual({
        data: {
          items: [
            {
              id: idsA.get('IN-2002'),
              code: 'IN',
              number: 'IN-2002',
              date: '2026-11-18',
              dueOn: '2026-12-18',
              total: '59.00',
              cancelled: false,
              pdf: false,
              status: 'paid',
              preview: null,
            },
            {
              id: idsA.get('IN-2001'),
              code: 'IN',
              number: 'IN-2001',
              date: '2026-11-18',
              dueOn: '2026-12-18',
              total: '1180.00',
              cancelled: false,
              pdf: true,
              status: 'paid',
              preview: null,
            },
            {
              id: idsA.get('CN-301'),
              code: 'CN',
              number: 'CN-301',
              date: '2026-11-10',
              dueOn: null,
              total: '236.50',
              cancelled: false,
              pdf: true,
              status: 'credit',
              preview: null,
            },
            {
              id: idsA.get('GR-41'),
              code: 'GR',
              number: 'GR-41',
              date: '2026-10-02',
              dueOn: null,
              total: '100.00',
              cancelled: true,
              pdf: false,
              status: 'cancelled',
              preview: null,
            },
            {
              id: idsA.get('IN-1999'),
              code: 'IN',
              number: 'IN-1999',
              date: '2026-09-15',
              dueOn: '2026-10-15',
              total: '5000.00',
              cancelled: false,
              pdf: true,
              status: 'paid',
              preview: null,
            },
          ],
          nextCursor: null,
        },
        asOf: ASOF_A,
      });
      expect(res.body).not.toContain('IN-B900');
      expect(res.body).not.toContain(idB);
      // firm B sees only its own; a client firm id is ignored
      const b = rawBody(await get(await session(firmB), `/v1/documents?firmId=${firmA}`));
      expect(numbers(b)).toEqual(['IN-B900']);
    });

    it('role: every role can list documents; owner, accounts and purchaser can download', async () => {
      for (const role of ROLES) {
        const s = await session(firmA, role);
        const list = await get(s, '/v1/documents');
        expect(list.statusCode, role).toBe(200);
        expect(numbers(rawBody(list)), role).toHaveLength(DOCS_A.length);
        const pdf = await get(s, `/v1/documents/${idsA.get('CN-301') ?? ''}/pdf`);
        expect(pdf.statusCode, role).toBe(role === 'viewer' ? 403 : 200);
        if (role !== 'viewer') {
          expect(pdf.headers['content-type'], role).toBe('application/pdf');
          expect(pdf.headers['content-disposition'], role).toBe(
            'attachment; filename="CN-CN-301.pdf"',
          );
          expect(pdf.headers['cache-control'], role).toBe('no-store');
          expect(pdf.rawPayload.equals(PDF_A), role).toBe(true);
        }
      }
    });

    it('documents filter by type, range and number', async () => {
      const s = await session(firmA, 'purchaser');
      const q = async (query: string) => numbers(rawBody(await get(s, `/v1/documents?${query}`)));
      expect(await q('type=IN')).toEqual(['IN-2002', 'IN-2001', 'IN-1999']);
      expect(await q('type=CN')).toEqual(['CN-301']);
      expect(await q('type=GR')).toEqual(['GR-41']);
      expect(await q('from=2026-10-02&to=2026-11-10')).toEqual(['CN-301', 'GR-41']);
      expect(await q('from=2026-11-11')).toEqual(['IN-2002', 'IN-2001']);
      expect(await q('to=2026-10-01')).toEqual(['IN-1999']);
      expect(await q('q=IN-20')).toEqual(['IN-2002', 'IN-2001']);
      expect(await q('q=in-2001')).toEqual(['IN-2001']);
      // prefix only, never a substring match
      expect(await q('q=2001')).toEqual([]);
      expect(await q('type=IN&from=2026-11-01&q=IN-2001')).toEqual(['IN-2001']);
      for (const bad of [
        'type=RCT',
        'from=2026-13-01',
        'from=2026-11-10&to=2026-11-01',
        'q=IN%25',
        'q=IN_1',
        `q=${'1'.repeat(21)}`,
        'type=IN&type=CN',
        'cursor=not-a-cursor',
        `cursor=${Buffer.from(JSON.stringify({ d: 'x', n: 'IN', id: 'y' })).toString('base64url')}`,
      ]) {
        const res = await get(s, `/v1/documents?${bad}`);
        expect(res.statusCode, bad).toBe(400);
        expect(ApiErrorBody.parse(res.json()).error.code, bad).toMatch(
          /^bad_(query|range|cursor)$/,
        );
      }
    });

    it('a cursor with a NUL or control character is 400 bad_cursor, never a 500', async () => {
      const s = await session(firmA);
      const id = randomUUID();
      for (const n of [
        '\u0000',
        'IN\u0000-1',
        'IN\n1',
        'IN\u001f1',
        'IN 1',
        `IN${'1'.repeat(40)}`,
      ]) {
        const raw = Buffer.from(JSON.stringify({ d: '2026-11-18', n, id })).toString('base64url');
        const res = await get(s, `/v1/documents?cursor=${raw}`);
        expect(res.statusCode, JSON.stringify(n)).toBe(400);
        expect(ApiErrorBody.parse(res.json()).error.code, JSON.stringify(n)).toBe('bad_cursor');
      }
      // a number in the documents' own alphabet still pages
      const ok = Buffer.from(JSON.stringify({ d: '2026-11-18', n: 'IN/26-1_A', id })).toString(
        'base64url',
      );
      expect((await get(s, `/v1/documents?cursor=${ok}`)).statusCode).toBe(200);
    });

    it('a document dated before DATA_START is never listed and its PDF is 404', async () => {
      const firm = await seed.firm();
      await seed.account(firm, { syncedAt: ASOF_A });
      const old = await seed.document(firm, {
        code: 'IN',
        number: 'IN-OLD',
        date: '2026-03-31',
        total: '5.00',
      });
      await seed.documentPdf(old, firm, PDF_A);
      const keep = await seed.document(firm, {
        code: 'IN',
        number: 'IN-NEW',
        date: '2026-04-01',
        total: '6.00',
      });
      await seed.documentPdf(keep, firm, PDF_A);
      const s = await session(firm);
      for (const q of [
        '',
        '?from=2020-01-01',
        '?q=IN-OLD',
        '?type=IN&from=2026-01-01&to=2026-12-31',
      ]) {
        const res = await get(s, `/v1/documents${q}`);
        expect(res.statusCode, q).toBe(200);
        expect(res.body, q).not.toContain('IN-OLD');
        expect(res.body, q).not.toContain('2026-03-31');
      }
      expect((await get(s, '/v1/documents')).body).toContain('IN-NEW');
      expect((await get(s, `/v1/documents/${old}/pdf`)).statusCode).toBe(404);
      expect((await get(s, `/v1/documents/${keep}/pdf`)).statusCode).toBe(200);
    });

    it('documents never expose SAP keys', async () => {
      const res = await get(await session(firmA), '/v1/documents');
      for (const key of ['doc_entry', 'docEntry', 'sap_type', 'sapType', 'transId', 'TransId'])
        expect(res.body).not.toContain(key);
      const items = (rawBody(res)['data'] as { items: Record<string, unknown>[] }).items;
      for (const i of items)
        expect(Object.keys(i).sort()).toEqual(
          [
            'cancelled',
            'code',
            'date',
            'dueOn',
            'id',
            'number',
            'pdf',
            'preview',
            'status',
            'total',
          ].sort(),
        );
    });

    it('cursor pages without repeats', async () => {
      const firm = await seed.firm();
      await seed.account(firm, { syncedAt: ASOF_A });
      // 120 documents over 30 days, four per day: ties on date are ordered by number
      const docs: Doc[] = [];
      for (let i = 0; i < 120; i++) {
        const day = String(1 + Math.floor(i / 4)).padStart(2, '0');
        docs.push({
          code: i % 3 === 0 ? 'CN' : 'IN',
          number: `${i % 3 === 0 ? 'CN' : 'IN'}-${String(1000 + i)}`,
          date: `2026-09-${day}`,
          total: '10.00',
        });
      }
      await seedDocs(firm, docs, PDF_A);
      const s = await session(firm, 'viewer');
      const seen: string[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 5; page++) {
        const url: string =
          cursor === null ? '/v1/documents' : `/v1/documents?cursor=${encodeURIComponent(cursor)}`;
        const body = rawBody(await get(s, url));
        const data = body['data'] as { items: { number: string }[]; nextCursor: string | null };
        sizes.push(data.items.length);
        seen.push(...data.items.map((i) => i.number));
        cursor = data.nextCursor;
        if (cursor === null) break;
        // opaque: base64url, carries no SAP key and no firm id
        expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(Buffer.from(cursor, 'base64url').toString()).not.toContain(firm);
      }
      expect(sizes).toEqual([50, 50, 20]);
      expect(new Set(seen).size).toBe(120);
      const expected = [...docs]
        .sort((x, y) =>
          x.date === y.date ? (x.number < y.number ? 1 : -1) : x.date < y.date ? 1 : -1,
        )
        .map((d) => d.number);
      expect(seen).toEqual(expected);
      // filters keep applying across pages
      const first = rawBody(await get(s, '/v1/documents?type=CN'))['data'] as {
        items: unknown[];
        nextCursor: string | null;
      };
      expect(first.items).toHaveLength(40);
      expect(first.nextCursor).toBeNull();
    });

    it('stale or unsynced data hides documents and PDFs', async () => {
      const stale = await seed.firm();
      await seed.account(stale, { syncedAt: new Date(NOW - 25 * 3_600_000).toISOString() });
      const id = await seed.document(stale, {
        code: 'IN',
        number: 'IN-55',
        date: '2026-11-01',
        total: '1.00',
      });
      await seed.documentPdf(id, stale, PDF_A);
      const s = await session(stale);
      for (const url of ['/v1/documents', `/v1/documents/${id}/pdf`]) {
        const res = await get(s, url);
        expect(res.statusCode, url).toBe(503);
        expect(ApiErrorBody.parse(res.json()).error.code, url).toBe('data_stale');
        expect(res.body, url).not.toContain('IN-55');
      }
      const never = await seed.firm();
      const n = await session(never);
      const res = await get(n, '/v1/documents');
      expect(res.statusCode).toBe(404);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('not_synced');
    });
  });

  describe('GET /v1/documents/:id/pdf', () => {
    it("two-dealer leak: firm A cannot fetch firm B's PDF by id", async () => {
      const a = await session(firmA);
      const foreign = await get(a, `/v1/documents/${idB}/pdf`);
      const missing = await get(a, `/v1/documents/${randomUUID()}/pdf`);
      const noPdf = await get(a, `/v1/documents/${idsA.get('IN-2002') ?? ''}/pdf`);
      const notUuid = await get(a, '/v1/documents/12345/pdf');
      for (const res of [foreign, missing, noPdf, notUuid]) {
        expect(res.statusCode).toBe(404);
        expect(res.headers['content-type']).toMatch(/^application\/json/);
        const err = ApiErrorBody.parse(res.json()).error;
        expect({ code: err.code, message: err.message, details: err.details }).toEqual({
          code: 'not_found',
          message: 'Document not found',
          details: undefined,
        });
        expect(Object.keys(err).sort()).toEqual(['code', 'message', 'requestId']);
        expect(res.body).not.toContain('synthetic');
      }
      // the same session gets its own PDF
      const own = await get(a, `/v1/documents/${idsA.get('IN-2001') ?? ''}/pdf`);
      expect(own.statusCode).toBe(200);
      expect(own.rawPayload.equals(PDF_A)).toBe(true);
    });

    it('a download is one usage event (Ruling 398): the document and its type only', async () => {
      const { personId, cred } = await sessionWithPerson(firmA, 'accounts');
      const id = idsA.get('IN-2001') ?? '';
      expect((await get(cred, `/v1/documents/${id}`)).statusCode).toBe(200);
      expect((await get(cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(200);
      expect((await get(cred, `/v1/documents/${idB}/pdf`)).statusCode).toBe(404);
      await app.get(UsageEvents).flush();
      const r = await seed.admin.query(
        `SELECT firm_id, kind, subject_type, subject_id, props FROM analytics.event
          WHERE person_id = $1`,
        [personId],
      );
      // the detail read is not a view (the screen sends that); a refused download records nothing
      expect(r.rows).toEqual([
        {
          firm_id: firmA,
          kind: 'document_download',
          subject_type: 'document',
          subject_id: id,
          props: { doc: 'IN' },
        },
      ]);
    });

    it('Ruling 401: as=view shows the PDF on the page (framed by the portal only), no download event', async () => {
      const { personId, cred } = await sessionWithPerson(firmA, 'owner');
      const id = idsA.get('IN-2001') ?? '';
      const view = await get(cred, `/v1/documents/${id}/pdf?as=view`);
      expect(view.statusCode).toBe(200);
      expect(view.rawPayload.equals(PDF_A)).toBe(true);
      expect(view.headers['content-disposition']).toMatch(/^inline; filename="IN-/);
      // The viewer frames this without an iframe sandbox (Chrome will not render a PDF in one),
      // so the type is exact and the browser may not sniff it into anything else.
      expect(view.headers['content-type']).toBe('application/pdf');
      expect(view.headers['x-content-type-options']).toBe('nosniff');
      expect(view.headers['content-security-policy']).toBe("frame-ancestors 'self'");
      expect(view.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(view.headers['cache-control']).toBe('no-store');
      // the default and every other answer stay a download, never framed
      const dl = await get(cred, `/v1/documents/${id}/pdf`);
      expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
      expect(dl.headers['x-frame-options']).toBe('DENY');
      expect(String(dl.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
      expect((await get(cred, `/v1/documents/${id}/pdf?as=x`)).statusCode).toBe(400);
      expect((await get(cred, `/v1/documents/${idB}/pdf?as=view`)).statusCode).toBe(404);
      await app.get(UsageEvents).flush();
      const r = await seed.admin.query(
        `SELECT kind FROM analytics.event WHERE person_id = $1 ORDER BY occurred_at`,
        [personId],
      );
      expect(r.rows).toEqual([{ kind: 'document_download' }]);
    });

    it('role: viewer lists documents but cannot download a PDF', async () => {
      const v = await session(firmA, 'viewer');
      expect((await get(v, '/v1/documents')).statusCode).toBe(200);
      const res = await get(v, `/v1/documents/${idsA.get('IN-2001') ?? ''}/pdf`);
      expect(res.statusCode).toBe(403);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('forbidden');
      expect(res.rawPayload.includes(PDF_A)).toBe(false);
    });

    it('download limit per person per hour', async () => {
      const { cred } = await sessionWithPerson(firmA, 'accounts');
      const firmKey = downloadKeys(randomUUID(), firmA, NOW).firm;
      const firmBefore = Number((await app.get(Infra).redis.get(firmKey)) ?? 0);
      const url = `/v1/documents/${idsA.get('IN-1999') ?? ''}/pdf`;
      for (let i = 1; i <= DOWNLOADS_PER_PERSON_HOUR; i++)
        expect((await get(cred, url)).statusCode, `download ${i}`).toBe(200);
      const res = await get(cred, url);
      expect(res.statusCode).toBe(429);
      const err = ApiErrorBody.parse(res.json()).error;
      expect(err.code).toBe('rate_limited');
      expect(err.details?.retryAfterSeconds).toBeGreaterThan(0);
      expect(res.rawPayload.includes(PDF_A)).toBe(false);
      // another person of the same firm still downloads
      expect((await get(await session(firmA), url)).statusCode).toBe(200);
      // a refused attempt does not use up the firm's daily budget
      const firmAfter = Number(await app.get(Infra).redis.get(firmKey));
      expect(firmAfter - firmBefore).toBe(DOWNLOADS_PER_PERSON_HOUR + 1);
    });

    it('download limit per firm per day', async () => {
      const firm = await seed.firm();
      await seed.account(firm, { syncedAt: ASOF_A });
      const id = await seed.document(firm, {
        code: 'IN',
        number: 'IN-7',
        date: '2026-11-01',
        total: '1.00',
      });
      await seed.documentPdf(id, firm, PDF_A);
      const { personId, cred } = await sessionWithPerson(firm);
      const keys = downloadKeys(personId, firm, NOW);
      await app.get(Infra).redis.set(keys.firm, String(DOWNLOADS_PER_FIRM_DAY - 1), 'EX', 3600);
      expect((await get(cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(200);
      const res = await get(await session(firm, 'purchaser'), `/v1/documents/${id}/pdf`);
      expect(res.statusCode).toBe(429);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('rate_limited');
    });

    it('a refused download raises one severity-2 alert per window, ids only', async () => {
      const alerts = (personId: string, firmId: string) =>
        seed.admin.query<{ severity: number; detail: Record<string, unknown> }>(
          `SELECT severity, detail FROM audit.alert
            WHERE code = 'download_limit' AND detail->>'personId' = $1 AND detail->>'firmId' = $2`,
          [personId, firmId],
        );
      // person scope
      const firm = await seed.firm();
      await seed.account(firm, { syncedAt: ASOF_A });
      const id = await seed.document(firm, {
        code: 'IN',
        number: 'IN-8',
        date: '2026-11-01',
        total: '1.00',
      });
      await seed.documentPdf(id, firm, PDF_A);
      const p = await sessionWithPerson(firm, 'accounts');
      const keys = downloadKeys(p.personId, firm, NOW);
      await app.get(Infra).redis.set(keys.person, String(DOWNLOADS_PER_PERSON_HOUR), 'EX', 3600);
      for (let i = 0; i < 3; i++)
        expect((await get(p.cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(429);
      const a = await alerts(p.personId, firm);
      expect(a.rows).toHaveLength(1);
      expect(a.rows[0]?.severity).toBe(2);
      expect(a.rows[0]?.detail).toEqual({ personId: p.personId, firmId: firm, scope: 'person' });
      // firm scope: another person of the same firm, refused by the firm's daily budget
      const q = await sessionWithPerson(firm, 'owner');
      await app.get(Infra).redis.set(keys.firm, String(DOWNLOADS_PER_FIRM_DAY), 'EX', 3600);
      for (let i = 0; i < 2; i++)
        expect((await get(q.cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(429);
      const b = await alerts(q.personId, firm);
      expect(b.rows).toHaveLength(1);
      expect(b.rows[0]?.detail).toEqual({ personId: q.personId, firmId: firm, scope: 'firm' });
      // a third person refused by the same firm budget: the firm alert is already raised
      const r = await sessionWithPerson(firm, 'owner');
      expect((await get(r.cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(429);
      expect((await alerts(r.personId, firm)).rows).toHaveLength(0);
    });

    it('pdf download is audited', async () => {
      const { personId, cred } = await sessionWithPerson(firmA, 'purchaser');
      const id = idsA.get('IN-2001') ?? '';
      expect((await get(cred, `/v1/documents/${id}/pdf`)).statusCode).toBe(200);
      // a refused download is not audited as one
      expect((await get(cred, `/v1/documents/${idB}/pdf`)).statusCode).toBe(404);
      const r = await seed.admin.query<{ firm_id: string; detail: Record<string, unknown> }>(
        `SELECT firm_id, detail FROM audit.event WHERE actor_person_id = $1 AND action = 'document.pdf'`,
        [personId],
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]?.firm_id).toBe(firmA);
      expect(r.rows[0]?.detail['document_id']).toBe(id);
      expect(JSON.stringify(r.rows[0]?.detail)).not.toContain('IN-2001');
    });

    it('review 09-12 M4: the detail JSON spends the same budget and is audited', async () => {
      const { personId, cred } = await sessionWithPerson(firmA, 'accounts');
      const id = idsA.get('IN-2001') ?? '';
      expect((await get(cred, `/v1/documents/${id}`)).statusCode).toBe(200);
      const r = await seed.admin.query<{ firm_id: string; detail: Record<string, unknown> }>(
        `SELECT firm_id, detail FROM audit.event WHERE actor_person_id = $1 AND action = 'document.view'`,
        [personId],
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]?.detail['document_id']).toBe(id);
      // a full person budget refuses the detail like the PDF, and a refused read is not audited
      const keys = downloadKeys(personId, firmA, NOW);
      await app.get(Infra).redis.set(keys.person, String(DOWNLOADS_PER_PERSON_HOUR), 'EX', 3600);
      const refused = await get(cred, `/v1/documents/${id}`);
      expect([
        refused.statusCode,
        (refused.json() as { error: { code: string } }).error.code,
      ]).toEqual([429, 'rate_limited']);
      expect(
        (
          await seed.admin.query(
            `SELECT 1 FROM audit.event WHERE actor_person_id = $1 AND action = 'document.view'`,
            [personId],
          )
        ).rowCount,
      ).toBe(1);
    });
  });
  describe('document status (decision 90)', () => {
    let firmC: string;
    const statusOf = (body: Record<string, unknown>): Record<string, string> =>
      Object.fromEntries(
        (body['data'] as { items: { code: string; number: string; status: string }[] }).items.map(
          (i) => [`${i.code} ${i.number}`, i.status],
        ),
      );
    beforeAll(async () => {
      firmC = await seed.firm();
      await seed.account(firmC, { syncedAt: ASOF_A });
      const docs: Doc[] = [
        { code: 'IN', number: 'S-PAID', date: '2026-10-01', total: '100.00', dueOn: '2026-10-31' },
        { code: 'IN', number: 'S-PART', date: '2026-11-01', total: '100.00', dueOn: '2026-12-01' },
        { code: 'IN', number: 'S-DUE', date: '2026-11-10', total: '100.00', dueOn: '2026-12-10' },
        { code: 'IN', number: 'S-LATE', date: '2026-10-05', total: '100.00', dueOn: '2026-11-04' },
        { code: 'IN', number: 'S-TODAY', date: '2026-10-21', total: '100.00', dueOn: '2026-11-20' },
        { code: 'CN', number: 'S-PART', date: '2026-11-02', total: '40.00' },
        { code: 'IN', number: 'S-VOID', date: '2026-11-03', total: '100.00', cancelled: true },
      ];
      await seedDocs(firmC, docs, PDF_A);
      await seed.openItems(firmC, [
        {
          code: 'IN',
          number: 'S-PART',
          postedOn: '2026-11-01',
          dueOn: '2026-12-01',
          amount: '100.00',
          open: '60.00',
        },
        {
          code: 'IN',
          number: 'S-DUE',
          postedOn: '2026-11-10',
          dueOn: '2026-12-10',
          open: '100.00',
        },
        {
          code: 'IN',
          number: 'S-LATE',
          postedOn: '2026-10-05',
          dueOn: '2026-11-04',
          open: '100.00',
        },
        {
          code: 'IN',
          number: 'S-TODAY',
          postedOn: '2026-10-21',
          dueOn: '2026-11-20',
          open: '100.00',
        },
        // a credit note open under the same number must not touch the invoice's status
        { code: 'CN', number: 'S-PAID', postedOn: '2026-11-02', open: '-40.00' },
      ]);
    });

    it('each invoice carries paid, part paid, due or overdue; never its open amount', async () => {
      const res = await get(await session(firmC, 'viewer'), '/v1/documents');
      expect(res.statusCode).toBe(200);
      expect(statusOf(rawBody(res))).toEqual({
        'IN S-PAID': 'paid',
        'IN S-PART': 'part_paid',
        'CN S-PART': 'credit',
        'IN S-DUE': 'due',
        'IN S-LATE': 'overdue',
        'IN S-TODAY': 'overdue',
        'IN S-VOID': 'cancelled',
      });
      const part = (
        rawBody(res)['data'] as { items: { code: string; number: string; status: string }[] }
      ).items.find((i) => i.code === 'IN' && i.number === 'S-PART');
      expect(part?.status).toBe('part_paid');
      expect(res.body).not.toContain('60.00');
    });

    it('the list narrows by status; an unknown status is 400 bad_query', async () => {
      const s = await session(firmC);
      const q = async (status: string) =>
        numbers(rawBody(await get(s, `/v1/documents?status=${status}`)));
      expect(await q('paid')).toEqual(['S-PAID']);
      expect(await q('part_paid')).toEqual(['S-PART']);
      expect(await q('due')).toEqual(['S-DUE']);
      expect(await q('overdue')).toEqual(['S-TODAY', 'S-LATE']);
      for (const bad of ['credit', 'cancelled', 'open', 'paid&status=due']) {
        const res = await get(s, `/v1/documents?status=${bad}`);
        expect(res.statusCode, bad).toBe(400);
      }
    });
  });

  describe('GET /v1/documents/summary', () => {
    it('two-dealer leak: documents summary counts only the session firm', async () => {
      const url = '/v1/documents/summary?from=2026-04-01&to=2026-11-20';
      const res = await get(await session(firmA), `${url}&firmId=${firmB}`);
      expect(res.statusCode).toBe(200);
      expect(rawBody(res)).toEqual({
        data: {
          from: '2026-04-01',
          to: '2026-11-20',
          byType: {
            IN: { count: 3, total: '6239.00' },
            CN: { count: 1, total: '236.50' },
            GR: { count: 0, total: '0.00' },
          },
          byStatus: { paid: 3, part_paid: 0, due: 0, overdue: 0, credit: 1, cancelled: 1 },
        },
        asOf: ASOF_A,
      });
      expect(res.body).not.toContain('77777.77');
      const b = rawBody(await get(await session(firmB), url));
      expect((b['data'] as { byType: { IN: { count: number } } }).byType.IN.count).toBe(1);
    });

    it('role: every role can read the documents summary', async () => {
      for (const role of ROLES) {
        const res = await get(
          await session(firmA, role),
          '/v1/documents/summary?from=2026-11-01&to=2026-11-20',
        );
        expect(res.statusCode, role).toBe(200);
        const d = rawBody(res)['data'] as { byType: { IN: { count: number } } };
        expect(d.byType.IN.count, role).toBe(2);
      }
    });

    it('the summary needs a valid period and never starts before DATA_START', async () => {
      const s = await session(firmA);
      for (const bad of [
        '',
        '?from=2026-11-01',
        '?from=x&to=2026-11-20',
        '?from=2026-11-20&to=2026-11-01',
      ]) {
        const res = await get(s, `/v1/documents/summary${bad}`);
        expect(res.statusCode, bad).toBe(400);
      }
      const res = await get(s, '/v1/documents/summary?from=2025-01-01&to=2026-11-20');
      expect((rawBody(res)['data'] as { from: string }).from).toBe('2026-04-01');
    });
  });
});
