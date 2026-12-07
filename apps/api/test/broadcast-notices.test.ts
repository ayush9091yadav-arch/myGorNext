import { randomUUID } from 'node:crypto';
import { type Role, istToday } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationsResponse as OldList } from './fixtures/app-1.0.1-notifications.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Broadcast notices ("Send notification", announcements and letters pushed on request) in the
// notification centre: served as a `letter` notice with a link 1.0.1 apps know, as they are to the
// web and an app from 1.0.2 (kind `broadcast`, links home, brand and scheme), and GroNext's in-app
// switch per type (docs/notify-settings-contract.md).
const clock = Date.now();
let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
let other: string;
let items: Map<string, string>;
let letterId: string;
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
const get = (cred: string, url = '/v1/notifications', version = '1.0.1') =>
  app.inject({
    method: 'GET',
    url,
    headers: { cookie: cred, 'user-agent': CHROME_UA, 'x-app-version': version },
  });
/** The list as an installed 1.0.1 app reads it; `modern`: as the web (no version header) does. */
const list = async (cred: string, modern = false) => {
  const r = modern
    ? await app.inject({
        method: 'GET',
        url: '/v1/notifications',
        headers: { cookie: cred, 'user-agent': CHROME_UA },
      })
    : await get(cred);
  expect(r.statusCode, r.body).toBe(200);
  // every answer to an old app is what an installed 1.0.1 app parses
  if (!modern) OldList.parse(r.json());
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
  const sc = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ($1, 'Scheme', 'price_support', 'active', $2::date - 3, $2::date + 3) RETURNING id`,
    [`${tag}-S`, today],
  );
  await seed.sync.query(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())`,
    [firm, sc.rows[0]!.id],
  );
  letterId = (
    await seed.sync.query<{ id: string }>(
      `INSERT INTO catalogue.letter (code, kind, title, letter_date, published_at, audience_all, ready)
       VALUES ($1, 'policy', 'Holiday policy', current_date, now(), true, true) RETURNING id`,
      [`${tag}-L`],
    )
  ).rows[0]!.id;
});
beforeEach(async () => {
  await seed.sync.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
  await seed.sync.query('DELETE FROM catalogue.notify_settings');
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.letter WHERE code = $1', [`${tag}-L`]);
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await app.close();
  await seed.close();
});

describe('broadcast notices in the centre', () => {
  it('shows the title and text as a letter notice; a tap opens the product, the letter, or stays (deliveries)', async () => {
    const owner = await who('owner');
    await notice({ key: 'H', opens: 'home' });
    await notice({ key: 'P', opens: 'product', ref: 'TV-1' });
    await notice({ key: 'B', opens: 'brand', ref: 'B1' });
    await notice({ key: 'S', opens: 'scheme', ref: 'SCH-2026-0042' });
    await notice({ key: 'L', opens: 'letter', ref: `${tag}-L`, type: 'letter' });
    const d = await list(owner);
    const by = Object.fromEntries(d.items.map((i) => [i.title, i]));
    expect(by['T-H']).toMatchObject({
      kind: 'letter',
      body: 'Body text',
      link: { page: 'deliveries' },
    });
    expect(by['T-P']?.link).toEqual({ page: 'product', id: items.get('TV-1') });
    expect(by['T-B']?.link).toEqual({ page: 'deliveries' });
    expect(by['T-S']?.link).toEqual({ page: 'deliveries' });
    expect(by['T-L']?.link).toEqual({ page: 'letter', id: letterId });
    expect(d.items.every((i) => i.kind === 'letter')).toBe(true);
    expect(d.unread).toBe(5);
  });

  it('a target that is gone, or a letter this role may not read, opens no page; no row of another firm shows; every role has it', async () => {
    const owner = await who('owner');
    const viewer = await who('viewer');
    const accounts = await who('accounts');
    await notice({ key: 'P', opens: 'product', ref: 'GONE-ITEM' });
    await notice({ key: 'L', opens: 'letter', ref: 'NO-LETTER' });
    await notice({ key: 'RL', opens: 'letter', ref: `${tag}-L` });
    await notice({ key: 'X', opens: 'home', f: other });
    const o = await list(owner);
    expect(o.items.find((i) => i.title === 'T-P')?.link).toEqual({ page: 'deliveries' });
    expect(o.items.find((i) => i.title === 'T-L')?.link).toEqual({ page: 'deliveries' });
    expect(o.items.find((i) => i.title === 'T-RL')?.link).toEqual({ page: 'letter', id: letterId });
    expect(o.items.some((i) => i.title === 'T-X')).toBe(false);
    // a viewer may not read letters: the broadcast is there, its tap opens no letter
    const v = await list(viewer);
    expect(v.items.find((i) => i.title === 'T-RL')?.link).toEqual({ page: 'deliveries' });
    expect((await list(accounts)).items.map((i) => i.title).sort()).toEqual(['T-L', 'T-P', 'T-RL']);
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
    const c = await get(owner, '/v1/notifications/count');
    expect(c.json().data.unread).toBe(1);
    await setSettings({ broadcast: { in_app: false } });
    expect((await list(owner)).items.map((i) => i.title).sort()).toEqual(['T-A', 'T-L']);
    await seed.sync.query('DELETE FROM catalogue.notify_settings');
    expect((await list(owner)).items).toHaveLength(3);
  });

  it('the web (no version header) and an app from 1.0.2 see a broadcast as it is, with its real link: home, product, brand, scheme', async () => {
    const owner = await who('owner');
    await notice({ key: 'H', opens: 'home' });
    await notice({ key: 'P', opens: 'product', ref: 'TV-1' });
    await notice({ key: 'B', opens: 'brand', ref: 'B1' });
    await notice({ key: 'S', opens: 'scheme', ref: `${tag}-S` });
    const d = await list(owner, true);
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
    const v2 = await get(owner, '/v1/notifications', '1.0.2');
    expect(v2.json().data.items.find((i: { title: string }) => i.title === 'T-B').link).toEqual({
      page: 'brand',
      slug: 'synthobrand',
    });
  });

  it('for the web, a target that is gone, or a page this role may not open, falls back to Home', async () => {
    const owner = await who('owner');
    const viewer = await who('viewer');
    await notice({ key: 'P', opens: 'product', ref: 'GONE-ITEM' });
    await notice({ key: 'B', opens: 'brand', ref: 'NO-BRAND' });
    await notice({ key: 'L', opens: 'letter', ref: 'NO-LETTER' });
    await notice({ key: 'S', opens: 'scheme', ref: `${tag}-S` });
    const o = await list(owner, true);
    expect(o.items.filter((i) => i.title !== 'T-S').every((i) => i.link['page'] === 'home')).toBe(
      true,
    );
    // a viewer may not open a scheme: Home
    const v = await list(viewer, true);
    expect(v.items.find((i) => i.title === 'T-S')?.link).toEqual({ page: 'home' });
    expect(v.items.map((i) => i.title)).toContain('T-P');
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
    const t = (await list(owner, true)).items
      .filter((i) => i.kind === 'scheme')
      .map((i) => i.title);
    expect(t).toEqual(['Reward reached']);
    // an installed 1.0.1 app is never served a scheme notice
    expect((await list(owner)).items.some((i) => i.kind === 'scheme')).toBe(false);
    await seed.sync.query(`DELETE FROM dealer.notification WHERE kind = 'scheme'`);
  });
});
