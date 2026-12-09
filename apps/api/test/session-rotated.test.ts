// Ruling 543: a session id replaced by a firm switch is "replaced", not "ended". These are the
// bug-hunt proofs of 09-12-2026 (H1, H2, H5, H7 and M3) turned round: each asserted the fault
// and now asserts the fix.
import { randomUUID } from 'node:crypto';
import {
  ApiErrorBody,
  FAKE_APP_TOKEN_PREFIX,
  SESSION_COOKIE,
  SESSION_ROTATED,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PushOfferService } from '../src/push/push-offer.service.js';
import { PushRepo } from '../src/push/push.repo.js';
import { Infra } from '../src/infra.js';
import { makeApp, ORIGIN } from './helpers.js';
import { testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

let app: NestFastifyApplication;
const logLines: string[] = [];
let seed: Seeder;
let firmA: string;
let firmB: string;
let firmC: string;

beforeAll(async () => {
  await useIsolatedDatabase('session_rotated');
  seed = await Seeder.open();
  app = await makeApp(
    { PUSH_APP: 'on', PUSH_WEB: 'on' },
    { write: (line: string) => void logLines.push(line) },
  );
  firmA = await seed.firm();
  firmB = await seed.firm();
  firmC = await seed.firm();
  const syncedAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
  for (const [f, o] of [
    [firmA, '100'],
    [firmB, '200'],
    [firmC, '300'],
  ] as const)
    await seed.snapshot(f, { outstanding: o, overdue: '1', syncedAt });
  await seed.admin.query('TRUNCATE core.push_channel');
  await seed.sync.query(
    `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
     VALUES ('app', 'fake', NULL, now()), ('web', 'fake', NULL, now())`,
  );
  app.get(PushOfferService).clear();
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

function call(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  bearer: string,
  payload?: unknown,
) {
  const headers: Record<string, string> = { authorization: bearer };
  if (method !== 'GET') headers['x-portal-csrf'] = '1';
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as object }),
  });
}

async function multiFirmPhone(): Promise<{ p: string; bearer: string }> {
  const p = await seed.person('active', toE164(testMobile()));
  for (const f of [firmA, firmB, firmC]) await seed.membership(p, f, 'owner');
  const bearer = await loginAs(app, {
    personId: p,
    firmId: firmA,
    role: 'owner',
    kind: 'phone',
    deviceId: randomUUID(),
    transport: 'bearer',
  });
  return { p, bearer };
}

const auditCount = async (personId: string, action: string): Promise<number> => {
  const r = await seed.admin.query<{ n: string }>(
    'SELECT count(*) AS n FROM audit.event WHERE actor_person_id = $1 AND action = $2',
    [personId, action],
  );
  return Number(r.rows[0]?.n ?? 0);
};

/** A promise and its resolver. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => undefined as void;
  const wait = new Promise<void>((r) => {
    open = r;
  });
  return { wait, open };
}

const tokenOf = (res: { json: () => unknown }) =>
  `Bearer ${(res.json() as { token: string }).token}`;
const firmOf = async (bearer: string): Promise<string> =>
  ((await call('GET', '/v1/me', bearer)).json() as { firm: { id: string } }).firm.id;

describe('a sid replaced by a firm switch (Ruling 543)', () => {
  it('a late request with the old bearer gets 401 session_rotated, not the 401 of an ended session', async () => {
    const a = await multiFirmPhone();
    const sw = await call('POST', '/v1/me/firm', a.bearer, { firmId: firmB });
    expect(sw.statusCode).toBe(200);
    const rotated = await call('GET', '/v1/notifications/count', a.bearer);
    expect(rotated.statusCode).toBe(401);
    expect(errorOf(rotated).code).toBe(SESSION_ROTATED);
    // No grace: the old bearer reads nothing, on any route, under either store.
    for (const url of ['/v1/me', '/v1/cart', '/v1/documents'])
      expect(errorOf(await call('GET', url, a.bearer)).code).toBe(SESSION_ROTATED);
    // The new bearer works, on the new store.
    expect(await firmOf(tokenOf(sw))).toBe(firmB);

    const b = await multiFirmPhone();
    expect((await call('POST', '/v1/auth/logout', b.bearer)).statusCode).toBe(204);
    const ended = await call('GET', '/v1/notifications/count', b.bearer);
    expect(ended.statusCode).toBe(401);
    expect(errorOf(ended).code).toBe('unauthenticated');
  });

  it('once the successor is logged out, the old bearer is plainly unauthenticated again', async () => {
    const a = await multiFirmPhone();
    const sw = await call('POST', '/v1/me/firm', a.bearer, { firmId: firmB });
    expect((await call('POST', '/v1/auth/logout', tokenOf(sw))).statusCode).toBe(204);
    const late = await call('GET', '/v1/notifications/count', a.bearer);
    expect(errorOf(late).code).toBe('unauthenticated');
    // and the switch cannot be replayed into a new session
    const replay = await call('POST', '/v1/me/firm', a.bearer, { firmId: firmB });
    expect(replay.statusCode).toBe(401);
    expect(errorOf(replay).code).toBe('unauthenticated');
  });

  it('the tombstone holds a hash for two minutes, never a sid', async () => {
    const a = await multiFirmPhone();
    const sw = await call('POST', '/v1/me/firm', a.bearer, { firmId: firmB });
    const redis = app.get(Infra).redis;
    const { createHash } = await import('node:crypto');
    const h = (sid: string) => createHash('sha256').update(sid).digest('hex');
    const oldSid = a.bearer.slice('Bearer '.length);
    const newSid = tokenOf(sw).slice('Bearer '.length);
    expect(await redis.get(`rotated:${h(oldSid)}`)).toBe(h(newSid));
    const ttl = await redis.pttl(`rotated:${h(oldSid)}`);
    expect(ttl).toBeGreaterThan(100_000);
    expect(ttl).toBeLessThanOrEqual(120_000);
    // after the window: an ended session, as before
    await redis.del(`rotated:${h(oldSid)}`);
    expect(errorOf(await call('GET', '/v1/me', a.bearer)).code).toBe('unauthenticated');
  });
});

describe('the switch whose answer was lost can be asked again (Ruling 543)', () => {
  it('the same switch with the old bearer returns a working bearer on that store; the one handed out before stops', async () => {
    const { p, bearer } = await multiFirmPhone();
    const lost = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    expect(lost.statusCode).toBe(200); // ...and never reaches the phone
    const again = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    expect(again.statusCode).toBe(200);
    expect(await firmOf(tokenOf(again))).toBe(firmB);
    // one live session only: the bearer of the lost answer was replaced by the replay
    expect(errorOf(await call('GET', '/v1/me', tokenOf(lost))).code).toBe(SESSION_ROTATED);
    // asked a third time, still with the first bearer: follows the chain
    const third = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    expect(third.statusCode).toBe(200);
    expect(await firmOf(tokenOf(third))).toBe(firmB);
    expect(await auditCount(p, 'firm.switch')).toBe(3);
  });

  it('a replay never switches anywhere else: another store, or a bad body, answers session_rotated', async () => {
    const { bearer } = await multiFirmPhone();
    const sw = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    const other = await call('POST', '/v1/me/firm', bearer, { firmId: firmC });
    expect(other.statusCode).toBe(401);
    expect(errorOf(other).code).toBe(SESSION_ROTATED);
    const bad = await call('POST', '/v1/me/firm', bearer, { firmId: 'nope' });
    expect(errorOf(bad).code).toBe(SESSION_ROTATED);
    // the live session is untouched by both
    expect(await firmOf(tokenOf(sw))).toBe(firmB);
  });

  it('a replay is refused once the person no longer belongs to that store', async () => {
    const { p, bearer } = await multiFirmPhone();
    await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    await seed.sync.query(
      "UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1 AND firm_id = $2",
      [p, firmB],
    );
    const again = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    expect([401, 403]).toContain(again.statusCode);
    expect((again.json() as { token?: string }).token).toBeUndefined();
  });
});

describe('two switches racing on the same bearer (bug hunt M1)', () => {
  it('one wins; the other answers 401 session_rotated, not 500, and writes no audit row', async () => {
    const { p, bearer } = await multiFirmPhone();
    const [r1, r2] = await Promise.all([
      call('POST', '/v1/me/firm', bearer, { firmId: firmB }),
      call('POST', '/v1/me/firm', bearer, { firmId: firmC }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 401]);
    const [winner, loser] = r1.statusCode === 200 ? [r1, r2] : [r2, r1];
    expect(errorOf(loser).code).toBe(SESSION_ROTATED);
    expect(await auditCount(p, 'firm.switch')).toBe(1);
    expect((await call('GET', '/v1/me', tokenOf(winner))).statusCode).toBe(200);
  });
});

describe('web: a late 401 for the old cookie does not delete the new cookie (bug hunt H3)', () => {
  const web = (method: 'GET' | 'POST', url: string, c: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: {
        cookie: c,
        'user-agent': CHROME_UA,
        ...(method === 'POST' && { 'x-portal-csrf': '1', origin: ORIGIN }),
      },
      ...(payload !== undefined && { payload }),
    });

  it('session_rotated carries no Set-Cookie; an ended session still clears the cookie', async () => {
    const p = await seed.person('active', toE164(testMobile()));
    for (const f of [firmA, firmB]) await seed.membership(p, f, 'owner');
    const cookie = await loginAs(app, { personId: p, firmId: firmA, role: 'owner', kind: 'pc' });
    const sw = await web('POST', '/v1/me/firm', cookie, { firmId: firmB });
    expect(sw.statusCode).toBe(200);
    const fresh = sw.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(fresh?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // A request the page sent in parallel with the old cookie, answered after the switch:
    const late = await web('GET', '/v1/notifications/count', cookie);
    expect(late.statusCode).toBe(401);
    expect(errorOf(late).code).toBe(SESSION_ROTATED);
    expect(late.headers['set-cookie']).toBeUndefined();
    // The lost-answer replay on the web sets the cookie again.
    const again = await web('POST', '/v1/me/firm', cookie, { firmId: firmB });
    expect(again.statusCode).toBe(200);
    const second = again.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(second?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second?.value).not.toBe(fresh?.value);
    // An ended session is still told to drop its cookie.
    const live = `${SESSION_COOKIE}=${second?.value ?? ''}`;
    expect((await web('POST', '/v1/auth/logout', live)).statusCode).toBe(204);
    const ended = await web('GET', '/v1/notifications/count', live);
    expect(errorOf(ended).code).toBe('unauthenticated');
    expect(ended.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
      value: '',
      maxAge: 0,
    });
  });
});

describe('log out everywhere vs a push registration on its way (bug hunt M3, Ruling 312)', () => {
  it('the registration that lands after the log out leaves no push row', async () => {
    const { p, bearer } = await multiFirmPhone();
    const g = gate();
    const entered = gate();
    const repo = app.get(PushRepo);
    const real = repo.put.bind(repo);
    const spy = vi.spyOn(repo, 'put').mockImplementationOnce(async (...a) => {
      entered.open();
      await g.wait;
      return real(...a);
    });
    try {
      const reg = call('PUT', '/v1/push/subscription', bearer, {
        platform: 'android',
        token: `${FAKE_APP_TOKEN_PREFIX}${'a'.repeat(40)}`,
      });
      await entered.wait;
      expect((await call('POST', '/v1/me/logout-all', bearer)).statusCode).toBe(204);
      g.open();
      expect((await reg).statusCode).toBe(401);
    } finally {
      spy.mockRestore();
    }
    const r = await seed.admin.query('SELECT 1 FROM auth.push_subscription WHERE person_id = $1', [
      p,
    ]);
    expect(r.rowCount).toBe(0);
  });

  it('a registration that crosses a firm switch keeps its row (the session lives on)', async () => {
    const { p, bearer } = await multiFirmPhone();
    const g = gate();
    const entered = gate();
    const repo = app.get(PushRepo);
    const real = repo.put.bind(repo);
    const spy = vi.spyOn(repo, 'put').mockImplementationOnce(async (...a) => {
      entered.open();
      await g.wait;
      return real(...a);
    });
    try {
      const reg = call('PUT', '/v1/push/subscription', bearer, {
        platform: 'android',
        token: `${FAKE_APP_TOKEN_PREFIX}${'b'.repeat(40)}`,
      });
      await entered.wait;
      expect((await call('POST', '/v1/me/firm', bearer, { firmId: firmB })).statusCode).toBe(200);
      g.open();
      expect((await reg).statusCode).toBe(200);
    } finally {
      spy.mockRestore();
    }
    const r = await seed.admin.query('SELECT 1 FROM auth.push_subscription WHERE person_id = $1', [
      p,
    ]);
    expect(r.rowCount).toBe(1);
  });
});

describe('request logs can be followed by device (bug hunt L3)', () => {
  it('a signed-in request is logged with a short device tag, the same before and after a switch, and never a sid', async () => {
    const { bearer } = await multiFirmPhone();
    logLines.length = 0;
    await call('GET', '/v1/notifications/count', bearer);
    const sw = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
    await call('GET', '/v1/notifications/count', tokenOf(sw));
    const done = logLines
      .map((l) => JSON.parse(l) as { msg?: string; dev?: string })
      .filter((l) => l.msg === 'request completed');
    expect(done).toHaveLength(3);
    const tags = new Set(done.map((l) => l.dev));
    expect(tags.size).toBe(1);
    expect([...tags][0]).toMatch(/^[0-9a-f]{8}$/);
    const all = logLines.join('\n');
    expect(all).not.toContain(bearer.slice('Bearer '.length));
    expect(all).not.toContain(tokenOf(sw).slice('Bearer '.length));
    // a request with no session carries no tag
    logLines.length = 0;
    await call('GET', '/v1/notifications/count', 'Bearer ' + 'x'.repeat(43));
    expect(logLines.some((l) => l.includes('"dev"'))).toBe(false);
  });
});
