import { randomUUID } from 'node:crypto';
import { type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationsResponse as OldList } from './fixtures/app-1.0.1-notifications.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Broadcast notices ("Send notification", announcements and letters pushed on request) in the
// notification centre: served as a `letter` notice with a link 1.0.1 apps know, and GroNext's
// in-app switch per type (docs/notify-settings-contract.md).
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
const get = (cred: string, url = '/v1/notifications') =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const list = async (cred: string) => {
  const r = await get(cred);
  expect(r.statusCode, r.body).toBe(200);
  // every answer is what an installed 1.0.1 app parses
  OldList.parse(r.json());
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
});
