import { randomUUID } from 'node:crypto';
import { CartResponse, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Deep review 09-12-2026, F4: an add sent again with the same `opId` (its first answer was lost
// on a weak line) is applied once; an add with no `opId` (an older app) works as before.
// Every firm, person and product is synthetic.

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;

type Who = { id: string; cred: string; firm: string };

function add(w: Who, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: '/v1/cart/lines',
    headers: {
      cookie: w.cred,
      'user-agent': CHROME_UA,
      'x-portal-csrf': '1',
      origin: ORIGIN,
    },
    payload,
  });
}

async function who(role: Role = 'owner', firm = firmA): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  return {
    id,
    firm,
    cred: await loginAs(app, {
      personId: id,
      firmId: firm,
      role,
      kind: 'pc',
      deviceId: randomUUID(),
    }),
  };
}

const unitsOf = (body: unknown, productId: string) =>
  CartResponse.parse(body).data.lines.find((l) => l.product.id === productId)?.units ?? 0;

beforeAll(async () => {
  await useIsolatedDatabase('cart_op_id');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  const item = (code: string, nlc = 50_000) => ({
    code,
    name: `Synth ${code}`,
    brand: 'B1',
    group: 'G1',
    createdOn: '2026-01-01',
    nlc,
  });
  items = await cat.items([item('LAP-1'), item('LAP-2'), item('POR-1', 0)]);
  await cat.syncedAt(new Date().toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

describe('POST /v1/cart/lines with an opId (deep review F4)', () => {
  it('the same add sent twice is applied once', async () => {
    const w = await who();
    const p = items.get('LAP-1') ?? '';
    const opId = randomUUID();
    const first = await add(w, { productId: p, units: 2, opId });
    expect(first.statusCode, first.body).toBe(200);
    expect(unitsOf(first.json(), p)).toBe(2);
    // the answer was lost; the phone sends the kept change again
    const again = await add(w, { productId: p, units: 2, opId });
    expect(again.statusCode, again.body).toBe(200);
    expect(unitsOf(again.json(), p)).toBe(2);
    // a new add (a new id) still adds
    const more = await add(w, { productId: p, units: 1, opId: randomUUID() });
    expect(unitsOf(more.json(), p)).toBe(3);
  });

  it('an older app (no opId) adds every time, as before', async () => {
    const w = await who();
    const p = items.get('LAP-2') ?? '';
    await add(w, { productId: p, units: 1 });
    const r = await add(w, { productId: p, units: 1 });
    expect(r.statusCode, r.body).toBe(200);
    expect(unitsOf(r.json(), p)).toBe(2);
  });

  it('a refused add does not use up its id (it can be sent again)', async () => {
    const w = await who();
    const opId = randomUUID();
    const refused = await add(w, { productId: items.get('POR-1'), units: 1, opId });
    expect([
      refused.statusCode,
      (refused.json() as { error?: { code?: string } }).error?.code,
    ]).toEqual([400, 'price_on_request']);
    // the same id on a product that can be added is applied (the refusal did not keep it)
    const ok = await add(w, { productId: items.get('LAP-1'), units: 1, opId });
    expect(unitsOf(ok.json(), items.get('LAP-1') ?? '')).toBe(1);
  });

  it("two-person leak: one person's id does not stop another's add, in any store", async () => {
    const opId = randomUUID();
    const p = items.get('LAP-1') ?? '';
    const a = await who();
    const colleague = await who();
    const other = await who('owner', firmB);
    expect(unitsOf((await add(a, { productId: p, units: 1, opId })).json(), p)).toBe(1);
    for (const w of [colleague, other]) {
      const r = await add(w, { productId: p, units: 1, opId });
      expect(r.statusCode, r.body).toBe(200);
      expect(unitsOf(r.json(), p)).toBe(1);
    }
  });

  it('an opId that is not a uuid is refused (400)', async () => {
    const w = await who();
    const r = await add(w, { productId: items.get('LAP-1'), units: 1, opId: 'x' });
    expect(r.statusCode).toBe(400);
  });
});
