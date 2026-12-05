import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import {
  CHROME_UA,
  loginAs,
  clearSearchBuckets,
  Seeder,
  useIsolatedDatabase,
} from './helpers/session.js';

// Ruling 436 (owner 25-11-2026: "7kg is 7.0kg", "I want 7.0kg also and 7kg also"): a figure with
// a unit is one search word however SAP's name or the dealer writes it. Names are shaped like the
// real SAP ones; brands and codes are synthetic.
const NOW = Date.parse('2026-11-25T06:00:00.000Z');

const item = (code: string, name: string, group: string, o: Partial<SeedItem> = {}): SeedItem => ({
  code,
  name,
  model: null,
  brand: 'ZEN',
  group,
  createdOn: '2026-06-01',
  nlc: 1000,
  nlcFrom: '2026-06-01',
  ...o,
});

const ITEMS: SeedItem[] = [
  item('W70', 'Washing Machine Zeno Top Load ZTL070A 7.0KG Glass Lid Grey', 'WM'),
  item('W70S', 'Washing Machine Zeno Semi Automatic ZSA070PDX(KW) 7.0KG Plastic Lid', 'WM'),
  item('W7', 'Washing Machine Zeno Front Load ZFL7 7KG Silver', 'WM'),
  item('W7SP', 'Washing Machine Zeno Top Load ZTL7B 7 Kg Silver', 'WM'),
  // Stored as before Ruling 436 (not yet re-synced): still found through SAP's own spelling.
  item('W70R', 'Washing Machine Zeno Top Load ZTL070R 7.0KG Rear Panel', 'WM', { rawSearch: true }),
  item('W75', 'Washing Machine Zeno Semi Automatic ZSA075GPG (KG) 7.5KG Glass Lid', 'WM'),
  item('W17', 'Washing Machine Zeno Semi Automatic ZSA170 17.0KG Glass Lid', 'WM'),
  item('W140', 'Washing Machine Zeno Semi Automatic ZSA140GDX(KG) 14.0KG Glass Lid', 'WM'),
  item('AC15', 'Air Conditioner Zeno Inverter 1.5 Ton 3 Star ZIN1.5T3S (ZAS-V193)', 'AC'),
  item('AC10', 'Air Conditioner Zeno Inverter 1 Ton 3 Star (ZAS-V123)', 'AC'),
  item('RF190', 'Refrigerator Zeno 1 Star ZRD190D2 Handle DC-190L Silver', 'REF'),
  item('LP16', 'Laptop Zeno 16-BY0095AU (Ryzen 3 30/8Gb/256Gb Ssd/16.0" IPS/W11/Silver)', 'LAP'),
  item('LP156', 'Laptop Zeno 15-FD0624TU (I3-1315U/8Gb/512Gb Ssd/15.6" FHD/W11/Silver)', 'LAP'),
  item('HUB', 'Zeno Hub USB 3.0 Type-C Wi-Fi 6.0 Bluetooth 5.0', 'ACC'),
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let cred: string;
let ids: Map<string, string>;

type Data = { items: { id: string }[]; total: number };
const search = async (q: string, extra = ''): Promise<Set<string | undefined>> => {
  const res = await app.inject({
    method: 'GET',
    url: `/v1/catalogue/products?q=${encodeURIComponent(q)}${extra}`,
    headers: { cookie: cred, 'user-agent': CHROME_UA },
  });
  expect(res.statusCode, res.body).toBe(200);
  const d = (res.json() as { data: Data }).data;
  return new Set(d.items.map((i) => [...ids.entries()].find(([, v]) => v === i.id)?.[0]));
};

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_unit_search');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('ZEN', 'Zeno', 'zeno');
  await cat.group('WM', 'Washing Machine', 'washing-machine', 'CE');
  await cat.group('AC', 'A.C.', 'a-c', 'CE');
  await cat.group('REF', 'Refrigerator', 'refrigerator', 'CE');
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.group('ACC', 'Accessories', 'accessories', 'OTHER');
  ids = await cat.items(ITEMS);
  await cat.syncedAt('2026-11-25T05:30:00.000Z');
  const firm = await seed.firm();
  const p = await seed.person();
  await seed.membership(p, firm, 'viewer');
  cred = await loginAs(app, { personId: p, firmId: firm, role: 'viewer', kind: 'pc' });
});
beforeEach(() => clearSearchBuckets(app));
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

const SEVEN = new Set(['W70', 'W70S', 'W7', 'W7SP', 'W70R']);

describe('Ruling 436: one figure, however it is written', () => {
  it('7kg, 7 kg, 7.0kg, 7.0 kg, 7 KG, 7kgs and 7 kilo all find the same 7 kg machines', async () => {
    for (const q of ['7kg', '7 kg', '7.0kg', '7.0 kg', '7.0KG', '7 KG', '7kgs', '7 kilo']) {
      expect(await search(q), q).toEqual(SEVEN);
      // never 7.5 kg, 17 kg or 14 kg
    }
    expect(await search('washing machine 7.0 kg')).toEqual(SEVEN);
    expect(await search('7kg semi automatic')).toEqual(new Set(['W70S']));
  });

  it('a real decimal stays itself; 14.0KG is 14 kg; 5 kg is not the tail of 7.5 kg', async () => {
    expect(await search('7.5 kg')).toEqual(new Set(['W75']));
    expect(await search('7.5kg')).toEqual(new Set(['W75']));
    expect(await search('14kg')).toEqual(new Set(['W140']));
    expect(await search('14.0 kg')).toEqual(new Set(['W140']));
    expect(await search('17 kg')).toEqual(new Set(['W17']));
    expect((await search('5kg')).size).toBe(0);
  });

  it('the same with "Search instead for" (exact words)', async () => {
    expect(await search('7.0 kg', '&exact=1')).toEqual(SEVEN);
    expect(await search('7kg', '&exact=1')).toEqual(SEVEN);
  });

  it('tons, litres and inches', async () => {
    for (const q of ['1.5 ton', '1.5ton', '1.50 Ton', '1.5 tr'])
      expect(await search(q), q).toEqual(new Set(['AC15']));
    expect(await search('1 ton')).toEqual(new Set(['AC10']));
    for (const q of ['190l', '190 L', '190.0 L', '190 ltr', '190 litres'])
      expect(await search(q), q).toEqual(new Set(['RF190']));
    for (const q of ['16 inch', '16"', '16.0"', '16in'])
      expect(await search(q), q).toEqual(new Set(['LP16']));
    expect(await search('15.6 inch')).toEqual(new Set(['LP156']));
  });

  it('model codes and version numbers are not unit words', async () => {
    expect(await search('ZSA140GDX')).toEqual(new Set(['W140']));
    expect(await search('ZSA140GDX(KG)')).toEqual(new Set(['W140']));
    expect(await search('ZIN1.5T3S')).toEqual(new Set(['AC15']));
    expect(await search('USB 3.0')).toEqual(new Set(['HUB']));
    expect(await search('Wi-Fi 6.0')).toEqual(new Set(['HUB']));
    expect(await search('Bluetooth 5.0')).toEqual(new Set(['HUB']));
    expect(await search('15-FD0624TU')).toEqual(new Set(['LP156']));
  });
});
