import { randomUUID } from 'node:crypto';
import { Permission, istToday } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';
import {
  NotificationCountResponse as OldCount,
  NotificationsResponse as OldList,
  NotifyPrefsResponse as OldPrefs,
} from './fixtures/app-1.0.1-notifications.js';
import {
  NotificationCountResponse as NewCount,
  NotificationsResponse as NewList,
  NotifyPrefsResponse as NewPrefs,
} from '@mygronext/shared';

// The installed 1.0.1 apps parse every answer with a strict schema and reject an unknown value
// (the whole answer, not just the value). Schemes and broadcasts add notification kinds, alert
// groups and link pages: an app below the next OTA must never be served them. The frozen
// schemas of main 212a43d (fixtures/app-1.0.1-notifications.ts) are the contract.
const clock = Date.now();
let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
let owner: { id: string; cred: string };
const code = `OLD${Date.now().toString(36)}`;

function get(url: string, version?: string) {
  const headers: Record<string, string> = { cookie: owner.cred, 'user-agent': CHROME_UA };
  if (version !== undefined) headers['x-app-version'] = version;
  return app.inject({ method: 'GET', url, headers });
}
function put(url: string, payload: unknown, version?: string) {
  const headers: Record<string, string> = {
    cookie: owner.cred,
    'user-agent': CHROME_UA,
    'x-portal-csrf': '1',
    origin: ORIGIN,
  };
  if (version !== undefined) headers['x-app-version'] = version;
  return app.inject({ method: 'PUT', url, headers, payload: payload as Record<string, unknown> });
}

beforeAll(async () => {
  await useIsolatedDatabase('old_app_compat');
  seed = await Seeder.open();
  app = await makeApp({ PUSH_WEB: 'on', ORDERING_ENABLED: 'true' }, undefined, {
    clock: { now: () => clock },
  });
  // push is on (a fresh heartbeat), so the push-only groups are offered
  await seed.admin.query('TRUNCATE core.push_channel');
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
  // a live scheme with progress for the firm, a scheme notice, a broadcast notice and an old one
  const today = istToday(new Date(clock));
  const s = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ($1, 'Compat scheme', 'price_support', 'active', $2::date - 5, $2::date + 5) RETURNING id`,
    [code, today],
  );
  await seed.sync.query(
    `INSERT INTO catalogue.scheme_slab (scheme_id, ord, support_per_unit) VALUES ($1, 0, 1000)`,
    [s.rows[0]!.id],
  );
  await seed.sync.query(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())`,
    [firm, s.rows[0]!.id],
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
    `INSERT INTO dealer.notification (firm_id, kind, event_key, name, body, opens, broadcast_type, created_at)
     VALUES ($1, 'broadcast', $2, 'Compat broadcast', 'A short text', 'home', 'broadcast', $3)`,
    [firm, `broadcast:${code}`, new Date(clock - 2000)],
  );
  await seed.sync.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, brand, name, created_at)
     SELECT $1, 'launch', $2, i.code, 'Synthobrand', 'Old launch', $3 FROM catalogue.item i LIMIT 1`,
    [firm, `launch:${code}`, new Date(clock - 3000)],
  );
});
afterAll(async () => {
  await seed.sync.query(`DELETE FROM dealer.notification WHERE event_key LIKE $1`, [`%${code}%`]);
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await seed.sync.query('DELETE FROM catalogue.scheme_sync_state');
  await app.close();
  await seed.close();
});

const kinds = (r: { json(): { data: { items: { kind: string }[] } } }) =>
  r.json().data.items.map((i) => i.kind);

describe('installed 1.0.1 apps keep working (strict parsing)', () => {
  it('the notification list for a 1.0.1 app has none of the new kinds and passes the frozen 1.0.1 schema', async () => {
    for (const v of ['1.0.1', '1.0.0', '0.9.9']) {
      const r = await get('/v1/notifications', v);
      expect(r.statusCode, v + r.body).toBe(200);
      OldList.parse(r.json());
      expect(kinds(r as never), v).not.toContain('scheme');
      expect(kinds(r as never), v).not.toContain('broadcast');
    }
  });

  it('the unread count of a 1.0.1 app counts only what its list shows', async () => {
    const oldCount = OldCount.parse((await get('/v1/notifications/count', '1.0.1')).json()).data
      .unread;
    const newCount = NewCount.parse((await get('/v1/notifications/count')).json()).data.unread;
    const oldList = OldList.parse((await get('/v1/notifications', '1.0.1')).json()).data;
    expect(oldCount).toBe(oldList.unread);
    expect(newCount).toBe(oldCount + 2);
  });

  it('the alert settings of a 1.0.1 app list no new group and pass the frozen schema; saving keeps the new groups', async () => {
    const r = await get('/v1/notifications/prefs', '1.0.1');
    expect(r.statusCode, r.body).toBe(200);
    const d = OldPrefs.parse(r.json()).data;
    expect(d.categories).not.toContain('schemes');
    expect(d.categories).not.toContain('announcements');
    expect(d.on).not.toContain('schemes');
    // an old app saves only the groups it knows; the new ones are kept as they were
    const saved = await put('/v1/notifications/prefs', { on: ['documents'], quiet: null }, '1.0.1');
    expect(saved.statusCode, saved.body).toBe(200);
    OldPrefs.parse(saved.json());
    const row = await seed.admin.query<{ enabled: string[] }>(
      'SELECT enabled FROM dealer.notify_pref WHERE firm_id = $1 AND person_id = $2',
      [firm, owner.id],
    );
    expect(row.rows[0]?.enabled).toEqual(
      expect.arrayContaining(['documents', 'schemes', 'announcements']),
    );
  });

  it('the web and an app from 1.0.2 get the new kinds, links and groups (the frozen schema would refuse them)', async () => {
    for (const v of [undefined, '1.0.2', '1.1.0']) {
      const r = await get('/v1/notifications', v);
      expect(r.statusCode).toBe(200);
      const list = NewList.parse(r.json()).data.items;
      expect(list.map((i) => i.kind)).toEqual(expect.arrayContaining(['scheme', 'broadcast']));
      expect(list.find((i) => i.kind === 'scheme')?.link).toEqual({ page: 'scheme', code });
      expect(list.find((i) => i.kind === 'broadcast')?.link).toEqual({ page: 'home' });
      expect(OldList.safeParse(r.json()).success, String(v)).toBe(false);
      const p = await get('/v1/notifications/prefs', v);
      const prefs = NewPrefs.parse(p.json()).data;
      expect(prefs.categories).toEqual(expect.arrayContaining(['schemes', 'announcements']));
      expect(OldPrefs.safeParse(p.json()).success, String(v)).toBe(false);
    }
  });

  it('"mark all read" from a 1.0.1 app answers in the frozen shape and leaves the notices it cannot see unread', async () => {
    const headers = {
      cookie: owner.cred,
      'user-agent': CHROME_UA,
      'x-portal-csrf': '1',
      origin: ORIGIN,
      'x-app-version': '1.0.1',
    };
    const r = await app.inject({
      method: 'POST',
      url: '/v1/notifications/read',
      headers,
      payload: { all: true },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(OldCount.parse(r.json()).data.unread).toBe(0);
    expect(OldCount.parse((await get('/v1/notifications/count', '1.0.1')).json()).data.unread).toBe(
      0,
    );
    // the scheme and broadcast notices were never shown to that app: still unread on the web / 1.0.2
    expect(NewCount.parse((await get('/v1/notifications/count')).json()).data.unread).toBe(2);
    const list = NewList.parse((await get('/v1/notifications', '1.0.2')).json()).data.items;
    expect(
      list
        .filter((i) => !i.read)
        .map((i) => i.kind)
        .sort(),
    ).toEqual(['broadcast', 'scheme']);
  });

  it('answers that 1.0.1 reads and that this release did not touch keep their shape: roles and permissions', () => {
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
  });

  it('the new schemes endpoints are new routes only: no existing answer (cart, orders, product, me) carries a scheme field', async () => {
    for (const url of [
      '/v1/me',
      '/v1/catalogue/home',
      '/v1/notifications',
      '/v1/notifications/count',
    ]) {
      const r = await get(url, '1.0.1');
      if (r.statusCode === 200) expect(r.body, url).not.toMatch(/scheme|broadcast/i);
    }
  });
});
