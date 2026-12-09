/**
 * Letters sync (Ruling 401, docs/letters-contract.md): one SC-8 letters feed -> catalogue.letter*,
 * then the files the feed names that the portal does not hold yet.
 *
 * Gate, as the offers sync: the raw JSON is walked for stock-like keys before the strict schema;
 * either refusal (or a document the source refuses), or a code listed twice, rejects the whole
 * run: nothing is written, the old letters stay, and `letters_feed_rejected` (reason + key paths,
 * never values) is raised at most once a day. A network error just fails the run.
 *
 * A good feed: the title and note are cleaned and must be plain (`plainTextProblem`, a letter's
 * own words may say "scheme"); a letter that fails is left out and `letters_text_refused` names its
 * code. A letter's audience is kept only for ACTIVE firms the portal knows (`all`: every firm, now
 * and later; `firms`: one dealer.letter_firm row per known card code); a `firms` letter with no
 * known firm is not kept. ONE transaction upserts letters by code (ids stay, links keep working),
 * replaces their audience rows and file lists, deletes every letter the feed no longer lists
 * (withdrawn in Sales Connect, or over its 12 months: it disappears at once, with its files and
 * read marks), and adds one in-app `letter` notice per audience firm for a letter seen for the
 * first time and published in the last 7 days (the first good run is a silent baseline).
 *
 * Files: each file the portal does not hold (or whose bytes changed) is fetched, at most
 * FILES_PER_RUN a run, and kept only when its size, SHA-256 and first bytes match the feed. A
 * letter is shown (`ready`) only once every file of it is held. A refused file raises
 * `letter_file_refused` (codes only). The run holds an advisory lock; a second run is `busy`.
 */
import { createHash } from 'node:crypto';
import {
  type FeedLetter,
  LettersFeed,
  NOTIFY_RECENT_DAYS,
  cleanText,
  letterMagicOk,
  plainTextProblem,
  stockKeysIn,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import { feedShrinks } from '../feed-guard.js';
import { LetterFileRefused, type LettersSource } from './source.js';

const LOCK_KEY = 'letters_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_CODES = 20;
export const FILES_PER_RUN = 20;

export type LettersRun =
  | { outcome: 'ok'; letters: number; refused: number; files: number; notices: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface LettersSyncDeps {
  pool: pg.Pool;
  source: LettersSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK=true: the shrink guard is off (Ruling 549). */
  allowShrink?: boolean;
}

interface Kept {
  l: FeedLetter;
  firms: string[];
}

function plain(text: string | null): string | null | false {
  if (text === null) return null;
  const t = cleanText(text);
  if (t === '') return null;
  return plainTextProblem(t, { brandOfferText: true }) === null ? t : false;
}

/** A file name a partner may see; one that is not plain becomes "Letter 1.pdf". */
function fileName(name: string, ord: number, type: string): string {
  const t = cleanText(name);
  if (t !== '' && plainTextProblem(t, { brandOfferText: true }) === null) return t.slice(0, 120);
  return `Letter ${ord + 1}.${type === 'jpeg' ? 'jpg' : type}`;
}

export class LettersSync {
  private readonly now: () => Date;

  constructor(private readonly deps: LettersSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<LettersRun> {
    const c = await this.deps.pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) {
        this.deps.log.info(
          { job: 'letters_sync', outcome: 'busy' },
          'letters sync already running',
        );
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<LettersRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      throw err;
    }
    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject(now, 'stock_key', stock);
    const parsed = LettersFeed.safeParse(raw);
    if (!parsed.success)
      return this.reject(
        now,
        'bad_shape',
        parsed.error.issues.flatMap((i) => {
          const at = i.path.map(String).join('.');
          return i.code === 'unrecognized_keys'
            ? i.keys.map((k) => (at ? `${at}.${k}` : k))
            : [at || '(root)'];
        }),
      );
    const feed = parsed.data;
    const codes = feed.letters.map((l) => l.code);
    if (new Set(codes).size !== codes.length) return this.reject(now, 'duplicate_code');

    const cards = [...new Set(feed.letters.flatMap((l) => l.firms))];
    const known = await c.query<{ id: string; card_code: string }>(
      'SELECT id, card_code FROM core.firm WHERE active AND card_code = ANY($1::text[])',
      [cards],
    );
    const firmOf = new Map(known.rows.map((r) => [r.card_code, r.id]));
    const refused: string[] = [];
    const kept: Kept[] = [];
    for (const l of feed.letters) {
      const title = plain(l.title);
      const note = plain(l.note);
      if (title === false || title === null || note === false) {
        refused.push(l.code);
        continue;
      }
      const firms = [
        ...new Set(l.firms.map((f) => firmOf.get(f)).filter((x): x is string => x !== undefined)),
      ];
      if (l.audience === 'firms' && firms.length === 0) continue;
      kept.push({
        l: {
          ...l,
          title,
          note,
          files: l.files.map((f, i) => ({ ...f, name: fileName(f.name, i, f.type) })),
        },
        firms,
      });
    }

    const done = await this.write(c, now, kept, refused, feed.emptyConfirmed === true);
    if (done.held !== undefined) {
      const { before, kept: keptN } = done.held;
      this.deps.log.warn(
        { job: 'letters_sync', outcome: 'held', reason: 'shrunk', before, kept: keptN },
        'letters feed held back',
      );
      await this.alert(now, 'letters_feed_rejected', { reason: 'shrunk', before, kept: keptN });
      return { outcome: 'rejected', reason: 'shrunk' };
    }
    const notices = done.notices;
    if (refused.length > 0)
      await this.alert(now, 'letters_text_refused', { letters: refused.slice(0, MAX_ALERT_CODES) });
    const files = await this.fetchFiles(c, now);
    this.deps.log.info(
      {
        job: 'letters_sync',
        outcome: 'ok',
        letters: kept.length,
        refused: refused.length,
        files,
        notices,
      },
      'letters synced',
    );
    return { outcome: 'ok', letters: kept.length, refused: refused.length, files, notices };
  }

  /**
   * One transaction; returns how many notices were added. Ruling 549: a letter refused for its
   * text keeps its stored row, audience, files and read marks (the last good words); and a feed
   * that would empty or halve the letters on show is held back (`held`, nothing written).
   */
  private async write(
    c: pg.PoolClient,
    now: Date,
    K: Kept[],
    refusedCodes: string[],
    emptyConfirmed: boolean,
  ): Promise<{ notices: number; held?: { before: number; kept: number } }> {
    try {
      await c.query('BEGIN');
      const stay = (
        await c.query<{ code: string }>(
          'SELECT code FROM catalogue.letter WHERE code = ANY($1::text[])',
          [refusedCodes],
        )
      ).rows.map((x) => x.code);
      // Only letters the new set would still keep count: one past its 12 months leaves by itself.
      const beforeN = (
        await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM catalogue.letter
            WHERE coalesce(valid_till, letter_date) >= ($1::timestamptz AT TIME ZONE 'Asia/Kolkata')::date - 360`,
          [now],
        )
      ).rows[0]!.n;
      const keptN = K.length + stay.length;
      if (
        feedShrinks({
          before: beforeN,
          kept: keptN,
          emptyConfirmed,
          allowShrink: this.deps.allowShrink,
        })
      ) {
        await c.query('ROLLBACK');
        return { notices: 0, held: { before: beforeN, kept: keptN } };
      }
      const state = await c.query<{ notices_from: Date }>(
        'SELECT notices_from FROM catalogue.letter_sync_state WHERE id',
      );
      const baseline = state.rows.length === 0;
      const before = await c.query<{ code: string }>('SELECT code FROM catalogue.letter');
      const had = new Set(before.rows.map((r) => r.code));
      await c.query('DELETE FROM catalogue.letter WHERE code <> ALL($1::text[])', [
        [...K.map((k) => k.l.code), ...stay],
      ]);
      const L = K.map((k) => k.l);
      const ids = await c.query<{ id: string; code: string }>(
        `INSERT INTO catalogue.letter (code, kind, brand_code, category, title, note, letter_date,
                                    valid_from, valid_till, published_at, audience_all, first_seen_at)
         SELECT v.*, $12::timestamptz
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                       $7::date[], $8::date[], $9::date[], $10::timestamptz[], $11::boolean[]) AS v
         ON CONFLICT (code) DO UPDATE SET kind = EXCLUDED.kind, brand_code = EXCLUDED.brand_code,
           category = EXCLUDED.category, title = EXCLUDED.title, note = EXCLUDED.note,
           letter_date = EXCLUDED.letter_date, valid_from = EXCLUDED.valid_from,
           valid_till = EXCLUDED.valid_till, published_at = EXCLUDED.published_at,
           audience_all = EXCLUDED.audience_all
         RETURNING id, code`,
        [
          L.map((l) => l.code),
          L.map((l) => l.kind),
          L.map((l) => l.brand),
          L.map((l) => l.category),
          L.map((l) => l.title),
          L.map((l) => l.note),
          L.map((l) => l.letterDate),
          L.map((l) => l.validFrom),
          L.map((l) => l.validTill),
          L.map((l) => l.publishedAt),
          L.map((l) => l.audience === 'all'),
          now,
        ],
      );
      const idOf = new Map(ids.rows.map((r) => [r.code, r.id]));
      const letterIds = ids.rows.map((r) => r.id);
      // The audience, replaced whole: a firm taken out of a letter's audience loses it at once.
      await c.query('DELETE FROM dealer.letter_firm WHERE letter_id = ANY($1::uuid[])', [
        letterIds,
      ]);
      const AF = K.flatMap((k) => k.firms.map((f) => ({ letter: idOf.get(k.l.code)!, firm: f })));
      if (AF.length > 0)
        await c.query(
          `INSERT INTO dealer.letter_firm (letter_id, firm_id)
           SELECT * FROM unnest($1::uuid[], $2::uuid[])`,
          [AF.map((x) => x.letter), AF.map((x) => x.firm)],
        );
      // Files: those no longer listed go; the rest keep their bytes; new ones wait for a fetch.
      const F = K.flatMap((k) =>
        k.l.files.map((f, ord) => ({ letter: idOf.get(k.l.code)!, ord, f })),
      );
      await c.query(
        `DELETE FROM catalogue.letter_file x
          WHERE x.letter_id = ANY($1::uuid[])
            AND NOT EXISTS (SELECT 1 FROM unnest($2::uuid[], $3::text[], $4::int[]) AS v(l, s, b)
                             WHERE v.l = x.letter_id AND v.s = x.sha256 AND v.b = x.bytes)`,
        [letterIds, F.map((x) => x.letter), F.map((x) => x.f.id), F.map((x) => x.f.bytes)],
      );
      await c.query(
        `INSERT INTO catalogue.letter_file (letter_id, ord, sha256, name, type, bytes)
         SELECT * FROM unnest($1::uuid[], $2::smallint[], $3::text[], $4::text[], $5::text[],
                              $6::int[])
         ON CONFLICT (letter_id, sha256) DO UPDATE SET ord = EXCLUDED.ord, name = EXCLUDED.name,
           type = EXCLUDED.type`,
        [
          F.map((x) => x.letter),
          F.map((x) => x.ord),
          F.map((x) => x.f.id),
          F.map((x) => x.f.name),
          F.map((x) => x.f.type),
          F.map((x) => x.f.bytes),
        ],
      );
      await c.query(
        `UPDATE catalogue.letter l
            SET ready = NOT EXISTS (SELECT 1 FROM catalogue.letter_file f
                                     WHERE f.letter_id = l.id AND f.content IS NULL)`,
      );

      // Notices: a letter seen for the first time, published in the last 7 days, never on the
      // baseline run. One per firm of its audience (`all`: every active firm).
      let notices = 0;
      const fresh = K.filter(
        (k) =>
          !baseline &&
          !had.has(k.l.code) &&
          now.getTime() - Date.parse(k.l.publishedAt) <= NOTIFY_RECENT_DAYS * 86_400_000,
      );
      for (const k of fresh) {
        const r = await c.query(
          `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, brand, name, category,
                                            fanned_out)
           SELECT f.id, 'letter', 'letter:' || $1, $1,
                  (SELECT left(b.name, 40) FROM catalogue.brand b WHERE b.code = $2), left($3, 200),
                  $4, true
             FROM core.firm f
            WHERE f.active AND ($5::boolean OR f.id = ANY($6::uuid[]))
           ON CONFLICT (firm_id, event_key) DO NOTHING`,
          [k.l.code, k.l.brand, k.l.title, k.l.category, k.l.audience === 'all', k.firms],
        );
        notices += r.rowCount ?? 0;
      }
      await c.query(
        `INSERT INTO catalogue.letter_sync_state (id, synced_at, letters, notices_from)
         VALUES (true, $1, $2, $1)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at, letters = EXCLUDED.letters`,
        [now, K.length + stay.length],
      );
      await c.query('COMMIT');
      return { notices };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  /** Fetch and check the files not held yet; returns how many were stored. */
  private async fetchFiles(c: pg.PoolClient, now: Date): Promise<number> {
    const want = await c.query<{
      id: string;
      code: string;
      sha256: string;
      type: 'pdf' | 'jpeg' | 'png';
      bytes: number;
    }>(
      `SELECT f.id, l.code, f.sha256, f.type, f.bytes
         FROM catalogue.letter_file f JOIN catalogue.letter l ON l.id = f.letter_id
        WHERE f.content IS NULL AND (f.next_try_at IS NULL OR f.next_try_at <= $2)
        ORDER BY l.published_at DESC, f.ord LIMIT $1`,
      [FILES_PER_RUN, now],
    );
    let stored = 0;
    const refused: string[] = [];
    for (const w of want.rows) {
      let bytes: Buffer;
      try {
        bytes = await this.deps.source.file(w.code, w.sha256);
      } catch (err) {
        if (err instanceof LetterFileRefused) {
          refused.push(w.code);
          await this.backoff(c, w.id, now);
          continue;
        }
        throw err;
      }
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== w.bytes || sha !== w.sha256 || !letterMagicOk(w.type, bytes)) {
        refused.push(w.code);
        await this.backoff(c, w.id, now);
        continue;
      }
      await c.query(
        'UPDATE catalogue.letter_file SET content = $2, fetched_at = $3, tries = 0, next_try_at = NULL WHERE id = $1',
        [w.id, bytes, now],
      );
      stored += 1;
    }
    await c.query(
      `UPDATE catalogue.letter l
          SET ready = NOT EXISTS (SELECT 1 FROM catalogue.letter_file f
                                   WHERE f.letter_id = l.id AND f.content IS NULL)`,
    );
    if (refused.length > 0)
      await this.alert(now, 'letter_file_refused', {
        letters: [...new Set(refused)].slice(0, MAX_ALERT_CODES),
      });
    return stored;
  }

  /**
   * Ruling 549 (finding 15): a refused file is not asked for again at once, so refused files at
   * the head of the queue cannot starve the others. 30 minutes, doubling per try, at most 24 hours.
   */
  private async backoff(c: pg.PoolClient, id: string, now: Date): Promise<void> {
    await c.query(
      `UPDATE catalogue.letter_file
          SET tries = tries + 1,
              next_try_at = $2::timestamptz
                + make_interval(mins => least(30 * power(2, least(tries, 10)), 1440)::int)
        WHERE id = $1`,
      [id, now],
    );
  }

  private async reject(now: Date, reason: string, paths: string[] = []): Promise<LettersRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths.length > 0)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'letters_sync', outcome: 'rejected', reason },
      'letters feed rejected',
    );
    await this.alert(now, 'letters_feed_rejected', detail);
    return { outcome: 'rejected', reason };
  }

  /** One alert of this code per 24 hours (severity 2). */
  private async alert(now: Date, code: string, detail: Record<string, unknown>): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2::text, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
      [now, code, JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
  }
}
