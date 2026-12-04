import { randomUUID } from 'node:crypto';
import {
  NotificationLink as NewLink,
  NotificationsResponse as NewList,
  PushData,
  WireNotificationKind,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NotificationCountResponse as OldCount,
  NotificationKind as OldKind,
  NotificationLink as OldLink,
  NotificationsResponse as OldList,
  NotifyPrefsResponse as OldPrefs,
} from './fixtures/app-1.0.1-notifications.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// The installed 1.0.1 apps (and the live web) parse every answer with strict schemas and reject an
// unknown value (the whole answer, not just the value). Broadcasts and GroNext's settings feed
// must change no shape they read: a broadcast is served as a `letter` notice with a link they know,
// no alert group is added, and the settings row only filters what is listed. The frozen schemas of
// main 212a43d (fixtures/app-1.0.1-notifications.ts) are the contract.
const clock = Date.now();
let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
let owner: { id: string; cred: string };
const code = `OLD${Date.now().toString(36)}`;

const headers = (version?: string): Record<string, string> => ({
  cookie: owner.cred,
  'user-agent': CHROME_UA,
  ...(version !== undefined && { 'x-app-version': version }),
});
const get = (url: string, version?: string) =>
  app.inject({ method: 'GET', url, headers: headers(version) });
/** The answer with its clock stamp blanked, to compare two reads. */
const shape = (body: string) => JSON.stringify({ ...JSON.parse(body), asOf: undefined });

beforeAll(async () => {
  await useIsolatedDatabase('old_app_compat');
  seed = await Seeder.open();
  app = await makeApp({ PUSH_WEB: 'on', ORDERING_ENABLED: 'true' }, undefined, {
    clock: { now: () => clock },
  });
  // push is on (a fresh heartbeat), so the push-only groups are offered
  await seed.admin.query('TRUNCATE core.push_channel, catalogue.notify_settings');
  await seed.sync.query(
    `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
     VALUES ('app', 'off', NULL, now()), ('web', 'fake', NULL, now())`,
  );
  firm = await seed.firm();
  const id = await seed.person();
  await seed.membership(id, firm, 'owner');
  owner = {
    id,
    cred: await loginAs(app, {
      personId: id,
      firmId: firm,
      role: 'owner',
      kind: 'pc',
      deviceId: randomUUID(),
    }),
  };
  // three broadcasts (home, an announcement, a product that is gone) and an older launch notice
  for (const [k, type, opens, ref] of [
    ['H', 'broadcast', 'home', null],
    ['A', 'announcement', 'home', null],
    ['P', 'broadcast', 'product', 'NO-SUCH-ITEM'],
  ] as const)
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, body, opens, broadcast_type, created_at)
       VALUES ($1, 'broadcast', $2, $3, $4, 'A short text', $5, $6, $7)`,
      [firm, `broadcast:${code}${k}`, ref, `Compat ${k}`, opens, type, new Date(clock - 2000)],
    );
  await seed.sync.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, brand, name, created_at)
     SELECT $1, 'launch', $2, i.code, 'Synthobrand', 'Old launch', $3 FROM catalogue.item i LIMIT 1`,
    [firm, `launch:${code}`, new Date(clock - 3000)],
  );
});
afterAll(async () => {
  await seed.sync.query(`DELETE FROM dealer.notification WHERE event_key LIKE $1`, [`%${code}%`]);
  await seed.sync.query('DELETE FROM catalogue.notify_settings');
  await app.close();
  await seed.close();
});

describe('installed 1.0.1 apps keep working (strict parsing)', () => {
  it('the wire schemas are the frozen 1.0.1 ones: kinds and link pages unchanged; push data is {n, firm}', () => {
    expect(WireNotificationKind.options).toEqual(OldKind.options);
    const pages = (u: typeof OldLink | typeof NewLink) =>
      u.options.map((o) => (o.shape.page as unknown as { value: string }).value);
    expect(pages(NewLink)).toEqual(pages(OldLink));
    expect(Object.keys(PushData.shape).sort()).toEqual(['firm', 'n']);
    expect(PushData.safeParse({ n: randomUUID(), firm: randomUUID(), extra: 1 }).success).toBe(
      false,
    );
  });

  it('a 1.0.1 app (and the web) parses the notification list with broadcasts in it: each a letter notice with a known link', async () => {
    for (const v of ['1.0.1', '1.0.0', undefined]) {
      const r = await get('/v1/notifications', v);
      expect(r.statusCode, r.body).toBe(200);
      const d = OldList.parse(r.json()).data;
      const b = d.items.filter((i) => i.title.startsWith('Compat '));
      expect(b.map((i) => i.title).sort(), String(v)).toEqual(['Compat A', 'Compat H', 'Compat P']);
      for (const i of b) {
        expect(i.kind).toBe('letter');
        expect(i.body).toBe('A short text');
        // home and a gone product: a page the 1.0.1 phone has no screen for (the tap stays)
        expect(i.link).toEqual({ page: 'deliveries' });
      }
      expect(r.body).not.toMatch(/broadcast|announcement|"home"|scheme/);
      // the shared (current) schema reads the same answer
      NewList.parse(r.json());
    }
  });

  it('the unread count matches the list; "mark all read" from a 1.0.1 app answers in the frozen shape', async () => {
    const list = OldList.parse((await get('/v1/notifications', '1.0.1')).json()).data;
    const count = OldCount.parse((await get('/v1/notifications/count', '1.0.1')).json()).data;
    expect(count.unread).toBe(list.unread);
    expect(list.unread).toBeGreaterThanOrEqual(3);
    const r = await app.inject({
      method: 'POST',
      url: '/v1/notifications/read',
      headers: { ...headers('1.0.1'), 'x-portal-csrf': '1', origin: ORIGIN },
      payload: { all: true },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(OldCount.parse(r.json()).data.unread).toBe(0);
    await seed.sync.query(`DELETE FROM dealer.notification_read WHERE person_id = $1`, [owner.id]);
  });

  it('the alert settings list no new group and pass the frozen schema', async () => {
    const r = await get('/v1/notifications/prefs', '1.0.1');
    expect(r.statusCode, r.body).toBe(200);
    const d = OldPrefs.parse(r.json()).data;
    // exactly main's groups (deliveries are off in this app's config): nothing for broadcasts
    expect(d.categories).toEqual(['documents', 'payments', 'offers', 'launches', 'orders']);
  });

  it("GroNext's settings feed changes no answer's shape: with a row (all on) every answer is byte-identical; a type off only drops its notices", async () => {
    const urls = [
      '/v1/notifications',
      '/v1/notifications/count',
      '/v1/notifications/prefs',
      '/v1/me',
    ];
    const before = new Map<string, string>();
    for (const u of urls) {
      const r = await get(u, '1.0.1');
      expect(r.statusCode, u).toBe(200);
      before.set(u, shape(r.body));
    }
    await seed.sync.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, quiet_from, quiet_to, broadcast_daily_cap)
       VALUES (true, now(), $1::jsonb, 1260, 540, 2)`,
      [
        JSON.stringify(
          Object.fromEntries(
            ['invoice', 'launch', 'letter', 'broadcast', 'announcement', 'scheme_new'].map((k) => [
              k,
              { push: true, in_app: true, show_amounts: true },
            ]),
          ),
        ),
      ],
    );
    for (const u of urls) expect(shape((await get(u, '1.0.1')).body), u).toBe(before.get(u));
    // a type switched off for the in-app list: the same shape, fewer items
    await seed.sync.query(
      `UPDATE catalogue.notify_settings
          SET types = types || '{"broadcast":{"push":true,"in_app":false,"show_amounts":false}}'`,
    );
    const d = OldList.parse((await get('/v1/notifications', '1.0.1')).json()).data;
    expect(d.items.map((i) => i.title).filter((t) => t.startsWith('Compat '))).toEqual([
      'Compat A',
    ]);
    OldPrefs.parse((await get('/v1/notifications/prefs', '1.0.1')).json());
    await seed.sync.query('DELETE FROM catalogue.notify_settings');
  });
});
