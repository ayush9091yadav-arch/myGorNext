import { createHash, randomUUID } from 'node:crypto';
import type {
  FeedAnnouncement,
  FeedBundle,
  FeedLetter,
  FeedOffer,
  FeedScheme,
  FeedSchemeProgress,
  TeamFeedFirm,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AnnouncementsSync } from '../src/announcements/sync.js';
import { LetterFileRefused, type LettersSource } from '../src/letters/source.js';
import { FILES_PER_RUN, LettersSync } from '../src/letters/sync.js';
import { createLogger } from '../src/logger.js';
import { OffersSync } from '../src/offers/sync.js';
import { SchemesSync } from '../src/schemes/sync.js';
import { TeamSync } from '../src/team/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 549 (worker review 09-12, findings 4, 13, 14, 15): the shared shrink guard on every
// Sales Connect feed, a text refusal keeps the last good record, no "new" notice for a store that
// joins an old scheme, and refused letter files no longer block the queue. All data is synthetic.
const NOW = new Date('2026-12-03T06:00:00.000Z'); // 11:30 IST
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');
const tag = randomUUID().slice(0, 6);
const card = (n: number) => `FG-${tag}-${n}`;
const firmIds: string[] = [];

class Mem {
  value: unknown;
  files = new Map<string, Buffer>();
  feed(): Promise<unknown> {
    return Promise.resolve(structuredClone(this.value));
  }
  file(_code: string, sha256: string): Promise<Buffer> {
    const b = this.files.get(sha256);
    return b === undefined ? Promise.reject(new LetterFileRefused('missing')) : Promise.resolve(b);
  }
  photo(): Promise<Buffer> {
    return Promise.reject(new Error('no photos'));
  }
}

beforeAll(async () => {
  const db = await useIsolatedDatabase('feed_guards');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  for (const n of [1, 2]) {
    const id = randomUUID();
    firmIds.push(id);
    await admin.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', true)`,
      [id, card(n)],
    );
  }
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query(
    `TRUNCATE catalogue.offer, catalogue.bundle, catalogue.offer_sync_state, catalogue.letter,
              catalogue.letter_sync_state, catalogue.announcement, catalogue.announcement_sync_state,
              catalogue.scheme, catalogue.scheme_sync_state, dealer.scheme_seen, audit.alert CASCADE`,
  );
  await admin.query('DELETE FROM dealer.team_contact');
  await admin.query(`DELETE FROM dealer.notification WHERE kind IN ('scheme', 'letter')`);
});

const alerts = async (code: string) =>
  (
    await admin.query<{ detail: Record<string, unknown> }>(
      'SELECT detail FROM audit.alert WHERE code = $1',
      [code],
    )
  ).rows.map((r) => r.detail);
const count = async (t: string) =>
  Number((await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`)).rows[0]!.n);

// ---------------------------------------------------------------- offers
const offer = (code: string, o: Partial<FeedOffer> = {}): FeedOffer => ({
  code,
  brand: 'B1',
  category: 'IT',
  title: `Card cashback ${code}`,
  offerType: 'card_cashback',
  audience: 'customers',
  status: 'Live',
  showToPartners: true,
  validFrom: '2026-11-01',
  validTo: '2026-12-31',
  partnerNote: null,
  lines: [
    {
      appliesTo: 'brand',
      items: [],
      group: null,
      upiCashback: null,
      upiNote: null,
      cardCashback: 2000,
      cardCashbackPct: null,
      cardLabel: 'Credit cards',
      emiType: null,
      emiTenures: null,
      banks: null,
      minBill: null,
      slabCashback: null,
      maxAmount: null,
      benefitText: null,
      lineFrom: null,
      lineTo: null,
    },
  ],
  ...o,
});
const offersDoc = (offers: FeedOffer[], bundles: FeedBundle[] = [], extra = {}) => ({
  v: 1,
  kind: 'offers',
  generatedAt: '2026-12-03T05:30:00Z',
  offers,
  bundles,
  ...extra,
});
const offersSync = (m: Mem, allowShrink?: boolean) =>
  new OffersSync({ pool: sync, source: m, log, now: () => NOW, allowShrink });

describe('offers', () => {
  it('an empty feed with live stored offers is held (shrunk); emptyConfirmed lets it through', async () => {
    const m = new Mem();
    m.value = offersDoc([offer('O1'), offer('O2')]);
    await offersSync(m).run();
    m.value = offersDoc([]);
    expect(await offersSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('catalogue.offer')).toBe(2);
    expect(await count('catalogue.offer_line')).toBe(2);
    expect(await alerts('offers_feed_rejected')).toEqual([
      { reason: 'shrunk', before: 2, kept: 0 },
    ]);
    m.value = offersDoc([], [], { emptyConfirmed: true });
    expect(await offersSync(m).run()).toMatchObject({ outcome: 'ok', offers: 0 });
    expect(await count('catalogue.offer')).toBe(0);
  });

  it('allowShrink switches the guard off', async () => {
    const m = new Mem();
    m.value = offersDoc([offer('O1')]);
    await offersSync(m).run();
    m.value = offersDoc([]);
    expect(await offersSync(m, true).run()).toMatchObject({ outcome: 'ok' });
    expect(await count('catalogue.offer')).toBe(0);
  });

  it('an offer that ended by itself never trips the guard', async () => {
    const m = new Mem();
    m.value = offersDoc([offer('O1', { validTo: '2026-12-03' })]);
    await offersSync(m).run();
    const later = new OffersSync({
      pool: sync,
      source: m,
      log,
      now: () => new Date('2026-12-05T06:00:00Z'),
    });
    m.value = offersDoc([]);
    expect(await later.run()).toMatchObject({ outcome: 'ok', offers: 0 });
  });

  it('a text-refused offer keeps its stored row and lines; a never-stored one is not added', async () => {
    const m = new Mem();
    m.value = offersDoc([offer('O1'), offer('O2')]);
    await offersSync(m).run();
    m.value = offersDoc([
      offer('O1'),
      offer('O2', { title: 'WhatsApp us to book' }),
      offer('O3', { title: 'WhatsApp us to book' }),
    ]);
    expect(await offersSync(m).run()).toMatchObject({ outcome: 'ok', refused: 2 });
    const r = await admin.query<{ code: string; title: string }>(
      'SELECT code, title FROM catalogue.offer ORDER BY code',
    );
    expect(r.rows).toEqual([
      { code: 'O1', title: 'Card cashback O1' },
      { code: 'O2', title: 'Card cashback O2' },
    ]);
    expect(await count('catalogue.offer_line')).toBe(2);
    expect(await alerts('offers_text_refused')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- letters
const PDF = Buffer.from('%PDF-1.4\n% a test letter\n%%EOF\n');
const letter = (code: string, o: Partial<FeedLetter> = {}): FeedLetter => ({
  code,
  kind: 'price_change',
  brand: null,
  category: 'IT',
  title: 'Price revision from December',
  note: null,
  letterDate: '2026-11-22',
  validFrom: null,
  validTill: null,
  publishedAt: '2026-11-22T10:00:00Z',
  audience: 'all',
  firms: [],
  files: [{ id: sha(PDF), name: 'Price.pdf', type: 'pdf', bytes: PDF.length }],
  ...o,
});
const lettersDoc = (letters: FeedLetter[], extra = {}) => ({
  v: 1,
  kind: 'letters',
  generatedAt: NOW.toISOString(),
  letters,
  ...extra,
});
const lettersSync = (m: Mem, now = NOW) =>
  new LettersSync({ pool: sync, source: m as LettersSource, log, now: () => now });

describe('letters', () => {
  it('an empty feed is held; a text-refused letter keeps its stored row and files', async () => {
    const m = new Mem();
    m.files.set(sha(PDF), PDF);
    m.value = lettersDoc([letter('L1'), letter('L2')]);
    await lettersSync(m).run();
    m.value = lettersDoc([]);
    expect(await lettersSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('catalogue.letter')).toBe(2);
    expect(await alerts('letters_feed_rejected')).toEqual([
      { reason: 'shrunk', before: 2, kept: 0 },
    ]);
    m.value = lettersDoc([letter('L1'), letter('L2', { title: 'WhatsApp us now' })]);
    expect(await lettersSync(m).run()).toMatchObject({ outcome: 'ok', refused: 1 });
    const r = await admin.query<{ code: string; title: string; ready: boolean }>(
      'SELECT code, title, ready FROM catalogue.letter ORDER BY code',
    );
    expect(r.rows.map((x) => [x.code, x.title, x.ready])).toEqual([
      ['L1', 'Price revision from December', true],
      ['L2', 'Price revision from December', true],
    ]);
    expect(await count('catalogue.letter_file')).toBe(2);
    m.value = lettersDoc([], { emptyConfirmed: true });
    expect(await lettersSync(m).run()).toMatchObject({ outcome: 'ok', letters: 0 });
    expect(await count('catalogue.letter')).toBe(0);
  });

  it('refused files back off and no longer block the other files (finding 15)', async () => {
    const m = new Mem();
    m.files.set(sha(PDF), PDF);
    const bad = Array.from({ length: FILES_PER_RUN }, (_, i) => {
      const b = Buffer.from(`missing-${i}`);
      return letter(`BAD${i}`, {
        publishedAt: '2026-11-30T10:00:00Z',
        files: [{ id: sha(b), name: 'x.pdf', type: 'pdf', bytes: b.length }],
      });
    });
    m.value = lettersDoc([...bad, letter('GOOD', { publishedAt: '2026-11-01T10:00:00Z' })]);
    await lettersSync(m).run(); // the 20 refused files fill the whole first batch
    const good = () =>
      admin.query<{ ready: boolean }>(`SELECT ready FROM catalogue.letter WHERE code = 'GOOD'`);
    expect((await good()).rows[0]!.ready).toBe(false);
    expect(await lettersSync(m).run()).toMatchObject({ outcome: 'ok', files: 1 });
    expect((await good()).rows[0]!.ready).toBe(true);
    const t = await admin.query<{ tries: number; waits: boolean }>(
      `SELECT tries, next_try_at > $1 AS waits FROM catalogue.letter_file WHERE content IS NULL LIMIT 1`,
      [NOW],
    );
    expect(t.rows[0]).toEqual({ tries: 1, waits: true });
    // after the wait it is asked for again, and the backoff grows
    await lettersSync(m, new Date(NOW.getTime() + 31 * 60_000)).run();
    const t2 = await admin.query<{ tries: number }>(
      `SELECT max(tries)::int AS tries FROM catalogue.letter_file`,
    );
    expect(t2.rows[0]!.tries).toBe(2);
  });
});

// ---------------------------------------------------------------- announcements
const ann = (code: string, o: Partial<FeedAnnouncement> = {}): FeedAnnouncement => ({
  code,
  text: 'Surat branch: orders after 6 PM are processed next working day',
  priority: 'normal',
  link: null,
  validFrom: '2026-12-01',
  validTill: '2026-12-20',
  publishedAt: '2026-12-01T09:12:00Z',
  audience: 'all',
  firms: [],
  ...o,
});
const annDoc = (items: unknown[], extra = {}) => ({
  v: 1,
  kind: 'announcements',
  generatedAt: '2026-12-03T05:55:00Z',
  announcements: items,
  ...extra,
});
const annSync = (m: Mem) => new AnnouncementsSync({ pool: sync, source: m, log, now: () => NOW });

describe('announcements', () => {
  it('an empty feed is held; confirmed it applies; a refused text keeps the stored row', async () => {
    const m = new Mem();
    m.value = annDoc([ann('A1'), ann('A2')]);
    await annSync(m).run();
    m.value = annDoc([]);
    expect(await annSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('catalogue.announcement')).toBe(2);
    expect(await alerts('announcements_feed_rejected')).toEqual([
      { reason: 'shrunk', before: 2, kept: 0 },
    ]);
    m.value = annDoc([ann('A1'), ann('A2', { text: 'Pay only Rs 500 less 5%' })]);
    expect(await annSync(m).run()).toMatchObject({ outcome: 'ok', refused: 1 });
    expect(await count('catalogue.announcement')).toBe(2);
    m.value = annDoc([], { emptyConfirmed: true });
    expect(await annSync(m).run()).toMatchObject({ outcome: 'ok', announcements: 0 });
    expect(await count('catalogue.announcement')).toBe(0);
  });
});

// ---------------------------------------------------------------- team
const tfirm = (n: number): TeamFeedFirm => ({
  cardCode: card(n),
  territory: 'Ahmedabad West',
  buys: ['IT'],
  salesPerson: { name: 'Ravi Patel' },
  territoryOwners: null,
  issues: [],
});
const teamDoc = (firms: TeamFeedFirm[], extra = {}) => ({
  v: 1,
  kind: 'team',
  generatedAt: NOW.toISOString(),
  firms,
  ...extra,
});
const teamSync = (m: Mem) => new TeamSync({ pool: sync, source: m, log, now: () => NOW });

describe('team', () => {
  it('an empty feed is held; emptyConfirmed clears the cards', async () => {
    const m = new Mem();
    m.value = teamDoc([tfirm(1), tfirm(2)]);
    await teamSync(m).run();
    m.value = teamDoc([]);
    expect(await teamSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('dealer.team_contact')).toBe(2);
    expect(await alerts('team_feed_rejected')).toEqual([{ reason: 'shrunk', before: 2, kept: 0 }]);
    m.value = teamDoc([], { emptyConfirmed: true });
    expect(await teamSync(m).run()).toMatchObject({ outcome: 'ok', firms: 0 });
    expect(await count('dealer.team_contact')).toBe(0);
  });
});

// ---------------------------------------------------------------- schemes
const slab = {
  from_qty: null,
  to_qty: null,
  from_value: null,
  support_per_unit: null,
  block_size: 6,
  free_qty: 1,
  free_item_code: 'I-1',
  free_item_name: 'TV 32',
  reward_options: [],
  cn_amount: null,
  reward_text: null,
};
const scheme = (code: string, o: Partial<FeedScheme> = {}): FeedScheme => ({
  code,
  title: `Buy 6, get 1 free ${code}`,
  kind: 'buy_x_get_y',
  status: 'active',
  brand: 'B1',
  category: 'CE',
  valid_from: '2026-12-01',
  valid_to: '2026-12-31',
  terms: [],
  letter_url: null,
  items: ['I-1'],
  slabs: [slab],
  limit: { scope: 'none', qty: null, counts: 'units' },
  photos: [],
  ...o,
});
const prog = (
  n: number,
  code: string,
  o: Partial<FeedSchemeProgress> = {},
): FeedSchemeProgress => ({
  card_code: card(n),
  scheme_code: code,
  units: 3,
  value: 100.005,
  current_slab: null,
  next_gap_units: null,
  next_gap_value: null,
  blocks_done: 0,
  blocks_waiting_choice: 0,
  earned_amount: 10.1 + 0.2,
  on_hold_amount: 0,
  adjusted_amount: 0,
  reward_choice: null,
  settled: false,
  updated_at: '2026-12-03T05:00:00Z',
  lines: [{ date: '2026-12-02', doc: 'IN-1', units: 3, effect: 'counted', amount: 1.1 + 2.2 }],
  ...o,
});
const schemesDoc = (schemes: FeedScheme[], progress: FeedSchemeProgress[], extra = {}) => ({
  v: 1,
  generated_at: '2026-12-03T05:30:00Z',
  schemes,
  progress,
  ...extra,
});
const schemesSync = (m: Mem) => new SchemesSync({ pool: sync, source: m, log, now: () => NOW });
const events = async () =>
  (
    await admin.query<{ firm_id: string; scheme_event: string }>(
      `SELECT firm_id, scheme_event FROM dealer.notification WHERE kind = 'scheme' ORDER BY 1, 2`,
    )
  ).rows;

describe('schemes', () => {
  it('empty progress with stored progress holds the whole run; schemes and ledger stay', async () => {
    const m = new Mem();
    const four = ['S1', 'S2', 'S3', 'S4'].map((c) => scheme(c));
    m.value = schemesDoc(
      four,
      ['S1', 'S2', 'S3', 'S4'].map((c) => prog(1, c)),
    );
    await schemesSync(m).run();
    expect(await count('dealer.scheme_progress')).toBe(4);
    expect(await count('dealer.scheme_line')).toBe(4);
    // schemes changed too (a new title) but progress is gone: nothing at all is written
    m.value = schemesDoc(
      four.map((s) => ({ ...s, title: 'Changed title' })),
      [],
    );
    expect(await schemesSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('dealer.scheme_progress')).toBe(4);
    expect(await count('dealer.scheme_line')).toBe(4);
    const t = await admin.query(`SELECT 1 FROM catalogue.scheme WHERE title = 'Changed title'`);
    expect(t.rowCount).toBe(0);
    expect(await alerts('schemes_feed_rejected')).toEqual([
      { reason: 'shrunk', part: 'progress', before: 4, kept: 0 },
    ]);
    // confirmed: empty progress is real (schemes stay)
    m.value = schemesDoc(four, [], { emptyConfirmed: true });
    expect(await schemesSync(m).run()).toMatchObject({ outcome: 'ok', progress: 0 });
    expect(await count('dealer.scheme_progress')).toBe(0);
  });

  it('an empty schemes list is held; emptyConfirmed lets empty schemes and progress through', async () => {
    const m = new Mem();
    m.value = schemesDoc([scheme('S1')], [prog(1, 'S1')]);
    await schemesSync(m).run();
    m.value = schemesDoc([], []);
    expect(await schemesSync(m).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('catalogue.scheme')).toBe(1);
    m.value = schemesDoc([], [], { emptyConfirmed: true });
    expect(await schemesSync(m).run()).toMatchObject({ outcome: 'ok', schemes: 0, progress: 0 });
    expect(await count('catalogue.scheme')).toBe(0);
  });

  it('a text-refused scheme keeps its stored row, slabs, progress and ledger (finding 13)', async () => {
    const m = new Mem();
    m.value = schemesDoc([scheme('S1'), scheme('S2')], [prog(1, 'S1'), prog(1, 'S2')]);
    await schemesSync(m).run();
    m.value = schemesDoc(
      [scheme('S1'), scheme('S2', { title: 'Visit https://example.com for more' })],
      [prog(1, 'S1')],
    );
    expect(await schemesSync(m).run()).toMatchObject({ outcome: 'ok', refused: 1 });
    const r = await admin.query<{ code: string; title: string }>(
      'SELECT code, title FROM catalogue.scheme ORDER BY code',
    );
    expect(r.rows).toEqual([
      { code: 'S1', title: 'Buy 6, get 1 free S1' },
      { code: 'S2', title: 'Buy 6, get 1 free S2' },
    ]);
    expect(await count('catalogue.scheme_slab')).toBe(2);
    expect(await count('catalogue.scheme_item')).toBe(2);
    expect(await count('dealer.scheme_progress')).toBe(2);
    expect(await count('dealer.scheme_line')).toBe(2);
    expect(await alerts('schemes_text_refused')).toHaveLength(1);
  });

  it('amounts reach numeric rounded to 2 decimals (Low 24)', async () => {
    const m = new Mem();
    m.value = schemesDoc([scheme('S1')], [prog(1, 'S1')]);
    await schemesSync(m).run();
    const p = await admin.query<{ earned: string; amount: string }>(
      `SELECT p.earned_amount::text AS earned, l.amount::text AS amount
         FROM dealer.scheme_progress p JOIN dealer.scheme_line l ON l.progress_id = p.id`,
    );
    expect(p.rows[0]).toEqual({ earned: '10.30', amount: '3.30' });
  });

  it('a store that joins an old scheme late gets no "new" notice; a new scheme still does (finding 14)', async () => {
    const m = new Mem();
    const old = scheme('OLD', { valid_from: '2026-10-01' });
    const fresh = scheme('FRESH', { valid_from: '2026-12-01' });
    m.value = schemesDoc([old, fresh], [prog(1, 'OLD'), prog(1, 'FRESH')]); // baseline run
    await schemesSync(m).run();
    expect(await events()).toEqual([]);
    // store 2 is activated later: it appears in both schemes' progress
    m.value = schemesDoc(
      [old, fresh],
      [prog(1, 'OLD'), prog(1, 'FRESH'), prog(2, 'OLD'), prog(2, 'FRESH')],
    );
    await schemesSync(m).run();
    expect(await events()).toEqual([{ firm_id: firmIds[1], scheme_event: 'new' }]);
    const k = await admin.query<{ event_key: string }>(
      `SELECT event_key FROM dealer.notification WHERE kind = 'scheme'`,
    );
    expect(k.rows).toEqual([{ event_key: 'scheme:FRESH:new' }]);
  });
});
