import { randomUUID } from 'node:crypto';
import {
  NotificationsResponse,
  ORDER_ISSUE_PHOTO_MAX_BYTES,
  OrderIssueCreatedResponse,
  OrderIssuesResponse,
  type Role,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reencodeIssuePhoto, withPhotoSlot } from '../src/orders/issue-photo.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// The photo decoder, watched: refusals must come before any decoding (security review 30-11).
vi.mock('../src/orders/issue-photo.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/orders/issue-photo.js')>();
  return { ...real, reencodeIssuePhoto: vi.fn(real.reencodeIssuePhoto) };
});
const decoded = vi.mocked(reencodeIssuePhoto);

// "Help with this order" (Ruling 405). Every firm, person and order is synthetic.
let app: NestFastifyApplication;
let seed: Seeder;
let firmA: string;
let firmB: string;
let usage: UsageEvents;
type Who = { id: string; cred: string };

// Real pictures (the API decodes and writes every photo again; security review 30-11).
let REAL_JPEG = Buffer.alloc(0);
let PNG = Buffer.alloc(0);
/** A real JPEG, padded after its end with zeros up to `size` bytes when that is larger. */
const JPEG = (size = 16) =>
  size > REAL_JPEG.length
    ? Buffer.concat([REAL_JPEG, Buffer.alloc(size - REAL_JPEG.length)])
    : REAL_JPEG;
const jpeg = (size = 16) => ({ contentType: 'image/jpeg', data: JPEG(size).toString('base64') });

function call(method: 'GET' | 'POST', url: string, cred: string | null, payload?: unknown) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) headers['cookie'] = cred;
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}
const code = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

async function who(role: Role, firm = firmA): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  return { id, cred: await loginAs(app, { personId: id, firmId: firm, role, kind: 'pc' }) };
}

/** An order of the firm, as the API would have stored it; push_state as given. */
async function order(firm: string, person: string, push: 'pending' | 'sent' | 'refused' = 'sent') {
  const r = await seed.admin.query<{ id: string }>(
    `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
       total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code, push_state, pushed_at,
       sc_name)
     VALUES ($1, $2, 'owner', $3, 1, 1, '100.00', 'Main', ARRAY['Shop'], false, $4,
             CASE WHEN $4 = 'sent' THEN now() END, CASE WHEN $4 = 'sent' THEN 'SOA-1' END)
     RETURNING id`,
    [firm, person, randomUUID().replace(/-/g, '').repeat(2), push],
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  const picture = sharp({ create: { width: 64, height: 48, channels: 3, background: '#c33' } });
  REAL_JPEG = await picture.clone().jpeg().toBuffer();
  PNG = await picture.clone().png().toBuffer();
  await useIsolatedDatabase('order_issues_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  usage = app.get(UsageEvents);
  firmA = await seed.firm();
  firmB = await seed.firm();
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

describe('raise a request for help on an order (Ruling 405)', () => {
  it('owner raises one with a type, a cleaned note and photos; it reads back as sending', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'damaged_item',
      note: '  Box  torn\r\nscreen cracked ',
      photos: [jpeg(), { contentType: 'image/png', data: PNG.toString('base64') }],
    });
    expect(r.statusCode, r.body).toBe(201);
    const issue = OrderIssueCreatedResponse.parse(r.json()).data;
    expect(issue).toMatchObject({
      orderId: o,
      type: 'damaged_item',
      note: 'Box torn\nscreen cracked',
      photoCount: 2,
      status: 'open',
      handover: 'sending',
      replies: [],
    });
    expect(issue.ref).toMatch(/^PH-[0-9A-F]{8}$/);
    const photos = await seed.admin.query<{ n: number; content_type: string }>(
      'SELECT n, content_type FROM dealer.order_issue_photo WHERE issue_id = $1 ORDER BY n',
      [issue.id],
    );
    expect(photos.rows).toEqual([
      { n: 1, content_type: 'image/jpeg' },
      { n: 2, content_type: 'image/jpeg' },
    ]);
    const list = OrderIssuesResponse.parse(
      (await call('GET', `/v1/orders/${o}/issues`, w.cred)).json(),
    );
    expect(list.data.items.map((x) => x.id)).toEqual([issue.id]);
  });

  it('the note is optional and photos may be left out', async () => {
    const w = await who('purchaser');
    const o = await order(firmA, w.id);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'delivery_delay',
      note: '   ',
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(OrderIssueCreatedResponse.parse(r.json()).data).toMatchObject({
      note: null,
      photoCount: 0,
    });
  });

  it('validation: type, note length, photo count, photo type and bytes, no extra fields', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const post = (body: unknown) => call('POST', `/v1/orders/${o}/issues`, w.cred, body);
    expect((await post({ type: 'return' })).statusCode).toBe(400);
    const long = await post({ type: 'other', note: 'x'.repeat(501) });
    expect([long.statusCode, code(long)]).toEqual([400, 'issue_note_too_long']);
    expect((await post({ type: 'other', photos: Array(5).fill(jpeg()) })).statusCode).toBe(400);
    expect(
      (await post({ type: 'other', photos: [{ contentType: 'image/gif', data: 'R0lG' }] }))
        .statusCode,
    ).toBe(400);
    const liar = await post({
      type: 'other',
      photos: [{ contentType: 'image/jpeg', data: PNG.toString('base64') }],
    });
    expect([liar.statusCode, code(liar)]).toEqual([400, 'issue_photo']);
    const svg = await post({
      type: 'other',
      photos: [{ contentType: 'image/png', data: Buffer.from('<svg/>').toString('base64') }],
    });
    expect([svg.statusCode, code(svg)]).toEqual([400, 'issue_photo']);
    expect((await post({ type: 'other', firm: 'C1' })).statusCode).toBe(400);
    expect((await post({ type: 'other', status: 'closed' })).statusCode).toBe(400);
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_issue WHERE order_id = $1', [o]);
    expect(n.rowCount).toBe(0);
  });

  it('every photo is written again as JPEG: no EXIF/GPS and no trailing payload (security review 30-11)', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const camera = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#3c3' },
    })
      .withExif({
        IFD0: { Make: 'PhoneMaker' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 1/1 0/1' },
      })
      .jpeg()
      .toBuffer();
    expect((await sharp(camera).metadata()).exif).toBeDefined();
    const trailer = Buffer.from('<html><script>alert(1)</script></html>');
    const png = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00f8' } })
      .png()
      .toBuffer();
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'damaged_item',
      photos: [
        { contentType: 'image/jpeg', data: Buffer.concat([camera, trailer]).toString('base64') },
        { contentType: 'image/png', data: png.toString('base64') },
      ],
    });
    expect(r.statusCode, r.body).toBe(201);
    const id = OrderIssueCreatedResponse.parse(r.json()).data.id;
    const rows = await seed.admin.query<{ content_type: string; bytes: Buffer }>(
      'SELECT content_type, bytes FROM dealer.order_issue_photo WHERE issue_id = $1 ORDER BY n',
      [id],
    );
    expect(rows.rows.map((x) => x.content_type)).toEqual(['image/jpeg', 'image/jpeg']);
    for (const { bytes } of rows.rows) {
      const m = await sharp(bytes).metadata();
      expect(m.format).toBe('jpeg');
      expect(m.exif).toBeUndefined();
      expect(bytes.includes('PhoneMaker')).toBe(false);
      expect(bytes.includes('<html>')).toBe(false);
      // the JPEG ends at its end-of-image marker: nothing rides after it
      expect([...bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    }
  });

  it('a photo that only starts like a JPEG is refused as issue_photo (security review 30-11)', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 7)]);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'other',
      photos: [{ contentType: 'image/jpeg', data: fake.toString('base64') }],
    });
    expect([r.statusCode, code(r)]).toEqual([400, 'issue_photo']);
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_issue WHERE order_id = $1', [o]);
    expect(n.rowCount).toBe(0);
  });

  describe('photos are decoded only after the cheap refusals (security review 30-11)', () => {
    beforeEach(() => decoded.mockClear());

    it("a role without order help, an unknown order and another firm's order never decode", async () => {
      const owner = await who('owner');
      const o = await order(firmA, owner.id);
      const acc = await who('accounts');
      const r1 = await call('POST', `/v1/orders/${o}/issues`, acc.cred, {
        type: 'other',
        photos: [jpeg()],
      });
      expect(r1.statusCode).toBe(403);
      const r2 = await call('POST', `/v1/orders/${randomUUID()}/issues`, owner.cred, {
        type: 'other',
        photos: [jpeg()],
      });
      expect(r2.statusCode).toBe(404);
      const b = await who('owner', firmB);
      const r3 = await call('POST', `/v1/orders/${o}/issues`, b.cred, {
        type: 'other',
        photos: [jpeg()],
      });
      expect(r3.statusCode).toBe(404);
      const lost = await order(firmA, owner.id, 'refused');
      const r4 = await call('POST', `/v1/orders/${lost}/issues`, owner.cred, {
        type: 'other',
        photos: [jpeg()],
      });
      expect([r4.statusCode, code(r4)]).toEqual([422, 'issue_order_not_sent']);
      expect(decoded).not.toHaveBeenCalled();
    });

    it('a person over the daily limit or an order over its limit never decodes', async () => {
      const w = await who('owner');
      for (let i = 0; i < 10; i++) {
        const o = await order(firmA, w.id);
        expect(
          (await call('POST', `/v1/orders/${o}/issues`, w.cred, { type: 'other' })).statusCode,
        ).toBe(201);
      }
      const fresh = await order(firmA, w.id);
      const r = await call('POST', `/v1/orders/${fresh}/issues`, w.cred, {
        type: 'other',
        photos: [jpeg(), jpeg()],
      });
      expect([r.statusCode, code(r)]).toEqual([429, 'issue_limit']);
      const p = await who('purchaser');
      const full = await order(firmA, p.id);
      await seed.admin.query(
        `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type)
         SELECT $1, $2, $3, 'owner', 'other' FROM generate_series(1, 5)`,
        [full, firmA, w.id],
      );
      const r2 = await call('POST', `/v1/orders/${full}/issues`, p.cred, {
        type: 'other',
        photos: [jpeg()],
      });
      expect([r2.statusCode, code(r2)]).toEqual([429, 'issue_limit']);
      expect(decoded).not.toHaveBeenCalled();
    });
  });

  it('a transparent PNG is stored on white, not black (security review 30-11)', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const clear = await sharp({
      create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'damaged_item',
      photos: [{ contentType: 'image/png', data: clear.toString('base64') }],
    });
    expect(r.statusCode, r.body).toBe(201);
    const id = OrderIssueCreatedResponse.parse(r.json()).data.id;
    const row = await seed.admin.query<{ bytes: Buffer }>(
      'SELECT bytes FROM dealer.order_issue_photo WHERE issue_id = $1',
      [id],
    );
    const stats = await sharp(row.rows[0]!.bytes).stats();
    for (const ch of stats.channels.slice(0, 3)) expect(ch.mean).toBeGreaterThan(250);
  });

  it('a picture over 16 megapixels is refused as issue_photo (security review 30-11)', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const huge = await sharp({
      create: { width: 4100, height: 4100, channels: 3, background: '#888' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(huge.length).toBeLessThan(ORDER_ISSUE_PHOTO_MAX_BYTES);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'other',
      photos: [{ contentType: 'image/png', data: huge.toString('base64') }],
    });
    expect([r.statusCode, code(r)]).toEqual([400, 'issue_photo']);
  });

  it('at most two photos are decoded at once in a process (security review 30-11)', async () => {
    let now = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        withPhotoSlot(async () => {
          now += 1;
          most = Math.max(most, now);
          await new Promise((r) => setTimeout(r, 10));
          now -= 1;
        }),
      ),
    );
    expect(most).toBe(2);
  });

  it('four photos near the cap fit (the route takes more than the 1 MB default)', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'damaged_item',
      photos: Array(4).fill(jpeg(ORDER_ISSUE_PHOTO_MAX_BYTES - 10)),
    });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(201);
    const over = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'damaged_item',
      photos: [jpeg(ORDER_ISSUE_PHOTO_MAX_BYTES + 3)],
    });
    expect(over.statusCode).toBe(400);
  });

  it('limits: 5 an order; an order GroNext never received cannot get one', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    for (let i = 0; i < 5; i++)
      expect(
        (await call('POST', `/v1/orders/${o}/issues`, w.cred, { type: 'other' })).statusCode,
      ).toBe(201);
    const sixth = await call('POST', `/v1/orders/${o}/issues`, w.cred, { type: 'other' });
    expect([sixth.statusCode, code(sixth)]).toEqual([429, 'issue_limit']);
    const lost = await order(firmA, w.id, 'refused');
    const r = await call('POST', `/v1/orders/${lost}/issues`, w.cred, { type: 'other' });
    expect([r.statusCode, code(r)]).toEqual([422, 'issue_order_not_sent']);
    // a pending order may get one: the worker sends it after the order
    const pending = await order(firmA, w.id, 'pending');
    expect(
      (await call('POST', `/v1/orders/${pending}/issues`, w.cred, { type: 'other' })).statusCode,
    ).toBe(201);
  });

  it('records issue_raised with the type and photo count only, and an audit row without the note', async () => {
    const w = await who('owner');
    const o = await order(firmA, w.id);
    const r = await call('POST', `/v1/orders/${o}/issues`, w.cred, {
      type: 'wrong_item',
      note: 'secret words',
      photos: [jpeg()],
    });
    const id = OrderIssueCreatedResponse.parse(r.json()).data.id;
    await usage.flush();
    const ev = await seed.admin.query<{ kind: string; subject_id: string; props: unknown }>(
      `SELECT kind, subject_id, props FROM analytics.event WHERE person_id = $1`,
      [w.id],
    );
    expect(ev.rows).toEqual([
      { kind: 'issue_raised', subject_id: o, props: { type: 'wrong_item', photos: 1 } },
    ]);
    const au = await seed.admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.event WHERE actor_person_id = $1 AND action = 'order.issue'`,
      [w.id],
    );
    expect(au.rows[0]?.detail).toMatchObject({ orderId: o, issueId: id, photos: 1 });
    expect(JSON.stringify(au.rows)).not.toContain('secret');
  });

  /** Accounts and Viewer get 403 on the route; no session is 401. */
  async function onlyOrderViewers(m: 'GET' | 'POST', u: (o: string) => string): Promise<void> {
    const owner = await who('owner');
    const o = await order(firmA, owner.id);
    for (const role of ['accounts', 'viewer'] as const) {
      const w = await who(role);
      const r = await call(m, u(o), w.cred, m === 'POST' ? { type: 'other' } : undefined);
      expect([r.statusCode, code(r)], `${role} ${m}`).toEqual([403, 'forbidden']);
    }
    const p = await who('purchaser');
    const ok = await call(m, u(o), p.cred, m === 'POST' ? { type: 'other' } : undefined);
    expect(ok.statusCode).toBe(m === 'POST' ? 201 : 200);
    expect(
      (await call(m, u(o), null, m === 'POST' ? { type: 'other' } : undefined)).statusCode,
    ).toBe(401);
  }

  describe('POST /v1/orders/:id/issues', () => {
    it("two-dealer leak: firm B cannot raise help on firm A's order", async () => {
      const a = await who('owner');
      const b = await who('owner', firmB);
      const o = await order(firmA, a.id);
      expect(
        (await call('POST', `/v1/orders/${o}/issues`, b.cred, { type: 'other' })).statusCode,
      ).toBe(404);
      const n = await seed.admin.query('SELECT 1 FROM dealer.order_issue WHERE order_id = $1', [o]);
      expect(n.rowCount).toBe(0);
    });

    it('role: only owner and purchaser can raise help on an order', async () => {
      await onlyOrderViewers('POST', (o) => `/v1/orders/${o}/issues`);
    });
  });

  describe('GET /v1/orders/:id/issues', () => {
    it("two-dealer leak: firm B cannot read the help on firm A's order", async () => {
      const a = await who('owner');
      const b = await who('owner', firmB);
      const o = await order(firmA, a.id);
      await call('POST', `/v1/orders/${o}/issues`, a.cred, { type: 'other', note: 'A only' });
      const r = await call('GET', `/v1/orders/${o}/issues`, b.cred);
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toContain('A only');
    });

    it("role: only owner and purchaser can read an order's help", async () => {
      await onlyOrderViewers('GET', (o) => `/v1/orders/${o}/issues`);
    });
  });

  describe('GET /v1/order-issues', () => {
    it("two-dealer leak: my issues lists the session firm's issues only, with their replies", async () => {
      const a = await who('purchaser');
      const o = await order(firmA, a.id);
      const r = await call('POST', `/v1/orders/${o}/issues`, a.cred, {
        type: 'invoice_price',
        note: 'A only',
      });
      const id = OrderIssueCreatedResponse.parse(r.json()).data.id;
      await seed.sync.query(
        `UPDATE dealer.order_issue SET push_state = 'sent', pushed_at = now(), sc_name = 'PH-1',
                status = 'closed', status_at = now() WHERE id = $1`,
        [id],
      );
      await seed.sync.query(
        `INSERT INTO dealer.order_issue_reply (issue_id, firm_id, sc_id, body, at)
         VALUES ($1, $2, 'c1', 'The price is corrected on the invoice', now())`,
        [id, firmA],
      );
      const owner = await who('owner');
      const list = OrderIssuesResponse.parse(
        (await call('GET', '/v1/order-issues', owner.cred)).json(),
      );
      expect(list.data.items.find((x) => x.id === id)).toMatchObject({
        status: 'closed',
        handover: 'received',
        replies: [{ text: 'The price is corrected on the invoice' }],
      });
      for (const x of list.data.items) {
        const f = await seed.admin.query<{ firm_id: string }>(
          'SELECT firm_id FROM dealer.order_issue WHERE id = $1',
          [x.id],
        );
        expect(f.rows[0]?.firm_id).toBe(firmA);
      }
      const b = await who('owner', firmB);
      const theirs = OrderIssuesResponse.parse(
        (await call('GET', '/v1/order-issues', b.cred)).json(),
      );
      expect(theirs.data.items.some((x) => x.id === id)).toBe(false);
      expect(JSON.stringify(theirs)).not.toContain('A only');
    });

    it("role: only owner and purchaser can list the firm's requests for help", async () => {
      await onlyOrderViewers('GET', () => '/v1/order-issues');
    });
  });

  it('a reply or closing notice names the order, opens it, and reaches order viewers only', async () => {
    const owner = await who('owner');
    const accounts = await who('accounts');
    const o = await order(firmA, owner.id);
    const id = OrderIssueCreatedResponse.parse(
      (await call('POST', `/v1/orders/${o}/issues`, owner.cred, { type: 'other' })).json(),
    ).data.id;
    for (const ev of ['reply', 'closed'])
      await seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, issue_id, issue_event)
         VALUES ($1, 'issue', $2, $3, $4, $5)`,
        [firmA, `issue:${id}:${ev}`, o, id, ev],
      );
    const list = NotificationsResponse.parse(
      (await call('GET', '/v1/notifications', owner.cred)).json(),
    ).data.items.filter((n) => n.kind === 'issue');
    const ref = `MG-${o.slice(0, 8).toUpperCase()}`;
    expect(list.map((n) => [n.title, n.link])).toEqual(
      expect.arrayContaining([
        [`GroNext replied about order ${ref}`, { page: 'order', id: o }],
        [`Your request for help on order ${ref} is closed`, { page: 'order', id: o }],
      ]),
    );
    const theirs = NotificationsResponse.parse(
      (await call('GET', '/v1/notifications', accounts.cred)).json(),
    ).data.items;
    expect(theirs.filter((n) => n.kind === 'issue')).toEqual([]);
  });

  it('answers 404 while ordering is off', async () => {
    const off = await makeApp({ ORDERING_ENABLED: 'false' });
    try {
      const p = await seed.person();
      await seed.membership(p, firmA, 'owner');
      const cred = await loginAs(off, { personId: p, firmId: firmA, role: 'owner', kind: 'pc' });
      const r = await off.inject({
        method: 'GET',
        url: '/v1/order-issues',
        headers: { cookie: cred, 'user-agent': CHROME_UA },
      });
      expect(r.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });
});
