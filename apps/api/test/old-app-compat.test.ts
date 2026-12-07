import { randomUUID } from 'node:crypto';
import {
  NotificationCountResponse as NewCount,
  NotificationLink as NewLink,
  NotificationsResponse as NewList,
  NotifyPrefsResponse as NewPrefs,
  Permission,
  PushData,
  WireNotificationKind,
  istToday,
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

// The installed 1.0.1 apps parse every answer with strict schemas and reject an unknown value (the
// whole answer, not just the value). Broadcasts, GroNext's settings feed and schemes must change no
// shape they read: a broadcast is served to them as a `letter` notice with a link they know, a
// scheme notice and the `schemes` alert group are not served at all, and the settings row only
// filters what is listed. The web (no version header) and an app from 1.0.2 read the new values.
// The frozen schemas of main 212a43d (fixtures/app-1.0.1-notifications.ts) are the contract.
const clock = Date.now();
let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
let owner: { id: string; cred: string };
const code = `OLD${Date.now().toString(36)}`;

const put = (url: string, payload: unknown, version?: string) =>
  app.inject({
    method: 'PUT',
    url,
    headers: { ...headers(version), 'x-portal-csrf': '1', origin: ORIGIN },
    payload: payload as Record<string, unknown>,
  });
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
  // a live scheme with progress for the firm and a scheme notice
  const today = istToday(new Date(clock));
  const sc = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ($1, 'Compat scheme', 'price_support', 'active', $2::date - 5, $2::date + 5) RETURNING id`,
    [code, today],
  );
  await seed.sync.query(
    `INSERT INTO catalogue.scheme_slab (scheme_id, ord, support_per_unit) VALUES ($1, 0, 1000)`,
    [sc.rows[0]!.id],
  );
  await seed.sync.query(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())`,
    [firm, sc.rows[0]!.id],
  );
  await seed.sync.query(
    `INSERT INTO catalogue.scheme_sync_state (id, synced_at, schemes, progress) VALUES (true, $1, 1, 1)
     ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
    [new Date(clock)],
  );
  await seed.sync.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, scheme_event, created_at)
     VALUES ($1, 'scheme', $2, $3, 'Compat scheme', 'new', $4)`,
    [firm, `scheme:${code}:new`, code, new Date(clock - 1000)],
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
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await seed.sync.query('DELETE FROM catalogue.scheme_sync_state');
  await app.close();
  await seed.close();
});

describe('installed 1.0.1 apps keep working (strict parsing)', () => {
  it('the wire schemas are the frozen 1.0.1 ones: kinds and link pages unchanged; push data is {n, firm}', () => {
    expect(WireNotificationKind.options).toEqual(OldKind.options);
    const pages = (u: typeof OldLink | typeof NewLink) =>
      u.options.map((o) => (o.shape.page as unknown as { value: string }).value);
    // the shared link schema adds only what schemes and broadcasts open (served to new clients)
    expect(pages(NewLink)).toEqual([...pages(OldLink), 'scheme', 'home', 'brand']);
    expect(Object.keys(PushData.shape).sort()).toEqual(['firm', 'n']);
    expect(PushData.safeParse({ n: randomUUID(), firm: randomUUID(), extra: 1 }).success).toBe(
      false,
    );
  });

  it('a 1.0.1 app parses the notification list with broadcasts in it: each a letter notice with a known link, and no scheme notice', async () => {
    for (const v of ['1.0.1', '1.0.0', '0.9.9']) {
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
      expect(d.items.map((i) => i.kind as string)).not.toContain('scheme');
      // the shared (current) schema reads the same answer
      NewList.parse(r.json());
    }
  });

  it('the web (no header) and an app from 1.0.2 get the new kinds, links and group (the frozen schema would refuse them)', async () => {
    for (const v of [undefined, '1.0.2', '1.1.0']) {
      const r = await get('/v1/notifications', v);
      expect(r.statusCode).toBe(200);
      const list = NewList.parse(r.json()).data.items;
      expect(list.map((i) => i.kind)).toEqual(expect.arrayContaining(['scheme', 'broadcast']));
      expect(list.find((i) => i.kind === 'scheme')?.link).toEqual({ page: 'scheme', code });
      expect(list.find((i) => i.title === 'Compat H')?.link).toEqual({ page: 'home' });
      expect(OldList.safeParse(r.json()).success, String(v)).toBe(false);
      const p = await get('/v1/notifications/prefs', v);
      const prefs = NewPrefs.parse(p.json()).data;
      expect(prefs.categories).toContain('schemes');
      expect(OldPrefs.safeParse(p.json()).success, String(v)).toBe(false);
    }
  });

  it('the unread count of a 1.0.1 app counts only what its list shows; the web also counts the scheme notice', async () => {
    const oldCount = OldCount.parse((await get('/v1/notifications/count', '1.0.1')).json()).data
      .unread;
    const newCount = NewCount.parse((await get('/v1/notifications/count')).json()).data.unread;
    const oldList = OldList.parse((await get('/v1/notifications', '1.0.1')).json()).data;
    expect(oldCount).toBe(oldList.unread);
    expect(newCount).toBe(oldCount + 1);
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
    // the scheme notice was never shown to that app: still unread on the web / 1.0.2
    expect(NewCount.parse((await get('/v1/notifications/count')).json()).data.unread).toBe(1);
    await seed.sync.query(`DELETE FROM dealer.notification_read WHERE person_id = $1`, [owner.id]);
  });

  it('the alert settings list no new group and pass the frozen schema', async () => {
    const r = await get('/v1/notifications/prefs', '1.0.1');
    expect(r.statusCode, r.body).toBe(200);
    const d = OldPrefs.parse(r.json()).data;
    // exactly main's groups (deliveries are off in this app's config): nothing for broadcasts
    expect(d.categories).toEqual(['documents', 'payments', 'offers', 'launches', 'orders']);
    expect(d.on).not.toContain('schemes');
    // an old app saves only the groups it knows; the new group is kept as it was
    const saved = await put('/v1/notifications/prefs', { on: ['documents'], quiet: null }, '1.0.1');
    expect(saved.statusCode, saved.body).toBe(200);
    OldPrefs.parse(saved.json());
    const row = await seed.admin.query<{ enabled: string[] }>(
      'SELECT enabled FROM dealer.notify_pref WHERE firm_id = $1 AND person_id = $2',
      [firm, owner.id],
    );
    expect(row.rows[0]?.enabled).toEqual(expect.arrayContaining(['documents', 'schemes']));
    await seed.admin.query('DELETE FROM dealer.notify_pref WHERE firm_id = $1', [firm]);
  });

  it('answers that 1.0.1 reads and that schemes did not touch keep their shape: roles and permissions; no scheme field in existing answers', async () => {
    expect(Permission.options).toEqual([
      'credit.view',
      'deliveries.view',
      'documents.list',
      'documents.pdf',
      'receipts.view',
      'self.manage',
      'catalogue.view',
      'catalogue.price',
      'team.view',
      'issues.report',
      'notifications.view',
      'orders.place',
      'orders.view',
      'letters.view',
      'announcements.view',
    ]);
    for (const url of ['/v1/me', '/v1/catalogue/home', '/v1/notifications/count']) {
      const r = await get(url, '1.0.1');
      if (r.statusCode === 200) expect(r.body, url).not.toMatch(/scheme|broadcast/i);
    }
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
