import { Me } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PushOfferService } from '../src/push/push-offer.service.js';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Plan 15 (Ruling 314): push is offered only while the API setting is on AND the worker's
// heartbeat is fresh with a live (or, outside production, fake) mode. Synthetic rows only.
const KEY = 'B'.repeat(87);

let app: NestFastifyApplication;
let off: NestFastifyApplication;
let seed: Seeder;
let firm: string;

beforeAll(async () => {
  await useIsolatedDatabase('push_offer');
  seed = await Seeder.open();
  app = await makeApp({ PUSH_APP: 'on', PUSH_WEB: 'on' });
  off = await makeApp({ PUSH_APP: 'off', PUSH_WEB: 'off' });
  firm = await seed.firm();
});
afterAll(async () => {
  await Promise.all([app.close(), off.close()]);
  await seed.close();
});
beforeEach(async () => {
  await seed.admin.query('TRUNCATE core.push_channel');
  app.get(PushOfferService).clear();
  off.get(PushOfferService).clear();
});

async function beat(app: string, web: string, key: string | null, minutesAgo = 0) {
  await seed.sync.query(
    `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
     VALUES ('app', $1, NULL, now() - make_interval(mins => $4)),
            ('web', $2, $3, now() - make_interval(mins => $4))`,
    [app, web, key, minutesAgo],
  );
}

async function me(a: NestFastifyApplication, transport: 'cookie' | 'bearer'): Promise<Me> {
  const personId = await seed.person();
  await seed.membership(personId, firm, 'owner');
  const cred = await loginAs(a, {
    personId,
    firmId: firm,
    role: 'owner',
    kind: 'phone',
    transport,
  });
  const res = await a.inject({
    method: 'GET',
    url: '/v1/me',
    headers:
      transport === 'bearer' ? { authorization: cred } : { cookie: cred, 'user-agent': CHROME_UA },
  });
  expect(res.statusCode).toBe(200);
  return Me.parse(res.json());
}

describe('push offer (Ruling 314)', () => {
  it('offer: no heartbeat, a stale heartbeat or mode off means not offered', async () => {
    const s = app.get(PushOfferService);
    expect((await s.for('app')).offered).toBe(false);
    await beat('live', 'live', KEY, 6);
    s.clear();
    expect((await s.for('app')).offered).toBe(false);
    expect((await s.for('web')).offered).toBe(false);
    await seed.admin.query('TRUNCATE core.push_channel');
    await beat('off', 'off', null);
    s.clear();
    expect(await s.anyOffered()).toBe(false);
  });

  it('offer: a fresh live heartbeat is offered; a live web channel needs its public key', async () => {
    const s = app.get(PushOfferService);
    await beat('live', 'live', null);
    expect(await s.for('app')).toEqual({ offered: true, mode: 'live', vapidPublicKey: null });
    expect((await s.for('web')).offered).toBe(false);
    await seed.admin.query('TRUNCATE core.push_channel');
    await beat('off', 'live', KEY);
    s.clear();
    expect(await s.for('web')).toEqual({ offered: true, mode: 'live', vapidPublicKey: KEY });
    expect((await s.for('app')).offered).toBe(false);
  });

  it('offer: the API setting off wins over a live heartbeat', async () => {
    await beat('live', 'live', KEY);
    expect(await off.get(PushOfferService).anyOffered()).toBe(false);
  });

  it('offer: a fake heartbeat counts outside production only', async () => {
    await beat('fake', 'fake', null);
    expect((await app.get(PushOfferService).for('web')).mode).toBe('fake');
    const prodLike = app.get(PushOfferService) as unknown as {
      cfg: { push: { allowFake: boolean } };
    };
    const before = prodLike.cfg.push.allowFake;
    prodLike.cfg.push = { ...prodLike.cfg.push, allowFake: false };
    try {
      app.get(PushOfferService).clear();
      expect(await app.get(PushOfferService).anyOffered()).toBe(false);
    } finally {
      prodLike.cfg.push = { ...prodLike.cfg.push, allowFake: before };
    }
  });

  it('me: features.push follows the caller own channel (bearer = app, cookie = web)', async () => {
    await beat('off', 'fake', null);
    expect((await me(app, 'cookie')).features.push).toBe(true);
    expect((await me(app, 'bearer')).features.push).toBe(false);
    await seed.admin.query('TRUNCATE core.push_channel');
    await beat('fake', 'off', null);
    app.get(PushOfferService).clear();
    expect((await me(app, 'cookie')).features.push).toBe(false);
    expect((await me(app, 'bearer')).features.push).toBe(true);
    expect((await me(off, 'bearer')).features.push).toBe(false);
  });
});
