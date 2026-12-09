import type { FeedAnnouncement } from '@mygronext/shared';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AnnouncementsSync } from '../src/announcements/sync.js';
import type { AnnouncementsSource } from '../src/announcements/source.js';
import { FeedRejected } from '../src/catalogue/source.js';
import { purgeFirmData } from '../src/account/sync.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 411: the SC-9 announcements feed -> catalogue.announcement, dealer.announcement_firm.
// Fixed clock: 2026-12-01 11:30 IST. Every firm and text is synthetic.
const NOW = new Date('2026-12-01T06:00:00.000Z');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const firm: Record<string, string> = {};
let person: string;

class MemorySource implements AnnouncementsSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const item = (code: string, o: Partial<FeedAnnouncement> = {}): FeedAnnouncement => ({
  code,
  text: 'Surat branch: orders after 6 PM are processed next working day',
  priority: 'normal',
  link: null,
  validFrom: '2026-11-30',
  validTill: '2026-12-07',
  publishedAt: '2026-11-30T09:12:00Z',
  audience: 'all',
  firms: [],
  ...o,
});
const doc = (items: unknown[]) => ({
  v: 1,
  kind: 'announcements',
  generatedAt: '2026-12-01T05:55:00Z',
  announcements: items,
});

const source = new MemorySource();
const run = () => new AnnouncementsSync({ pool: sync, source, log, now: () => NOW }).run();

const rows = async () =>
  (
    await admin.query<{
      code: string;
      priority: string;
      audience_all: boolean;
      link_target: string | null;
    }>('SELECT code, priority, audience_all, link_target FROM catalogue.announcement ORDER BY code')
  ).rows;
const firmsOf = async (code: string) =>
  (
    await admin.query<{ card_code: string }>(
      `SELECT f.card_code FROM dealer.announcement_firm af
         JOIN catalogue.announcement a ON a.id = af.announcement_id
         JOIN core.firm f ON f.id = af.firm_id
        WHERE a.code = $1 ORDER BY f.card_code`,
      [code],
    )
  ).rows.map((r) => r.card_code);
const alerts = async () =>
  (await admin.query<{ code: string }>('SELECT code FROM audit.alert ORDER BY at')).rows.map(
    (r) => r.code,
  );

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_announce');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  await admin.query('TRUNCATE core.firm, auth.person CASCADE');
  for (const [code, active] of [
    ['CA1', true],
    ['CA2', true],
    ['CA3', false],
  ] as const) {
    const id = randomUUID();
    firm[code] = id;
    await admin.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', $3)`,
      [id, code, active],
    );
  }
  person = randomUUID();
  await admin.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, '+919800000411', 'T', 'active')`,
    [person],
  );
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  source.error = undefined;
  await admin.query(
    'TRUNCATE catalogue.announcement, catalogue.announcement_sync_state, audit.alert CASCADE',
  );
});

describe('announcements sync (Ruling 411)', () => {
  it('stores all-firm and targeted announcements; the audience is the known active firms', async () => {
    source.value = doc([
      item('PA-1'),
      item('PA-2', { audience: 'firms', firms: ['CA1', 'CA3', 'NOPE'], priority: 'urgent' }),
    ]);
    expect(await run()).toEqual({ outcome: 'ok', announcements: 2, refused: 0 });
    expect(await rows()).toEqual([
      { code: 'PA-1', priority: 'normal', audience_all: true, link_target: null },
      { code: 'PA-2', priority: 'urgent', audience_all: false, link_target: null },
    ]);
    expect(await firmsOf('PA-1')).toEqual([]);
    expect(await firmsOf('PA-2')).toEqual(['CA1']);
    const state = await admin.query('SELECT announcements FROM catalogue.announcement_sync_state');
    expect(state.rows).toEqual([{ announcements: 2 }]);
  });

  it('a targeted one with no known active firm is not stored', async () => {
    source.value = doc([item('PA-3', { audience: 'firms', firms: ['CA3', 'NOPE'] })]);
    expect(await run()).toMatchObject({ outcome: 'ok', announcements: 0 });
    expect(await rows()).toEqual([]);
  });

  it('withdrawn (no longer in the feed) leaves at the next run, with its dismissals', async () => {
    source.value = doc([item('PA-1'), item('PA-2')]);
    await run();
    const id = (
      await admin.query<{ id: string }>(`SELECT id FROM catalogue.announcement WHERE code = 'PA-1'`)
    ).rows[0]!.id;
    await admin.query(
      'INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id) VALUES ($1, $2, $3)',
      [id, firm['CA1'], person],
    );
    source.value = doc([item('PA-2')]);
    await run();
    expect((await rows()).map((r) => r.code)).toEqual(['PA-2']);
    expect((await admin.query('SELECT 1 FROM dealer.announcement_dismissal')).rowCount).toBe(0);
  });

  it('a re-sync keeps the id, so a dismissal survives; a changed audience is replaced', async () => {
    source.value = doc([item('PA-1', { audience: 'firms', firms: ['CA1'] })]);
    await run();
    const before = (await admin.query<{ id: string }>('SELECT id FROM catalogue.announcement'))
      .rows[0]!.id;
    await admin.query(
      'INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id) VALUES ($1, $2, $3)',
      [before, firm['CA1'], person],
    );
    source.value = doc([item('PA-1', { audience: 'firms', firms: ['CA2'], text: 'Updated text' })]);
    await run();
    const after = (
      await admin.query<{ id: string; text: string }>('SELECT id, text FROM catalogue.announcement')
    ).rows[0]!;
    expect(after).toEqual({ id: before, text: 'Updated text' });
    expect(await firmsOf('PA-1')).toEqual(['CA2']);
    expect((await admin.query('SELECT 1 FROM dealer.announcement_dismissal')).rowCount).toBe(1);
  });

  it('expired ones are not stored; future ones are (they show on their first day)', async () => {
    source.value = doc([
      item('OLD', { validFrom: '2026-11-01', validTill: '2026-11-30' }),
      item('NEXT', { validFrom: '2026-12-05', validTill: '2026-12-06' }),
      item('TODAY', { validFrom: '2026-11-30', validTill: '2026-12-01' }),
    ]);
    await run();
    expect((await rows()).map((r) => r.code)).toEqual(['NEXT', 'TODAY']);
  });

  it('a text with a price or a percentage is dropped on its own, with one alert naming the code', async () => {
    source.value = doc([
      item('PA-1'),
      item('PRICE', { text: 'Laptops now Rs 500 less' }),
      item('PCT', { text: '10% extra this week' }),
    ]);
    expect(await run()).toEqual({ outcome: 'ok', announcements: 1, refused: 2 });
    expect((await rows()).map((r) => r.code)).toEqual(['PA-1']);
    expect(await alerts()).toEqual(['announcements_text_refused']);
    const detail = await admin.query<{ detail: { codes: string[] } }>(
      'SELECT detail FROM audit.alert',
    );
    expect(detail.rows[0]?.detail.codes.sort()).toEqual(['PCT', 'PRICE']);
    expect(lines.join('\n')).not.toMatch(/Rs 500|10%/);
  });

  it('keeps the link target and ref', async () => {
    source.value = doc([
      item('L1', { link: { target: 'product', ref: 'NB-14' } }),
      item('L2', { link: { target: 'orders', ref: null } }),
    ]);
    await run();
    const r = await admin.query(
      'SELECT code, link_target, link_ref FROM catalogue.announcement ORDER BY code',
    );
    expect(r.rows).toEqual([
      { code: 'L1', link_target: 'product', link_ref: 'NB-14' },
      { code: 'L2', link_target: 'orders', link_ref: null },
    ]);
  });

  it('a document the contract refuses changes nothing and raises one alert', async () => {
    source.value = doc([item('PA-1')]);
    await run();
    for (const bad of [
      doc([item('X', { validFrom: '2026-11-01', validTill: '2026-12-15' })]),
      doc([item('D'), item('D')]),
      doc([{ ...item('S'), stock: 3 }]),
      { ...doc([]), v: 2 },
    ]) {
      source.value = bad;
      expect((await run()).outcome).toBe('rejected');
    }
    expect((await rows()).map((r) => r.code)).toEqual(['PA-1']);
    expect(await alerts()).toEqual(['announcements_feed_rejected']);
  });

  it('a refused signature is a rejection; a network error just fails the run', async () => {
    source.value = doc([item('PA-1')]);
    await run();
    source.error = new FeedRejected('bad_signature');
    expect(await run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    source.error = new Error('ECONNREFUSED');
    await expect(run()).rejects.toThrow('ECONNREFUSED');
    expect((await rows()).map((r) => r.code)).toEqual(['PA-1']);
  });

  it('an empty feed Sales Connect confirms (everything withdrawn) clears the bar', async () => {
    source.value = doc([item('PA-1')]);
    await run();
    // Ruling 549: an unconfirmed empty feed is held back; emptyConfirmed says it is real
    source.value = { ...doc([]), emptyConfirmed: true };
    expect(await run()).toEqual({ outcome: 'ok', announcements: 0, refused: 0 });
    expect(await rows()).toEqual([]);
  });

  it("a firm's dismissals go with its account data (Ruling 267)", async () => {
    source.value = doc([item('PA-1')]);
    await run();
    const id = (await admin.query<{ id: string }>('SELECT id FROM catalogue.announcement')).rows[0]!
      .id;
    await admin.query(
      'INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id) VALUES ($1, $2, $3)',
      [id, firm['CA1'], person],
    );
    await purgeFirmData(sync, firm['CA1']!);
    expect((await admin.query('SELECT 1 FROM dealer.announcement_dismissal')).rowCount).toBe(0);
  });

  it('a second run at the same time is busy', async () => {
    source.value = doc([item('PA-1')]);
    const c = await admin.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('announcements_sync'))`);
      expect(await run()).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('announcements_sync'))`);
      c.release();
    }
  });
});
