import { createHash, randomUUID } from 'node:crypto';
import type { FeedLetter, LettersFeed } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import {
  FakeLetterReads,
  HttpLetterReads,
  LetterReadsError,
  LetterReadsJob,
} from '../src/letters/reads.js';
import { HttpLettersSource, LetterFileRefused, type LettersSource } from '../src/letters/source.js';
import { LettersSync } from '../src/letters/sync.js';
import { createLogger } from '../src/logger.js';
import { sign } from '../src/provisioning/signature.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 401. Every firm, letter and file here is synthetic.
const NOW = new Date('2026-11-23T06:00:00.000Z');
const PDF = Buffer.from('%PDF-1.4\n% a test letter\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let sync: pg.Pool;
let release: () => Promise<void>;
let admin: pg.Pool;
let api: pg.Pool;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const tag = randomUUID().slice(0, 6);
const card = (n: number) => `LT-${tag}-${n}`;
const firmIds: string[] = [];

class MemorySource implements LettersSource {
  value: unknown;
  files = new Map<string, Buffer>();
  asked: string[] = [];
  feed(): Promise<unknown> {
    return Promise.resolve(structuredClone(this.value));
  }
  file(code: string, sha256: string): Promise<Buffer> {
    this.asked.push(sha256);
    const b = this.files.get(sha256);
    return b === undefined ? Promise.reject(new LetterFileRefused('missing')) : Promise.resolve(b);
  }
}

const letter = (code: string, o: Partial<FeedLetter> = {}): FeedLetter => ({
  code,
  kind: 'price_change',
  brand: null,
  category: 'IT',
  title: 'Price revision from December',
  note: 'New dealer prices apply from 1 December.',
  letterDate: '2026-11-22',
  validFrom: null,
  validTill: null,
  publishedAt: '2026-11-22T10:00:00Z',
  audience: 'firms',
  firms: [card(1)],
  files: [{ id: sha(PDF), name: 'Price revision.pdf', type: 'pdf', bytes: PDF.length }],
  ...o,
});
const doc = (letters: FeedLetter[]): LettersFeed => ({
  v: 1,
  kind: 'letters',
  generatedAt: NOW.toISOString(),
  letters,
});

let source: MemorySource;
const run = () => new LettersSync({ pool: sync, source, log, now: () => NOW }).run();
const C = (n: string) => `${tag}-${n}`;

async function seen(firm: string): Promise<string[]> {
  const c = await api.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    const r = await c.query<{ code: string }>(
      'SELECT code FROM catalogue.letter WHERE code LIKE $1 ORDER BY code',
      [`${tag}-%`],
    );
    await c.query('ROLLBACK');
    return r.rows.map((x) => x.code);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_letters');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  api = new pg.Pool({ connectionString: db.urls.API, max: 1 });
  for (const n of [1, 2, 3]) {
    const id = randomUUID();
    firmIds.push(id);
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'T', 'g', $3)`,
      [id, card(n), n !== 3],
    );
  }
});
afterAll(async () => {
  await sync.query('DELETE FROM catalogue.letter');
  await sync.query('DELETE FROM catalogue.letter_sync_state');
  await sync.query('DELETE FROM dealer.notification WHERE firm_id = ANY($1)', [firmIds]);
  await sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [firmIds]);
  await Promise.all([sync.end(), admin.end(), api.end()]);
  await release();
});
beforeEach(async () => {
  source = new MemorySource();
  source.files.set(sha(PDF), PDF);
  source.files.set(sha(PNG), PNG);
  await sync.query('DELETE FROM catalogue.letter');
  await sync.query('DELETE FROM catalogue.letter_sync_state');
  await sync.query('DELETE FROM dealer.notification WHERE firm_id = ANY($1)', [firmIds]);
  await admin.query(`DELETE FROM audit.alert WHERE code LIKE 'letter%'`);
});

describe('letters sync (Ruling 401)', () => {
  it('keeps a letter only for its audience: firm A never sees firm B letter', async () => {
    source.value = doc([
      letter(C('A'), { firms: [card(1)] }),
      letter(C('B'), { firms: [card(2)] }),
      letter(C('ALL'), { audience: 'all', firms: [] }),
    ]);
    expect(await run()).toMatchObject({ outcome: 'ok', letters: 3, files: 3 });
    expect(await seen(firmIds[0]!)).toEqual([C('A'), C('ALL')]);
    expect(await seen(firmIds[1]!)).toEqual([C('ALL'), C('B')]);
  });

  it('an inactive or unknown firm gets nothing; a letter with no known firm is not kept', async () => {
    source.value = doc([letter(C('X'), { firms: [card(3), 'NOPE-1'] })]);
    expect(await run()).toMatchObject({ outcome: 'ok', letters: 0 });
    expect((await sync.query('SELECT 1 FROM catalogue.letter')).rowCount).toBe(0);
  });

  it('a withdrawn letter (no longer in the feed) disappears at once, with its files', async () => {
    source.value = doc([letter(C('A')), letter(C('B'), { firms: [card(1), card(2)] })]);
    await run();
    source.value = doc([letter(C('A'))]);
    await run();
    expect(await seen(firmIds[0]!)).toEqual([C('A')]);
    expect(await seen(firmIds[1]!)).toEqual([]);
    const files = await sync.query('SELECT 1 FROM catalogue.letter_file');
    expect(files.rowCount).toBe(1);
  });

  it('a firm taken out of the audience loses the letter on the next run', async () => {
    source.value = doc([letter(C('A'), { firms: [card(1), card(2)] })]);
    await run();
    source.value = doc([letter(C('A'), { firms: [card(1)] })]);
    await run();
    expect(await seen(firmIds[1]!)).toEqual([]);
  });

  it('files are checked: a wrong hash, size or type keeps the letter hidden and alerts', async () => {
    const fake = Buffer.from('<html>not a pdf</html>');
    source.files.set(sha(fake), fake);
    source.value = doc([
      letter(C('A'), {
        files: [{ id: sha(fake), name: 'x.pdf', type: 'pdf', bytes: fake.length }],
      }),
      letter(C('P'), {
        files: [{ id: sha(PNG), name: 'Poster.png', type: 'png', bytes: PNG.length }],
      }),
    ]);
    await run();
    const r = await sync.query<{ code: string; ready: boolean }>(
      'SELECT code, ready FROM catalogue.letter ORDER BY code',
    );
    expect(r.rows).toEqual([
      { code: C('A'), ready: false },
      { code: C('P'), ready: true },
    ]);
    const a = await admin.query(
      `SELECT detail FROM audit.alert WHERE code = 'letter_file_refused'`,
    );
    expect(JSON.stringify(a.rows)).toContain(C('A'));
    // A file already held is not fetched again.
    source.asked = [];
    await run();
    expect(source.asked).not.toContain(sha(PNG));
  });

  it('rejects a feed with a stock key, a bad shape or a repeated code and keeps the old letters', async () => {
    source.value = doc([letter(C('A'))]);
    await run();
    for (const bad of [
      { ...doc([letter(C('A'))]), stock: 1 },
      { ...doc([letter(C('A'))]), kind: 'offers' },
      doc([letter(C('A')), letter(C('A'))]),
    ]) {
      source.value = bad;
      expect(await run()).toMatchObject({ outcome: 'rejected' });
    }
    expect(await seen(firmIds[0]!)).toEqual([C('A')]);
    const s = new MemorySource();
    s.feed = () => Promise.reject(new FeedRejected('bad_signature'));
    expect(
      await new LettersSync({ pool: sync, source: s, log, now: () => NOW }).run(),
    ).toMatchObject({ outcome: 'rejected', reason: 'bad_signature' });
  });

  it('a letter with a link or a phone number in its text is left out; "scheme" is allowed', async () => {
    source.value = doc([
      letter(C('A'), { title: 'Winter dealer scheme 2026' }),
      letter(C('B'), { note: 'Call 9876543210 for details' }),
      letter(C('C'), { title: 'See www.example.com' }),
    ]);
    expect(await run()).toMatchObject({ outcome: 'ok', letters: 1, refused: 2 });
    expect(await seen(firmIds[0]!)).toEqual([C('A')]);
  });

  it('notifies each audience firm once for a new letter; the first run is a silent baseline', async () => {
    source.value = doc([letter(C('OLD'), { audience: 'all', firms: [] })]);
    expect(await run()).toMatchObject({ notices: 0 });
    source.value = doc([
      letter(C('OLD'), { audience: 'all', firms: [] }),
      letter(C('NEW'), { firms: [card(2)] }),
      letter(C('STALE'), { firms: [card(2)], publishedAt: '2026-10-01T10:00:00Z' }),
    ]);
    expect(await run()).toMatchObject({ notices: 1 });
    expect(await run()).toMatchObject({ notices: 0 });
    const n = await sync.query<{ firm_id: string; ref: string; kind: string }>(
      `SELECT firm_id, ref, kind FROM dealer.notification WHERE kind = 'letter'`,
    );
    expect(n.rows).toEqual([{ firm_id: firmIds[1], ref: C('NEW'), kind: 'letter' }]);
  });
});

describe('letter file source (contract section 2)', () => {
  const keys = new Map([['k1', Buffer.alloc(32, 7)]]);
  const signed = (body: Buffer, key = keys.get('k1')!) => {
    const ts = String(Math.floor(NOW.getTime() / 1000));
    const ev = randomUUID();
    return {
      'x-catalogue-key-id': 'k1',
      'x-catalogue-timestamp': ts,
      'x-catalogue-event-id': ev,
      'x-catalogue-signature': sign(key, 'k1', ts, ev, body),
    };
  };
  const src = (f: typeof fetch) =>
    new HttpLettersSource({
      url: 'https://sc.test/feed',
      fileUrl: 'https://sc.test/api/method/sales_connect.portal.letter_file',
      keys,
      fetch: f,
      now: () => NOW.getTime(),
    });

  it('sends a signed GET naming the letter and file, and checks the answer signature', async () => {
    let asked: { url: string; headers: Record<string, string> } | null = null;
    const ok = src((async (url: string, init: RequestInit) => {
      asked = { url, headers: init.headers as Record<string, string> };
      return new Response(new Uint8Array(PDF), { status: 200, headers: signed(PDF) });
    }) as unknown as typeof fetch);
    expect(await ok.file('PL-1', sha(PDF))).toEqual(PDF);
    expect(asked!.url).toContain(`letter=PL-1&file=${sha(PDF)}`);
    expect(asked!.headers['x-catalogue-signature']).toMatch(/=$/);
    const forged = src(
      (async () =>
        new Response(new Uint8Array(PDF), {
          status: 200,
          headers: signed(PDF, Buffer.alloc(32, 9)),
        })) as unknown as typeof fetch,
    );
    await expect(forged.file('PL-1', sha(PDF))).rejects.toBeInstanceOf(LetterFileRefused);
    const gone = src((async () => new Response(null, { status: 404 })) as unknown as typeof fetch);
    await expect(gone.file('PL-1', sha(PDF))).rejects.toBeInstanceOf(LetterFileRefused);
    await expect(ok.file('../x', sha(PDF))).rejects.toBeInstanceOf(LetterFileRefused);
  });
});

describe('letter read counts (contract section 3)', () => {
  it('counts distinct firms that opened and downloaded each letter', async () => {
    source.value = doc([letter(C('A'), { firms: [card(1), card(2)] })]);
    await run();
    const id = (await sync.query<{ id: string }>('SELECT id FROM catalogue.letter')).rows[0]!.id;
    const person = randomUUID();
    await sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'T', 'active')`,
      [person, `+9100${Date.now() % 1e8}`],
    );
    // portal_sync may only read events; the API writes them (here the admin, as a stand-in).
    for (const [firm, kind] of [
      [firmIds[0], 'letter_view'],
      [firmIds[0], 'letter_view'],
      [firmIds[1], 'letter_view'],
      [firmIds[1], 'letter_download'],
    ])
      await admin.query(
        `INSERT INTO analytics.event (firm_id, person_id, client, kind, subject_type, subject_id)
         VALUES ($1, $2, 'web', $3, 'letter', $4)`,
        [firm, person, kind, id],
      );
    const sender = new FakeLetterReads();
    await new LetterReadsJob({ pool: sync, sender, log, now: () => NOW }).run();
    expect(sender.last?.letters).toEqual([{ code: C('A'), opened: 2, downloaded: 1 }]);
  });

  it('the http sender signs with its own keys and accepts only an answer for its event', async () => {
    const keys = new Map([['r1', Buffer.alloc(32, 5)]]);
    const body = { v: 1 as const, asOf: '2026-11-23T06:00:00Z', letters: [] };
    const answer = (eventFrom: (h: Record<string, string>) => string) =>
      (async (_u: string, init: RequestInit) => {
        const h = init.headers as Record<string, string>;
        const out = Buffer.from('{"updated":0}');
        const ts = h['x-portal-timestamp']!;
        const ev = eventFrom(h);
        return new Response(new Uint8Array(out), {
          status: 200,
          headers: {
            'x-portal-key-id': 'r1',
            'x-portal-timestamp': ts,
            'x-portal-event-id': ev,
            'x-portal-signature': sign(keys.get('r1')!, 'r1', ts, ev, out),
          },
        });
      }) as unknown as typeof fetch;
    const mk = (f: typeof fetch) =>
      new HttpLetterReads({ url: 'https://sc.test/r', keys, fetch: f, now: () => NOW.getTime() });
    await expect(mk(answer((h) => h['x-portal-event-id']!)).send(body)).resolves.toBeUndefined();
    await expect(mk(answer(() => randomUUID())).send(body)).rejects.toBeInstanceOf(
      LetterReadsError,
    );
  });
});
