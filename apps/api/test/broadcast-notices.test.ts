import { randomUUID } from 'node:crypto';
import { istToday, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Broadcast notices ("Send notification", announcements and letters pushed on request) in the
// notification centre: where a tap opens, and GroNext's in-app switch per type.
const clock = Date.now();
let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
let other: string;
let items: Map<string, string>;
const tag = `BN${Date.now().toString(36)}`;
const creds = new Map<string, string>();

async function who(role: Role, f = firm) {
  const key = `${role}:${f}`;
  const hit = creds.get(key);
  if (hit !== undefined) return hit;
  const id = await seed.person();
  await seed.membership(id, f, role);
  const c = await loginAs(app, {
    personId: id,
    firmId: f,
    role,
    kind: 'pc',
    deviceId: randomUUID(),
  });
  creds.set(key, c);
  return c;
}
const list = async (cred: string) => {
  const r = await app.inject({
    method: 'GET',
    url: '/v1/notifications',
    headers: { cookie: cred, 'user-agent': CHROME_UA },
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().data as {
    items: { kind: string; title: string; body: string; link: Record<string, unknown> }[];
    unread: number;
  };
};
async function notice(o: {
  key: string;
  opens?: string;
  ref?: string | null;
  type?: string;
  f?: string;
  name?: string;
}) {
  await seed.sync.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, body, opens, broadcast_type, created_at)
     VALUES ($1, 'broadcast', $2, $3, $4, 'Body text', $5, $6, $7)`,
    [
      o.f ?? firm,
      `broadcast:${tag}${o.key}`,
      o.ref ?? null,
      o.name ?? `T-${o.key}`,
      o.opens ?? 'home',
      o.type ?? 'broadcast',
      new Date(clock - 1000),
    ],
  );
}
const setSettings = (types: Record<string, { in_app: boolean }>) =>
  seed.sync.query(
    `INSERT INTO catalogue.notify_settings (id, synced_at, types) VALUES (true, now(), $1::jsonb)
     ON CONFLICT (id) DO UPDATE SET types = EXCLUDED.types`,
    [
      JSON.stringify(
        Object.fromEntries(
          Object.entries(types).map(([k, v]) => [k, { push: true, show_amounts: false, ...v }]),
        ),
      ),
    ],
  );

beforeAll(async () => {
  await useIsolatedDatabase('broadcast_notices');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clock } });
  const cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Televisions', 'televisions', 'CE');
  items = await cat.items([
    {
      code: 'TV-1',
      name: 'Synth TV',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 50000,
    },
  ]);
  firm = await seed.firm();
  other = await seed.firm();
  const today = istToday(new Date(clock));
  const s = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ($1, 'Scheme', 'price_support', 'active', $2::date - 3, $2::date + 3) RETURNING id`,
    [`${tag}-S`, today],
  );
  await seed.sync.query(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())`,
    [firm, s.rows[0]!.id],
  );
});
beforeEach(async () => {
  await seed.sync.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
  await seed.sync.query('DELETE FROM catalogue.notify_settings');
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await app.close();
  await seed.close();
});

describe('broadcast notices in the centre', () => {
  it('shows the title and text, and where a tap opens: home, product, brand, scheme', async () => {
    const owner = await who('owner');
    await notice({ key: 'H', opens: 'home' });
    await notice({ key: 'P', opens: 'product', ref: 'TV-1' });
    await notice({ key: 'B', opens: 'brand', ref: 'B1' });
    await notice({ key: 'S', opens: 'scheme', ref: `${tag}-S` });
    const d = await list(owner);
    const by = Object.fromEntries(d.items.map((i) => [i.title, i]));
    expect(by['T-H']).toMatchObject({
      kind: 'broadcast',
      body: 'Body text',
      link: { page: 'home' },
    });
    expect(by['T-P']?.link).toEqual({ page: 'product', id: items.get('TV-1') });
    expect(by['T-B']?.link).toEqual({ page: 'brand', slug: 'synthobrand' });
    expect(by['T-S']?.link).toEqual({ page: 'scheme', code: `${tag}-S` });
    expect(d.unread).toBe(4);
  });

  it('a target that is gone, or a page this role may not open, falls back to Home; no row of another firm shows', async () => {
    const owner = await who('owner');
    const viewer = await who('viewer');
    await notice({ key: 'P', opens: 'product', ref: 'GONE-ITEM' });
    await notice({ key: 'B', opens: 'brand', ref: 'NO-BRAND' });
    await notice({ key: 'L', opens: 'letter', ref: 'NO-LETTER' });
    await notice({ key: 'S', opens: 'scheme', ref: `${tag}-S` });
    await notice({ key: 'X', opens: 'home', f: other });
    const o = await list(owner);
    expect(o.items.map((i) => i.link)).toEqual(expect.arrayContaining([{ page: 'home' }]));
    expect(o.items.filter((i) => i.title !== 'T-S').every((i) => i.link['page'] === 'home')).toBe(
      true,
    );
    expect(o.items.some((i) => i.title === 'T-X')).toBe(false);
    // a viewer may not open a scheme: Home
    const v = await list(viewer);
    expect(v.items.find((i) => i.title === 'T-S')?.link).toEqual({ page: 'home' });
    // every role has the broadcast itself
    expect(v.items.map((i) => i.title)).toContain('T-P');
  });

  it("GroNext's in-app switch hides a type from the list and the count; other types stay; no settings: all shown", async () => {
    const owner = await who('owner');
    await notice({ key: 'B', type: 'broadcast' });
    await notice({ key: 'A', type: 'announcement' });
    await notice({ key: 'L', type: 'letter' });
    expect((await list(owner)).items).toHaveLength(3);
    await setSettings({ announcement: { in_app: false }, letter: { in_app: false } });
    const d = await list(owner);
    expect(d.items.map((i) => i.title)).toEqual(['T-B']);
    expect(d.unread).toBe(1);
    const c = await app.inject({
      method: 'GET',
      url: '/v1/notifications/count',
      headers: { cookie: owner, 'user-agent': CHROME_UA },
    });
    expect(c.json().data.unread).toBe(1);
    await setSettings({ broadcast: { in_app: false } });
    expect((await list(owner)).items.map((i) => i.title).sort()).toEqual(['T-A', 'T-L']);
    await seed.sync.query('DELETE FROM catalogue.notify_settings');
    expect((await list(owner)).items).toHaveLength(3);
  });

  it('the in-app switch of a scheme event hides that event only', async () => {
    const owner = await who('owner');
    for (const [ev, key] of [
      ['new', 'scheme_new'],
      ['reward', 'scheme_reward'],
    ] as const)
      await seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, scheme_event, created_at)
         VALUES ($1, 'scheme', $2, $3, $4, $5, $6)`,
        [firm, `scheme:${tag}-S:${ev}`, `${tag}-S`, `N-${key}`, ev, new Date(clock - 1000)],
      );
    await seed.sync.query(
      `INSERT INTO catalogue.scheme_sync_state (id, synced_at, schemes, progress) VALUES (true, $1, 1, 1)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
      [new Date(clock)],
    );
    await setSettings({ scheme_new: { in_app: false } });
    const t = (await list(owner)).items.filter((i) => i.kind === 'scheme').map((i) => i.title);
    expect(t).toEqual(['Reward reached']);
    await seed.sync.query(`DELETE FROM dealer.notification WHERE kind = 'scheme'`);
  });
});
