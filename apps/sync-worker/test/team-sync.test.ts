import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TeamFeed, TeamFeedFirm } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected, SourceUnavailable } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import { sign } from '../src/provisioning/signature.js';
import { FixtureTeamSource, HttpTeamSource, type TeamSource } from '../src/team/source.js';
import { TeamSync } from '../src/team/sync.js';
import { useIsolatedDatabase, withoutIds } from './helpers/db.js';

// Fixed clock. Every firm, name and territory is synthetic.
const NOW = new Date('2026-11-22T06:00:00.000Z');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);
const code = (n: number) => `TT-${tag}-${n}`;
const firmIds: string[] = [];
let personId: string;

class MemorySource implements TeamSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const firm = (n: number, o: Partial<TeamFeedFirm> = {}): TeamFeedFirm => ({
  cardCode: code(n),
  territory: 'Ahmedabad West',
  buys: ['IT', 'CE'],
  salesPerson: { name: 'Ravi Patel' },
  territoryOwners: null,
  issues: [],
  ...o,
});
const doc = (firms: TeamFeedFirm[]): TeamFeed => ({
  v: 1,
  kind: 'team',
  generatedAt: NOW.toISOString(),
  firms,
});

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_team');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  for (const n of [1, 2, 3]) {
    const id = randomUUID();
    firmIds.push(id);
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', $3)`,
      [id, code(n), n !== 3],
    );
  }
  personId = randomUUID();
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'T', 'active')`,
    [personId, `+9100${Date.now() % 1e8}`],
  );
});
afterAll(async () => {
  await sync.query('DELETE FROM dealer.partner_issue WHERE firm_id = ANY($1)', [firmIds]);
  await sync.query('DELETE FROM dealer.team_contact WHERE firm_id = ANY($1)', [firmIds]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personId]);
  await sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [firmIds]);
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE dealer.team_contact, audit.alert');
  await admin.query('DELETE FROM dealer.partner_issue');
});

const run = (source: TeamSource, now = NOW) =>
  new TeamSync({ pool: sync, source, log, now: () => now }).run();
const contacts = async () =>
  (
    await admin.query<{
      firm_id: string;
      territory: string | null;
      buys: string[];
      sales_person: string | null;
      has_map: boolean;
      owner_it: string | null;
      owner_ce: string | null;
      owner_sda: string | null;
    }>(
      `SELECT firm_id, territory, buys, sales_person, has_map, owner_it, owner_ce, owner_sda
         FROM dealer.team_contact ORDER BY firm_id`,
    )
  ).rows;
const alerts = async () =>
  (await admin.query<{ code: string; detail: unknown }>('SELECT code, detail FROM audit.alert'))
    .rows;

describe('TeamSync', () => {
  it('stores activated firms only, names as names, and replaces on every run', async () => {
    const src = new MemorySource();
    src.value = doc([
      firm(1, { territoryOwners: { IT: { name: 'Meera Shah' }, CE: null, SDA: null } }),
      firm(2, { territory: null, buys: [], salesPerson: null }),
      firm(3), // not activated
      firm(99), // unknown card code
    ]);
    expect(await run(src)).toEqual({ outcome: 'ok', firms: 2, refused: 0, statuses: 0 });
    const rows = await contacts();
    const one = rows.find((r) => r.firm_id === firmIds[0]);
    expect(one).toMatchObject({
      territory: 'Ahmedabad West',
      buys: ['IT', 'CE'],
      sales_person: 'Ravi Patel',
      has_map: true,
      owner_it: 'Meera Shah',
      owner_ce: null,
    });
    expect(rows.find((r) => r.firm_id === firmIds[1])).toMatchObject({
      territory: null,
      buys: [],
      sales_person: null,
      has_map: false,
    });
    expect(rows.some((r) => r.firm_id === firmIds[2])).toBe(false);

    // the next good run no longer lists firm 2: its row goes (the card shows the desks)
    src.value = doc([firm(1, { salesPerson: { name: 'Arjun Rao' } })]);
    await run(src);
    expect((await contacts()).map((r) => [r.firm_id, r.sales_person])).toEqual([
      [firmIds[0], 'Arjun Rao'],
    ]);
  });

  it('a name that is a phone number, a link or markup is dropped and alerted by code only', async () => {
    const src = new MemorySource();
    src.value = doc([
      firm(1, {
        salesPerson: { name: 'Ravi 98250 12345' },
        territoryOwners: {
          IT: { name: '<b>Meera</b>' },
          CE: { name: '  Arjun   Rao ' },
          SDA: null,
        },
      }),
      firm(2, { territory: 'www.example.in' }),
    ]);
    const out = await run(src);
    expect(out).toMatchObject({ outcome: 'ok', firms: 2, refused: 2 });
    const rows = await contacts();
    expect(rows.find((r) => r.firm_id === firmIds[0])).toMatchObject({
      sales_person: null,
      owner_it: null,
      owner_ce: 'Arjun Rao',
    });
    expect(rows.find((r) => r.firm_id === firmIds[1])?.territory).toBeNull();
    const a = await alerts();
    expect(a.map((x) => x.code)).toEqual(['team_text_refused']);
    expect(withoutIds(JSON.stringify(a[0]?.detail))).not.toMatch(/98250|Meera|example/);
    expect(withoutIds(lines.join(''))).not.toMatch(/98250|Meera|Ravi/);
  });

  it('no spelling of a mobile number gets through as a name or a territory', async () => {
    const src = new MemorySource();
    const names = [
      'Ravi 98250/12345',
      'Ravi 98250\u201312345',
      'Ravi \u096f\u096e\u0968\u096b\u0966\u0967\u0968\u0969\u096a\u096b',
      'Ravi \uff19\uff18\uff12\uff15\uff10\uff11\uff12\uff13\uff14\uff15',
      'Ravi 98250 x 12345',
      'Ravi 98250_12345',
    ];
    for (const name of names) {
      src.value = doc([
        firm(1, {
          salesPerson: { name },
          territory: name,
          territoryOwners: { IT: { name }, CE: { name: 'Arjun Rao (CE)' }, SDA: null },
        }),
      ]);
      expect(await run(src), name).toMatchObject({ outcome: 'ok', refused: 1 });
      expect((await contacts())[0], name).toMatchObject({
        territory: null,
        sales_person: null,
        owner_it: null,
        owner_ce: 'Arjun Rao (CE)',
      });
    }
  });

  it('rejects the whole run on a bad shape, a stock key or a duplicate; old data stays', async () => {
    const src = new MemorySource();
    src.value = doc([firm(1)]);
    await run(src);
    for (const bad of [
      { ...doc([firm(1)]), extra: true },
      doc([{ ...firm(1), salesPerson: { name: 'Ravi', mobile: '+919825012345' } } as never]),
      { ...doc([firm(1)]), firms: [{ ...firm(1), stockQty: 1 }] },
      doc([firm(1), firm(1)]),
      { ...doc([]), kind: 'offers' },
    ]) {
      src.value = bad;
      expect((await run(src)).outcome).toBe('rejected');
    }
    expect((await contacts()).map((r) => r.sales_person)).toEqual(['Ravi Patel']);
    // one alert a day, carrying key paths, never values
    const a = await alerts();
    expect(a.map((x) => x.code)).toEqual(['team_feed_rejected']);
    expect(JSON.stringify(a)).not.toMatch(/9825012345/);
  });

  it('a source rejection is a rejected run; an unreachable feed alerts only when stale', async () => {
    const src = new MemorySource();
    src.error = new FeedRejected('bad_signature');
    expect(await run(src)).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    await admin.query('TRUNCATE audit.alert');

    src.error = undefined;
    src.value = doc([firm(1)]);
    await run(src);
    src.error = new SourceUnavailable(503);
    await expect(run(src, new Date(NOW.getTime() + 60 * 60_000))).rejects.toBeInstanceOf(
      SourceUnavailable,
    );
    expect(await alerts()).toEqual([]);
    await expect(run(src, new Date(NOW.getTime() + 3 * 3_600_000))).rejects.toBeInstanceOf(
      SourceUnavailable,
    );
    expect((await alerts()).map((x) => x.code)).toEqual(['team_stale']);
  });

  it('applies issue statuses to the same firm only', async () => {
    const mk = async (f: string) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body, created_at)
           VALUES ($1, $2, 'owner', 'delivery', 'Delivery not received yet',
                   '2026-11-22T04:00:00Z') RETURNING id`,
          [f, personId],
        )
      ).rows[0]!.id;
    const a = await mk(firmIds[0]!);
    const b = await mk(firmIds[1]!);
    const src = new MemorySource();
    const at = '2026-11-22T05:00:00Z';
    src.value = doc([
      firm(1, {
        issues: [
          { id: a, status: 'in_progress', updatedAt: at },
          // firm 2's issue listed under firm 1: ignored
          { id: b, status: 'resolved', updatedAt: at },
        ],
      }),
      firm(2),
    ]);
    expect(await run(src)).toMatchObject({ outcome: 'ok', statuses: 1 });
    const st = await admin.query<{ id: string; status: string; status_at: Date }>(
      'SELECT id, status, status_at FROM dealer.partner_issue WHERE id = ANY($1)',
      [[a, b]],
    );
    expect(st.rows.find((r) => r.id === a)).toMatchObject({ status: 'in_progress' });
    expect(st.rows.find((r) => r.id === a)?.status_at.toISOString()).toBe(
      '2026-11-22T05:00:00.000Z',
    );
    expect(st.rows.find((r) => r.id === b)?.status).toBe('open');
    // the same status again changes nothing
    expect(await run(src)).toMatchObject({ statuses: 0 });
    // a time from a wrong clock stays inside the report's life: not after this run, not before
    // the report was sent
    const at2 = async (status: 'open' | 'resolved', updatedAt: string) => {
      src.value = doc([firm(1, { issues: [{ id: a, status, updatedAt }] }), firm(2)]);
      await run(src);
      const r = await admin.query<{ status_at: Date }>(
        'SELECT status_at FROM dealer.partner_issue WHERE id = $1',
        [a],
      );
      return r.rows[0]!.status_at.toISOString();
    };
    expect(await at2('resolved', '2031-01-01T00:00:00Z')).toBe(NOW.toISOString());
    expect(await at2('open', '2020-01-01T00:00:00Z')).toBe('2026-11-22T04:00:00.000Z');
  });

  it('a second run while one holds the lock is busy', async () => {
    const c = await sync.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('team_sync'))`);
      const src = new MemorySource();
      src.value = doc([]);
      expect(await run(src)).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('team_sync'))`);
      c.release();
    }
  });
});

describe('team sources', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('fixture team source reads team.json, in development and test only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'team-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'team.json'), '{"v":1,"kind":"team"}');
    expect(await new FixtureTeamSource(dir, 'test').feed()).toEqual({ v: 1, kind: 'team' });
    expect(() => new FixtureTeamSource(dir, 'production')).toThrow(/development or test/);
    writeFileSync(join(dir, 'team.json'), '{nope');
    await expect(new FixtureTeamSource(dir, 'test').feed()).rejects.toBeInstanceOf(FeedRejected);
  });

  it('http team source verifies the catalogue signature and refuses redirects', async () => {
    const key = Buffer.alloc(32, 9);
    const body = JSON.stringify(doc([]));
    const ts = String(Math.floor(Date.now() / 1000));
    const ev = randomUUID();
    const headers = {
      'x-catalogue-key-id': 'k1',
      'x-catalogue-timestamp': ts,
      'x-catalogue-event-id': ev,
      'x-catalogue-signature': sign(key, 'k1', ts, ev, Buffer.from(body)),
    };
    const inits: RequestInit[] = [];
    const ok: typeof fetch = (_u, init) => {
      inits.push(init ?? {});
      return Promise.resolve(new Response(body, { status: 200, headers }));
    };
    const src = (f: typeof fetch, k = key) =>
      new HttpTeamSource({
        url: 'https://sc.example.test/team',
        keys: new Map([['k1', k]]),
        fetch: f,
      });
    expect(await src(ok).feed()).toEqual(JSON.parse(body));
    expect(inits[0]?.redirect).toBe('error');
    await expect(src(ok, Buffer.alloc(32, 1)).feed()).rejects.toBeInstanceOf(FeedRejected);
  });
});
