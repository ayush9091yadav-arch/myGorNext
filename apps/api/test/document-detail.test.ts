import { DocumentDetailResponse, DocumentsResponse, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Rulings 345 (dispatch on the invoice) and 346 (document lines). Every firm, item and number
// is synthetic. Fixed clock: 2026-11-20 11:30 IST.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF = '2026-11-20T05:45:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const TOTALS = {
  taxable: '10000.00',
  discount: '0.00',
  otherCharges: '0.01',
  cgst: '900.00',
  sgst: '900.00',
  igst: '0.00',
  roundOff: '-0.01',
};

describe('document detail and delivery on the invoice', () => {
  let on: NestFastifyApplication;
  let off: NestFastifyApplication;
  let seed: Seeder;
  let cat: CatalogueSeed;
  let firmA: string;
  let firmB: string;
  let items: Map<string, string>;
  let photo: string;
  const ids = new Map<string, string>();

  const get = (app: NestFastifyApplication, cred: string, url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
  const session = async (app: NestFastifyApplication, firmId: string, role: Role = 'owner') => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
  };

  beforeAll(async () => {
    await useIsolatedDatabase('document_detail_api');
    seed = await Seeder.open();
    // Ruling 345: deliveries on while the pilot stays read-only (PILOT_READ_ONLY defaults to true).
    on = await makeApp({ DELIVERIES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
    off = await makeApp({}, undefined, { clock: { now: () => NOW } });
    cat = new CatalogueSeed(seed.sync);
    await cat.clear();
    await cat.brand('B1', 'Synthobrand', 'synthobrand');
    await cat.group('G1', 'Televisions', 'televisions', 'CE');
    items = await cat.items([
      {
        code: 'TV-43',
        name: 'Synth TV 43',
        model: 'ST-43X',
        brand: 'B1',
        group: 'G1',
        createdOn: '2026-01-01',
        nlc: 20_000,
      },
    ]);
    await cat.syncedAt(ASOF);
    firmA = await seed.firm();
    firmB = await seed.firm();
    await seed.account(firmA, { syncedAt: ASOF });
    await seed.account(firmB, { syncedAt: ASOF });
    const add = async (firm: string, key: string, d: Parameters<Seeder['document']>[1]) =>
      ids.set(key, await seed.document(firm, d));
    // Delivered by a transporter.
    await add(firmA, 'IN-1', {
      code: 'IN',
      number: 'IN-1',
      date: '2026-11-17',
      total: '11800.00',
      dueOn: '2026-12-17',
      lrNumber: 'LR-77',
      lrDate: '2026-11-18',
      transporter: 'Mark Express Pvt Ltd',
      ewayBillNumber: '602223636020',
      ewayBillDate: '2026-11-17',
      totals: TOTALS,
    });
    await seed.deliveryState(ids.get('IN-1') ?? '', firmA, 'delivered', '2026-11-19');
    // Our own vehicle, out for delivery.
    await add(firmA, 'IN-2', {
      code: 'IN',
      number: 'IN-2',
      date: '2026-11-19',
      total: '590.00',
      ownVehicle: true,
      vehicleNumber: 'GJ05CU1767',
      ewayBillNumber: '612221515092',
      ewayBillDate: '2026-11-19',
    });
    await seed.deliveryState(ids.get('IN-2') ?? '', firmA, 'out_for_delivery', '2026-11-20');
    // Dispatched (LR only); and one not yet dispatched.
    await add(firmA, 'IN-3', {
      code: 'IN',
      number: 'IN-3',
      date: '2026-11-18',
      total: '100.00',
      lrNumber: '5911',
      lrDate: '2026-11-19',
    });
    await add(firmA, 'IN-4', { code: 'IN', number: 'IN-4', date: '2026-11-20', total: '10.00' });
    await add(firmA, 'CN-1', { code: 'CN', number: 'CN-1', date: '2026-11-15', total: '1180.00' });
    await add(firmB, 'IN-B', {
      code: 'IN',
      number: 'IN-B',
      date: '2026-11-18',
      total: '77777.77',
      lrNumber: 'SECRET-LR',
      totals: TOTALS,
    });
    const line = (n: number, code: string | null, name: string, taxable: string, gst: string) => ({
      lineNo: n,
      itemCode: code,
      itemName: name,
      quantity: '2.000',
      rate: '4000.00',
      taxable,
      gstPct: '18.00',
      gstAmount: gst,
      lineTotal: (Number(taxable) + Number(gst)).toFixed(2),
    });
    await seed.documentLine(
      ids.get('IN-1') ?? '',
      firmA,
      line(0, 'TV-43', 'Synth TV 43', '8000.00', '1440.00'),
    );
    await seed.documentLine(ids.get('IN-1') ?? '', firmA, {
      ...line(1, 'SB-9', 'Synth Soundbar', '2000.00', '360.00'),
      quantity: '1.000',
      rate: '2500.00',
      discountPct: '20.00',
    });
    // Ruling 351: a catalogue photo, ship-to addresses, and CN-1 made against IN-1 (the ledger
    // line the sync writes from RIN1's base). Firm B has a CN against its own "IN-1" too.
    photo = await cat.photo(items.get('TV-43') ?? '', 0, 'tv43');
    const shipTo = async (firm: string, name: string, lines: string[], dflt: boolean) =>
      seed.sync.query(
        `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default) VALUES ($1, $2, $3, $4)`,
        [firm, name, lines, dflt],
      );
    await shipTo(firmA, 'Ship To', ['12 Main Road', 'SURAT – 395001', 'Gujarat'], true);
    await shipTo(firmA, 'Godown 2', ['Plot 9, GIDC', 'SURAT – 394221'], false);
    await shipTo(firmB, 'Godown 2', ['Firm B Secret Street'], true);
    await seed.sync.query(`UPDATE dealer.document SET ship_to_name = 'Godown 2' WHERE id = $1`, [
      ids.get('IN-1'),
    ]);
    await seed.sync.query(`UPDATE dealer.document SET ship_to_name = 'Gone' WHERE id = $1`, [
      ids.get('IN-3'),
    ]);
    await add(firmB, 'CN-B', { code: 'CN', number: 'CN-B', date: '2026-11-16', total: '5.00' });
    await add(firmB, 'IN-B1', { code: 'IN', number: 'IN-1', date: '2026-11-10', total: '9.00' });
    await seed.ledgerLines(firmA, [
      { postedOn: '2026-11-17', code: 'IN', number: 'IN-1', narration: 'Invoice' },
      {
        postedOn: '2026-11-15',
        code: 'CN',
        number: 'CN-1',
        narration: 'Credit note · Against IN IN-1, IN-3',
      },
    ]);
    await seed.ledgerLines(firmB, [
      {
        postedOn: '2026-11-16',
        code: 'CN',
        number: 'CN-B',
        narration: 'Credit note · Against IN IN-1',
      },
    ]);
    await seed.documentLine(
      ids.get('IN-B') ?? '',
      firmB,
      line(0, 'TV-43', 'Firm B Secret Line', '1.00', '0.18'),
    );
  });
  afterAll(async () => {
    await on.close();
    await off.close();
    await seed.close();
  });

  it('each invoice in the list carries its delivery while deliveries are on (Ruling 345)', async () => {
    const res = await get(on, await session(on, firmA), '/v1/documents');
    expect(res.statusCode).toBe(200);
    const body = DocumentsResponse.parse(res.json());
    const by = new Map(body.data.items.map((i) => [i.number, i.delivery]));
    expect(by.get('IN-1')).toEqual({
      state: 'delivered',
      dispatchedOn: '2026-11-18',
      outForDeliveryOn: null,
      deliveredOn: '2026-11-19',
      lrNumber: 'LR-77',
      lrDate: '2026-11-18',
      transporter: 'Mark Express Pvt Ltd',
      ownVehicle: false,
      vehicleNumber: null,
      ewayBillNumber: '602223636020',
      ewayBillDate: '2026-11-17',
    });
    expect(by.get('IN-2')).toMatchObject({
      state: 'out_for_delivery',
      dispatchedOn: '2026-11-19',
      outForDeliveryOn: '2026-11-20',
      ownVehicle: true,
      vehicleNumber: 'GJ05CU1767',
    });
    expect(by.get('IN-3')).toMatchObject({ state: 'dispatched', dispatchedOn: '2026-11-19' });
    expect(by.get('IN-4')).toMatchObject({ state: 'invoiced', dispatchedOn: null });
    // A credit note has none.
    expect(by.get('CN-1')).toBeNull();
    // Never another firm's.
    expect(res.body).not.toContain('SECRET-LR');
  });

  it('no delivery on a list row while deliveries are off', async () => {
    const res = await get(off, await session(off, firmA), '/v1/documents');
    for (const i of (res.json() as { data: { items: object[] } }).data.items)
      expect(Object.keys(i)).not.toContain('delivery');
  });

  it('the detail: lines with the catalogue link and model, and the totals (Ruling 346)', async () => {
    const res = await get(
      on,
      await session(on, firmA, 'purchaser'),
      `/v1/documents/${ids.get('IN-1')}`,
    );
    expect(res.statusCode).toBe(200);
    const d = DocumentDetailResponse.parse(res.json()).data;
    expect(d.document.number).toBe('IN-1');
    expect(d.document.delivery?.state).toBe('delivered');
    expect(d.lines).toEqual([
      {
        name: 'Synth TV 43',
        itemCode: 'TV-43',
        model: 'ST-43X',
        productId: items.get('TV-43'),
        units: '2',
        rate: '4000.00',
        discountPct: '0',
        taxable: '8000.00',
        gstPct: '18',
        gstAmount: '1440.00',
        lineTotal: '9440.00',
        photoId: photo,
      },
      {
        name: 'Synth Soundbar',
        itemCode: 'SB-9',
        model: null,
        productId: null,
        units: '1',
        rate: '2500.00',
        discountPct: '20',
        taxable: '2000.00',
        gstPct: '18',
        gstAmount: '360.00',
        lineTotal: '2360.00',
        photoId: null,
      },
    ]);
    expect(d.totals).toEqual({ ...TOTALS, total: '11800.00' });
    // The raw body holds no stock, warehouse or serial key (decision 104).
    expect(res.body).not.toMatch(/quantity|warehouse|serial|stock/i);
  });

  describe('GET /v1/documents/:id', () => {
    it("two-dealer leak: firm A cannot read firm B's document detail by id", async () => {
      const s = await session(on, firmA);
      const res = await get(on, s, `/v1/documents/${ids.get('IN-B')}`);
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('Firm B Secret Line');
      expect(res.body).not.toContain('77777');
      expect((await get(on, s, '/v1/documents/not-a-uuid')).statusCode).toBe(404);
      // Firm B sees its own.
      const b = await get(on, await session(on, firmB), `/v1/documents/${ids.get('IN-B')}`);
      expect(b.statusCode).toBe(200);
    });

    it('role: viewer cannot read a document detail; owner, accounts and purchaser can', async () => {
      for (const role of ROLES) {
        const res = await get(
          on,
          await session(on, firmA, role),
          `/v1/documents/${ids.get('IN-1')}`,
        );
        expect(res.statusCode, role).toBe(role === 'viewer' ? 403 : 200);
        if (role === 'accounts')
          // Accounts may not browse prices in the shop, but sees its own documents; the shop
          // link follows catalogue.view, which accounts has.
          expect(DocumentDetailResponse.parse(res.json()).data.lines[0]?.productId, role).toBe(
            items.get('TV-43'),
          );
      }
    });
  });

  describe('Ruling 351: ship-to, photo and related documents', () => {
    it("ship-to: the address the document names, else the default; never another firm's", async () => {
      const s = await session(on, firmA);
      const one = async (k: string) =>
        DocumentDetailResponse.parse((await get(on, s, `/v1/documents/${ids.get(k)}`)).json()).data;
      expect((await one('IN-1')).shipTo).toEqual({
        lines: ['Plot 9, GIDC', 'SURAT – 394221'],
        source: 'document',
      });
      // None named, or a name the firm no longer has: the default address.
      for (const k of ['IN-2', 'IN-3'])
        expect((await one(k)).shipTo, k).toEqual({
          lines: ['12 Main Road', 'SURAT – 395001', 'Gujarat'],
          source: 'default',
        });
      const b = await get(on, s, `/v1/documents/${ids.get('IN-1')}`);
      expect(b.body).not.toContain('Firm B Secret Street');
    });

    it('related: an invoice lists the CN made against it; the CN lists its invoices', async () => {
      const s = await session(on, firmA, 'accounts');
      const inv = DocumentDetailResponse.parse(
        (await get(on, s, `/v1/documents/${ids.get('IN-1')}`)).json(),
      ).data;
      expect(inv.related).toEqual([
        {
          id: ids.get('CN-1'),
          code: 'CN',
          number: 'CN-1',
          date: '2026-11-15',
          total: '1180.00',
          cancelled: false,
        },
      ]);
      const cn = DocumentDetailResponse.parse(
        (await get(on, s, `/v1/documents/${ids.get('CN-1')}`)).json(),
      ).data;
      expect(cn.related?.map((r) => r.number)).toEqual(['IN-1', 'IN-3']);
      expect(cn.related?.map((r) => r.id)).not.toContain(ids.get('IN-B1'));
      // Nothing linked: an empty list.
      const two = DocumentDetailResponse.parse(
        (await get(on, s, `/v1/documents/${ids.get('IN-2')}`)).json(),
      ).data;
      expect(two.related).toEqual([]);
    });

    it("two-dealer leak: firm B's same-numbered invoice never lists firm A's CN", async () => {
      const res = await get(on, await session(on, firmB), `/v1/documents/${ids.get('IN-B1')}`);
      const d = DocumentDetailResponse.parse(res.json()).data;
      expect(d.related?.map((r) => r.number)).toEqual(['CN-B']);
      expect(res.body).not.toContain(ids.get('CN-1'));
      expect(res.body).not.toContain('Plot 9');
    });
  });

  it('owner 27-11: a list row names its first line and photo; the viewer gets none', async () => {
    const row = async (role: Role, k: string) => {
      const res = await get(on, await session(on, firmA, role), '/v1/documents?type=IN');
      expect(res.statusCode).toBe(200);
      const raw = res.json() as { data: { items: Record<string, unknown>[] } };
      expect(DocumentsResponse.safeParse(raw).success).toBe(true);
      return raw.data.items.find((i) => i['number'] === k);
    };
    expect((await row('purchaser', 'IN-1'))?.['preview']).toEqual({
      name: 'Synth TV 43',
      photoId: photo,
      productId: items.get('TV-43'),
      lines: 2,
    });
    // No lines stored: null, never a made-up name.
    expect((await row('owner', 'IN-2'))?.['preview']).toBeNull();
    // The viewer may not read the lines: no key at all.
    expect(await row('viewer', 'IN-1')).not.toHaveProperty('preview');
  });

  it('a document without stored totals or lines answers with none', async () => {
    const res = await get(on, await session(on, firmA), `/v1/documents/${ids.get('IN-4')}`);
    const d = DocumentDetailResponse.parse(res.json()).data;
    expect(d.lines).toEqual([]);
    expect(d.totals).toBeNull();
    expect(d.document.delivery?.state).toBe('invoiced');
  });
});
