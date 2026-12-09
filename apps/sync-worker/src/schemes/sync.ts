/**
 * Schemes sync (docs/schemes-contract.md): one Sales Connect schemes feed -> catalogue.scheme*,
 * dealer.scheme_progress / scheme_line, and the scheme notices (in-app and push).
 *
 * Gate: the raw JSON is walked for forbidden keys (NLC, cost, funding, deviations, an internal
 * title, approvers, credit limit, stock) BEFORE the strict schema; either refusal, a document the
 * source refuses (bad signature, too large), a duplicate scheme code or (card, scheme) pair, or a
 * progress row for a scheme the feed does not list rejects the whole run: nothing is written, the
 * old schemes stay, and a severity-2 `schemes_feed_rejected` alert (reason + key paths, never
 * values) is raised at most once in 24 hours. A network error just fails the run; when the last
 * good run is over 2 hours old a `schemes_stale` alert says so before the schemes are hidden at 24
 * hours (the API's rule). Shrink guard (Ruling 549, feed-guard.ts): a run that would empty or
 * halve the schemes on show, or SEPARATELY the progress rows (which drive the ledger), is held back
 * whole (`schemes_feed_rejected`, reason `shrunk`, counts), unless the feed says `emptyConfirmed`
 * (an empty set, nothing else) or CATALOGUE_ALLOW_SHRINK. A scheme refused for its text keeps its
 * stored row, progress and ledger as they were (Ruling 549).
 *
 * A good feed: a scheme with a text that may not be shown (markup, link, contact, NLC) is dropped
 * on its own with one `schemes_text_refused` alert a day (codes only); a scheme ended more than 90
 * days ago is left out; a card code the portal does not hold as an active firm is left out. Then
 * ONE transaction upserts schemes by code (ids stay), replaces slabs and items, upserts progress by
 * (firm, scheme), replaces the ledger lines, deletes what the feed no longer lists, and writes the
 * notices and the sync state last. Progress is kept only for schemes that have started (an
 * upcoming scheme is invisible), so "a new scheme for you" fires on the run that first shows it.
 *
 * Notices (dealer.notification kind `scheme`, push by the existing fan-out): new (first progress
 * row of a live, active scheme), reward (a block done / slab reached), confirmed (reward choice
 * set), ending (<= 3 days left, a gap to the next reward, once). Each has a fixed event key, so
 * a notice is sent once per firm ever. None on the first run (the baseline) except `ending`.
 *
 * The run holds a session advisory lock; a second run returns `busy`. Logs and alerts carry counts,
 * reasons and codes only, never a scheme's text.
 */
import {
  type FeedScheme,
  type FeedSchemeProgress,
  SCHEME_ENDING_DAYS,
  NOTIFY_RECENT_DAYS,
  SCHEME_NOTICE_NAME_MAX,
  SCHEMES_ENDED_KEEP_DAYS,
  type SchemeFacts,
  type SchemeNoticeEvent,
  SchemesFeed,
  cleanText,
  istToday,
  schemeDaysLeft,
  schemeForbiddenKeysIn,
  schemeGoal,
  schemeMilestone,
  schemeTextProblem,
  schemeTexts,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { createHash } from 'node:crypto';
import { PhotoRejected, reencode } from '../catalogue/photos.js';
import { FeedRejected } from '../catalogue/source.js';
import { feedShrinks } from '../feed-guard.js';
import { SchemePhotoRefused, type SchemesSource } from './source.js';

const LOCK_KEY = 'schemes_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_CODES = 20;
/** An unreachable feed this long after the last good run raises `schemes_stale`. */
const STALE_ALERT_HOURS = 2;
const CHUNK = 2000;
/** At most this many photos are fetched in one run; the rest follow on the next (15 minutes). */
const PHOTOS_PER_RUN = 60;

export type SchemesRun =
  | { outcome: 'ok'; schemes: number; progress: number; refused: number; notices: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface SchemesSyncDeps {
  pool: pg.Pool;
  source: SchemesSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK: the shrink guard is off (Ruling 549, feed-guard.ts). */
  allowShrink?: boolean;
}

interface Notice {
  firmId: string;
  code: string;
  title: string;
  category: string | null;
  event: SchemeNoticeEvent;
  key: string;
}

const camel = (s: FeedScheme): SchemeFacts => ({
  kind: s.kind,
  limit: s.limit,
  slabs: s.slabs.map((x) => ({
    fromQty: x.from_qty,
    toQty: x.to_qty,
    fromValue: x.from_value,
    supportPerUnit: x.support_per_unit,
    blockSize: x.block_size,
    freeQty: x.free_qty,
    freeItemName: x.free_item_name,
    rewardText: x.reward_text,
    cnAmount: x.cn_amount,
  })),
});

const progressFacts = (p: FeedSchemeProgress) => ({
  units: p.units,
  value: p.value,
  blocksDone: p.blocks_done,
  currentSlab: p.current_slab,
  nextGapUnits: p.next_gap_units,
  nextGapValue: p.next_gap_value,
});

const noticeName = (t: string): string =>
  t.length > SCHEME_NOTICE_NAME_MAX ? `${t.slice(0, SCHEME_NOTICE_NAME_MAX - 1)}…` : t;

function cleanScheme(s: FeedScheme): FeedScheme | null {
  if (schemeTexts(s).some((t) => schemeTextProblem(t) !== null)) return null;
  const c = cleanText;
  return {
    ...s,
    title: c(s.title),
    terms: s.terms.map(c).filter((t) => t !== ''),
    slabs: s.slabs.map((x) => ({
      ...x,
      free_item_name: x.free_item_name === null ? null : c(x.free_item_name),
      reward_text: x.reward_text === null ? null : c(x.reward_text),
    })),
    // A caption the plain-text rule refuses is shown as no caption; the picture stays.
    photos: s.photos.map((p) => {
      const caption = p.caption === null ? null : c(p.caption);
      return {
        ...p,
        caption:
          caption === '' || (caption !== null && schemeTextProblem(caption) !== null)
            ? null
            : caption,
      };
    }),
  };
}

/** Amounts are written to numeric: cut the float noise of the feed to 2 decimals (Ruling 549). */
const r2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);

const duplicate = (xs: string[]): boolean => new Set(xs).size !== xs.length;

export class SchemesSync {
  private readonly now: () => Date;

  constructor(private readonly deps: SchemesSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<SchemesRun> {
    const { pool, log } = this.deps;
    const c = await pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) {
        log.info({ job: 'schemes_sync', outcome: 'busy' }, 'schemes sync already running');
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<SchemesRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      await this.staleCheck(c, now);
      throw err;
    }
    const forbidden = schemeForbiddenKeysIn(raw);
    if (forbidden.length > 0) return this.reject(now, 'forbidden_key', forbidden);
    const parsed = SchemesFeed.safeParse(raw);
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
    const known = new Set(feed.schemes.map((s) => s.code));
    if (duplicate(feed.schemes.map((s) => s.code))) return this.reject(now, 'duplicate_code');
    if (duplicate(feed.progress.map((p) => `${p.card_code}\n${p.scheme_code}`)))
      return this.reject(now, 'duplicate_progress');
    if (feed.progress.some((p) => !known.has(p.scheme_code)))
      return this.reject(now, 'unknown_scheme');

    const today = istToday(now);
    const oldest = istToday(new Date(now.getTime() - SCHEMES_ENDED_KEEP_DAYS * 86_400_000));
    const refused: string[] = [];
    const schemes: FeedScheme[] = [];
    for (const s of feed.schemes) {
      if (s.valid_to < oldest) continue;
      const clean = cleanScheme(s);
      if (clean === null) refused.push(s.code);
      else schemes.push(clean);
    }
    const out = await this.write(c, now, today, oldest, schemes, feed.progress, refused, {
      schemes: feed.emptyConfirmed === true && feed.schemes.length === 0,
      progress: feed.emptyConfirmed === true && feed.progress.length === 0,
    });
    if (out.held !== undefined) {
      const { part, before, kept } = out.held;
      this.deps.log.warn(
        { job: 'schemes_sync', outcome: 'held', reason: 'shrunk', part, before, kept },
        'schemes feed held back',
      );
      await this.alert(now, 'schemes_feed_rejected', { reason: 'shrunk', part, before, kept });
      return { outcome: 'rejected', reason: 'shrunk' };
    }
    // The photos follow the committed run: a photo that cannot be had never blocks the schemes.
    await this.syncPhotos(c, now, schemes, out.stay);
    if (refused.length > 0)
      await this.alert(now, 'schemes_text_refused', { codes: refused.slice(0, MAX_ALERT_CODES) });
    this.deps.log.info(
      {
        job: 'schemes_sync',
        outcome: 'ok',
        schemes: schemes.length,
        progress: out.progress,
        refused: refused.length,
        notices: out.notices,
      },
      'schemes synced',
    );
    return {
      outcome: 'ok',
      schemes: schemes.length,
      progress: out.progress,
      refused: refused.length,
      notices: out.notices,
    };
  }

  /**
   * Scheme photos: keep exactly what the feed lists. A photo held under the same SHA-256 is never
   * fetched again (only its caption and order are refreshed); a new one is fetched through the
   * signed source, checked against the SHA-256 the feed named, re-encoded as WebP (wide + thumb,
   * as catalogue photos) and stored; one the feed no longer lists is deleted. A photo that is
   * refused or cannot be fetched is skipped (a `scheme_photo_refused` alert, codes only) and
   * retried by the next run; it never fails the schemes.
   */
  private async syncPhotos(
    c: pg.PoolClient,
    now: Date,
    schemes: FeedScheme[],
    stay: string[],
  ): Promise<void> {
    const held = await c.query<{ code: string; sha256: string }>(
      `SELECT s.code, p.sha256 FROM catalogue.scheme_photo p
         JOIN catalogue.scheme s ON s.id = p.scheme_id`,
    );
    const have = new Set(held.rows.map((r) => `${r.code}\n${r.sha256}`));
    const refused = new Set<string>();
    let fetched = 0;
    for (const s of schemes) {
      for (const p of s.photos) {
        const key = `${s.code}\n${p.sha256}`;
        if (have.has(key)) {
          await c.query(
            `UPDATE catalogue.scheme_photo SET ord = $3, caption = $4
              WHERE scheme_id = (SELECT id FROM catalogue.scheme WHERE code = $1) AND sha256 = $2
                AND (ord <> $3 OR caption IS DISTINCT FROM $4)`,
            [s.code, p.sha256, p.order, p.caption],
          );
          continue;
        }
        if (fetched >= PHOTOS_PER_RUN) continue;
        fetched += 1;
        try {
          const bytes = await this.deps.source.photo(s.code, p.sha256);
          if (createHash('sha256').update(bytes).digest('hex') !== p.sha256)
            throw new SchemePhotoRefused('sha_mismatch');
          const img = await reencode(bytes);
          await c.query(
            `INSERT INTO catalogue.scheme_photo (scheme_id, ord, sha256, caption, width, height,
                                                 full_webp, thumb_webp, fetched_at)
             SELECT id, $2, $3, $4, $5, $6, $7, $8, $9 FROM catalogue.scheme WHERE code = $1
             ON CONFLICT (scheme_id, sha256) DO UPDATE SET ord = EXCLUDED.ord,
               caption = EXCLUDED.caption`,
            [s.code, p.order, p.sha256, p.caption, img.width, img.height, img.full, img.thumb, now],
          );
        } catch (err) {
          if (err instanceof SchemePhotoRefused || err instanceof PhotoRejected)
            refused.add(s.code);
          else
            this.deps.log.warn(
              {
                job: 'schemes_sync',
                scheme: s.code,
                reason: err instanceof Error ? err.name : 'unknown',
              },
              'scheme photo not fetched',
            );
        }
      }
    }
    // Gone from the feed (removed, or replaced under a new SHA-256).
    const pairs = schemes.flatMap((s) => s.photos.map((p) => ({ code: s.code, sha: p.sha256 })));
    await c.query(
      `DELETE FROM catalogue.scheme_photo p USING catalogue.scheme s
        WHERE s.id = p.scheme_id
          AND s.code <> ALL($3::text[])
          AND NOT EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[]) AS v(code, sha)
                           WHERE v.code = s.code AND v.sha = p.sha256)`,
      [pairs.map((x) => x.code), pairs.map((x) => x.sha), stay],
    );
    if (refused.size > 0)
      await this.alert(now, 'scheme_photo_refused', {
        codes: [...refused].slice(0, MAX_ALERT_CODES),
      });
  }

  private async write(
    c: pg.PoolClient,
    now: Date,
    today: string,
    oldest: string,
    schemes: FeedScheme[],
    allProgress: FeedSchemeProgress[],
    refusedCodes: string[],
    confirmed: { schemes: boolean; progress: boolean },
  ): Promise<{
    progress: number;
    notices: number;
    stay: string[];
    held?: { part: 'schemes' | 'progress'; before: number; kept: number };
  }> {
    const S = schemes;
    try {
      await c.query('BEGIN');
      // Ruling 549: a scheme refused for its text keeps its stored row (the last good words) with
      // its slabs, items, photos, progress and ledger; a refused one never stored is not added.
      const stayRows = await c.query<{ code: string }>(
        'SELECT code FROM catalogue.scheme WHERE code = ANY($1::text[])',
        [refusedCodes],
      );
      const stay = stayRows.rows.map((x) => x.code);
      const keepCodes = [...S.map((s) => s.code), ...stay];
      const hadState = (await c.query('SELECT 1 FROM catalogue.scheme_sync_state WHERE id'))
        .rowCount;
      // What the last run held, to see what changed (and to send each notice once).
      const prev = await c.query<{
        code: string;
        firm_id: string;
        blocks_done: number;
        current_slab: number | null;
        reward_choice: string | null;
      }>(
        `SELECT s.code, p.firm_id, p.blocks_done, p.current_slab, p.reward_choice
           FROM dealer.scheme_progress p JOIN catalogue.scheme s ON s.id = p.scheme_id`,
      );
      const before = new Map(prev.rows.map((r) => [`${r.firm_id}\n${r.code}`, r]));

      // Progress: only known, active firms, and only for schemes that have started.
      const byCode = new Map(S.map((s) => [s.code, s]));
      const firms = await c.query<{ id: string; card_code: string }>(
        'SELECT id, card_code FROM core.firm WHERE active AND card_code = ANY($1::text[])',
        [[...new Set(allProgress.map((p) => p.card_code))]],
      );
      const firmOf = new Map(firms.rows.map((r) => [r.card_code, r.id]));
      const P = allProgress.flatMap((p) => {
        const s = byCode.get(p.scheme_code);
        const firmId = firmOf.get(p.card_code);
        return s !== undefined && firmId !== undefined && s.valid_from <= today
          ? [{ p, s, firmId }]
          : [];
      });
      const schemesBefore = (
        await c.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM catalogue.scheme WHERE valid_to >= $1::date',
          [oldest],
        )
      ).rows[0]!.n;
      // Progress that the new set would still keep: the scheme stays, the firm is active.
      const progressBefore = (
        await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM dealer.scheme_progress p
             JOIN catalogue.scheme s ON s.id = p.scheme_id AND s.code = ANY($1::text[])
             JOIN core.firm f ON f.id = p.firm_id AND f.active`,
          [keepCodes],
        )
      ).rows[0]!.n;
      const stayProgress = (
        await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM dealer.scheme_progress p
             JOIN catalogue.scheme s ON s.id = p.scheme_id AND s.code = ANY($1::text[])
             JOIN core.firm f ON f.id = p.firm_id AND f.active`,
          [stay],
        )
      ).rows[0]!.n;
      const held = (part: 'schemes' | 'progress', before: number, kept: number) => ({
        part,
        before,
        kept,
      });
      const schemesKept = S.length + stay.length;
      const progressKept = P.length + stayProgress;
      let trip: ReturnType<typeof held> | undefined;
      if (
        feedShrinks({
          before: schemesBefore,
          kept: schemesKept,
          emptyConfirmed: confirmed.schemes,
          allowShrink: this.deps.allowShrink,
        })
      )
        trip = held('schemes', schemesBefore, schemesKept);
      else if (
        feedShrinks({
          before: progressBefore,
          kept: progressKept,
          emptyConfirmed: confirmed.progress,
          allowShrink: this.deps.allowShrink,
        })
      )
        trip = held('progress', progressBefore, progressKept);
      if (trip !== undefined) {
        await c.query('ROLLBACK');
        return { progress: 0, notices: 0, stay, held: trip };
      }

      await c.query(
        `INSERT INTO catalogue.scheme (code, title, kind, status, brand, category, valid_from,
                                       valid_to, terms, letter_url, limit_scope, limit_qty,
                                       limit_counts)
         SELECT v.code, v.title, v.kind, v.status, v.brand, v.category, v.valid_from, v.valid_to,
                (SELECT coalesce(array_agg(x), '{}') FROM jsonb_array_elements_text(v.terms) x),
                v.letter_url, v.limit_scope, v.limit_qty, v.limit_counts
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                       $7::date[], $8::date[], $9::jsonb[], $10::text[], $11::text[], $12::int[], $13::text[])
                AS v(code, title, kind, status, brand, category, valid_from, valid_to, terms,
                     letter_url, limit_scope, limit_qty, limit_counts)
         ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title, kind = EXCLUDED.kind,
           status = EXCLUDED.status, brand = EXCLUDED.brand, category = EXCLUDED.category,
           valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
           terms = EXCLUDED.terms, letter_url = EXCLUDED.letter_url,
           limit_scope = EXCLUDED.limit_scope, limit_qty = EXCLUDED.limit_qty,
           limit_counts = EXCLUDED.limit_counts`,
        [
          S.map((s) => s.code),
          S.map((s) => s.title),
          S.map((s) => s.kind),
          S.map((s) => s.status),
          S.map((s) => s.brand),
          S.map((s) => s.category),
          S.map((s) => s.valid_from),
          S.map((s) => s.valid_to),
          S.map((s) => JSON.stringify(s.terms)),
          S.map((s) => s.letter_url),
          S.map((s) => s.limit.scope),
          S.map((s) => s.limit.qty),
          S.map((s) => s.limit.counts),
        ],
      );
      // Gone from the feed: the scheme goes with its slabs, items, progress and ledger.
      await c.query('DELETE FROM catalogue.scheme WHERE code <> ALL($1::text[])', [keepCodes]);
      await c.query('DELETE FROM dealer.scheme_seen WHERE scheme_code <> ALL($1::text[])', [
        keepCodes,
      ]);

      // Replaced whole for the schemes of this run only (a refused scheme keeps its own).
      await c.query(
        `DELETE FROM catalogue.scheme_slab WHERE scheme_id IN
           (SELECT id FROM catalogue.scheme WHERE code = ANY($1::text[]))`,
        [S.map((s) => s.code)],
      );
      const SL = S.flatMap((s) => s.slabs.map((x, ord) => ({ code: s.code, ord, x })));
      for (let i = 0; i < SL.length; i += CHUNK) {
        const L = SL.slice(i, i + CHUNK);
        await c.query(
          `INSERT INTO catalogue.scheme_slab (scheme_id, ord, from_qty, to_qty, from_value,
             support_per_unit, block_size, free_qty, free_item_code, free_item_name,
             reward_options, cn_amount, reward_text)
           SELECT s.id, v.ord, v.from_qty, v.to_qty, v.from_value, v.support_per_unit,
                  v.block_size, v.free_qty, v.free_item_code, v.free_item_name,
                  (SELECT coalesce(array_agg(x), '{}') FROM jsonb_array_elements_text(v.options) x),
                  v.cn_amount, v.reward_text
             FROM unnest($1::text[], $2::smallint[], $3::int[], $4::int[], $5::numeric[],
                         $6::numeric[], $7::int[], $8::int[], $9::text[], $10::text[], $11::jsonb[],
                         $12::numeric[], $13::text[])
                  AS v(code, ord, from_qty, to_qty, from_value, support_per_unit, block_size,
                       free_qty, free_item_code, free_item_name, options, cn_amount, reward_text)
             JOIN catalogue.scheme s ON s.code = v.code`,
          [
            L.map((r) => r.code),
            L.map((r) => r.ord),
            L.map((r) => r.x.from_qty),
            L.map((r) => r.x.to_qty),
            L.map((r) => r2(r.x.from_value)),
            L.map((r) => r2(r.x.support_per_unit)),
            L.map((r) => r.x.block_size),
            L.map((r) => r.x.free_qty),
            L.map((r) => r.x.free_item_code),
            L.map((r) => r.x.free_item_name),
            L.map((r) => JSON.stringify(r.x.reward_options)),
            L.map((r) => r2(r.x.cn_amount)),
            L.map((r) => r.x.reward_text),
          ],
        );
      }
      await c.query(
        `DELETE FROM catalogue.scheme_item WHERE scheme_id IN
           (SELECT id FROM catalogue.scheme WHERE code = ANY($1::text[]))`,
        [S.map((s) => s.code)],
      );
      const IT = S.flatMap((s) => [...new Set(s.items)].map((item) => ({ code: s.code, item })));
      for (let i = 0; i < IT.length; i += CHUNK * 5) {
        const L = IT.slice(i, i + CHUNK * 5);
        await c.query(
          `INSERT INTO catalogue.scheme_item (scheme_id, item_code)
           SELECT s.id, v.item FROM unnest($1::text[], $2::text[]) AS v(code, item)
             JOIN catalogue.scheme s ON s.code = v.code`,
          [L.map((r) => r.code), L.map((r) => r.item)],
        );
      }

      const ids = new Map<string, string>();
      for (let i = 0; i < P.length; i += CHUNK) {
        const L = P.slice(i, i + CHUNK);
        const r = await c.query<{ id: string; firm_id: string; code: string }>(
          `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, units, value, current_slab,
             next_gap_units, next_gap_value, blocks_done, blocks_waiting_choice, earned_amount,
             on_hold_amount, adjusted_amount, reward_choice, settled, updated_at)
           SELECT v.firm_id, s.id, v.units, v.value, v.current_slab, v.gap_u, v.gap_v, v.done,
                  v.waiting, v.earned, v.hold, v.adjusted, v.choice, v.settled, v.updated_at
             FROM unnest($1::uuid[], $2::text[], $3::int[], $4::numeric[], $5::int[], $6::int[],
                         $7::numeric[], $8::int[], $9::int[], $10::numeric[], $11::numeric[],
                         $12::numeric[], $13::text[], $14::boolean[], $15::timestamptz[])
                  AS v(firm_id, code, units, value, current_slab, gap_u, gap_v, done, waiting,
                       earned, hold, adjusted, choice, settled, updated_at)
             JOIN catalogue.scheme s ON s.code = v.code
           ON CONFLICT (firm_id, scheme_id) DO UPDATE SET units = EXCLUDED.units,
             value = EXCLUDED.value, current_slab = EXCLUDED.current_slab,
             next_gap_units = EXCLUDED.next_gap_units, next_gap_value = EXCLUDED.next_gap_value,
             blocks_done = EXCLUDED.blocks_done,
             blocks_waiting_choice = EXCLUDED.blocks_waiting_choice,
             earned_amount = EXCLUDED.earned_amount, on_hold_amount = EXCLUDED.on_hold_amount,
             adjusted_amount = EXCLUDED.adjusted_amount, reward_choice = EXCLUDED.reward_choice,
             settled = EXCLUDED.settled, updated_at = EXCLUDED.updated_at
           RETURNING id, firm_id, (SELECT code FROM catalogue.scheme WHERE id = scheme_id) AS code`,
          [
            L.map((x) => x.firmId),
            L.map((x) => x.p.scheme_code),
            L.map((x) => x.p.units),
            L.map((x) => r2(x.p.value)),
            L.map((x) => x.p.current_slab),
            L.map((x) => x.p.next_gap_units),
            L.map((x) => r2(x.p.next_gap_value)),
            L.map((x) => x.p.blocks_done),
            L.map((x) => x.p.blocks_waiting_choice),
            L.map((x) => r2(x.p.earned_amount)),
            L.map((x) => r2(x.p.on_hold_amount)),
            L.map((x) => r2(x.p.adjusted_amount)),
            L.map((x) => x.p.reward_choice),
            L.map((x) => x.p.settled),
            L.map((x) => x.p.updated_at),
          ],
        );
        for (const row of r.rows) ids.set(`${row.firm_id}\n${row.code}`, row.id);
      }
      // No longer eligible (or not started): the progress goes; the ledger goes with it.
      await c.query(
        `DELETE FROM dealer.scheme_progress p USING catalogue.scheme s
          WHERE s.id = p.scheme_id AND s.code <> ALL($2::text[]) AND p.id <> ALL($1::uuid[])`,
        [[...ids.values()], stay],
      );
      // The ledger of this run's progress is replaced whole; a refused scheme's stays.
      await c.query('DELETE FROM dealer.scheme_line WHERE progress_id = ANY($1::uuid[])', [
        [...ids.values()],
      ]);
      const LN = P.flatMap(({ p, firmId }) =>
        p.lines.map((l, ord) => ({
          progress: ids.get(`${firmId}\n${p.scheme_code}`) ?? '',
          firmId,
          ord,
          l,
        })),
      );
      for (let i = 0; i < LN.length; i += CHUNK) {
        const L = LN.slice(i, i + CHUNK);
        await c.query(
          `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units,
                                           effect, amount)
           SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::int[], $4::date[], $5::text[],
                                $6::int[], $7::text[], $8::numeric[])`,
          [
            L.map((x) => x.progress),
            L.map((x) => x.firmId),
            L.map((x) => x.ord),
            L.map((x) => x.l.date),
            L.map((x) => x.l.doc),
            L.map((x) => x.l.units),
            L.map((x) => x.l.effect),
            L.map((x) => r2(x.l.amount)),
          ],
        );
      }

      const notices = this.notices(P, before, hadState !== 0, today);
      let sent = 0;
      for (let i = 0; i < notices.length; i += CHUNK) {
        const L = notices.slice(i, i + CHUNK);
        const r = await c.query(
          `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, category,
                                            scheme_event)
           SELECT v.firm_id, 'scheme', v.key, v.ref, v.name, v.category, v.event
             FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
                  AS v(firm_id, key, ref, name, category, event)
           ON CONFLICT (firm_id, event_key) DO NOTHING`,
          [
            L.map((n) => n.firmId),
            L.map((n) => n.key),
            L.map((n) => n.code),
            L.map((n) => noticeName(n.title)),
            L.map((n) => n.category),
            L.map((n) => n.event),
          ],
        );
        sent += r.rowCount ?? 0;
      }

      await c.query(
        `INSERT INTO catalogue.scheme_sync_state (id, synced_at, schemes, progress)
         VALUES (true, $1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at,
           schemes = EXCLUDED.schemes, progress = EXCLUDED.progress`,
        [now, schemesKept, progressKept],
      );
      await c.query('COMMIT');
      return { progress: P.length, notices: sent, stay };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  /** The notices this run's changes make. `baseline`: not the first run ever (state existed). */
  private notices(
    P: { p: FeedSchemeProgress; s: FeedScheme; firmId: string }[],
    before: Map<
      string,
      { blocks_done: number; current_slab: number | null; reward_choice: string | null }
    >,
    hadState: boolean,
    today: string,
  ): Notice[] {
    const out: Notice[] = [];
    const recentFrom = istToday(
      new Date(Date.parse(`${today}T00:00:00Z`) - NOTIFY_RECENT_DAYS * 86_400_000),
    );
    for (const { p, s, firmId } of P) {
      const base = { firmId, code: s.code, title: s.title, category: s.category };
      const was = before.get(`${firmId}\n${s.code}`);
      const live = s.status === 'active' && s.valid_from <= today && s.valid_to >= today;
      const sc = camel(s);
      if (hadState && live) {
        if (was === undefined) {
          // Ruling 549: "a new scheme for you" only while the scheme itself is new. A store
          // activated late (first progress row of a scheme running for weeks) records silently.
          if (s.valid_from >= recentFrom)
            out.push({ ...base, event: 'new', key: `scheme:${s.code}:new` });
        } else {
          const now = schemeMilestone(s.kind, {
            blocksDone: p.blocks_done,
            currentSlab: p.current_slab,
          });
          const then = schemeMilestone(s.kind, {
            blocksDone: was.blocks_done,
            currentSlab: was.current_slab,
          });
          if (now > then)
            out.push({ ...base, event: 'reward', key: `scheme:${s.code}:reward:${now}` });
        }
      }
      if (
        hadState &&
        was !== undefined &&
        was.reward_choice === null &&
        p.reward_choice !== null &&
        s.valid_to >= today
      )
        out.push({ ...base, event: 'confirmed', key: `scheme:${s.code}:confirmed` });
      if (live && schemeDaysLeft(s.valid_to, today) <= SCHEME_ENDING_DAYS) {
        const g = schemeGoal(sc, progressFacts(p));
        if ((g.gapUnits ?? 0) > 0 || (g.gapValue ?? 0) > 0)
          out.push({ ...base, event: 'ending', key: `scheme:${s.code}:ending` });
      }
    }
    return out;
  }

  /** `schemes_stale` (once a day) when the last good run is over STALE_ALERT_HOURS old. */
  private async staleCheck(c: pg.PoolClient, now: Date): Promise<void> {
    const r = await c.query<{ synced_at: Date }>(
      'SELECT synced_at FROM catalogue.scheme_sync_state WHERE id',
    );
    const at = r.rows[0]?.synced_at;
    if (at === undefined || now.getTime() - at.getTime() <= STALE_ALERT_HOURS * 3_600_000) return;
    await this.alert(now, 'schemes_stale', { lastGoodRun: at.toISOString() });
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<SchemesRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'schemes_sync', outcome: 'rejected', reason },
      'schemes feed rejected',
    );
    await this.alert(now, 'schemes_feed_rejected', detail);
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
