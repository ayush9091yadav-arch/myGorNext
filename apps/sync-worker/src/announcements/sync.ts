/**
 * Announcements sync (Ruling 411, docs/announcements-contract.md): one SC-9 feed ->
 * catalogue.announcement, dealer.announcement_firm.
 *
 * Gate: the raw JSON is walked for stock-like keys before the strict schema; either refusal (or
 * a document the source refuses: bad signature, too large) or a duplicate code rejects the whole
 * run: nothing is written, the bar stays as it was, and one severity-2
 * `announcements_feed_rejected` alert (reason + key paths, never values) is raised a day. A
 * network error just fails the run.
 *
 * A good feed replaces the set (Sales Connect sends every approved, not withdrawn, not expired
 * announcement): one not listed any more (withdrawn, expired) is deleted with its audience and
 * dismissals, so it leaves the app at the next poll. Expired ones (validTill before IST today)
 * are left out here too; future ones are kept so they show on their first day. Each text is
 * cleaned and checked (announcementTextProblem: never a price or a percentage); a bad one is
 * dropped on its own with one `announcements_text_refused` alert a day naming the codes, never the
 * text. A targeted announcement keeps only the firms known here and active; with none it is not
 * stored. Upserts by code keep the id, so a person's × survives a re-sync.
 *
 * The run holds a session advisory lock; a second run returns `busy`.
 */
import {
  AnnouncementsFeed,
  type FeedAnnouncement,
  announcementTextProblem,
  cleanText,
  istToday,
  stockKeysIn,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import { feedShrinks } from '../feed-guard.js';
import type { AnnouncementsSource } from './source.js';

const LOCK_KEY = 'announcements_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_CODES = 20;

export type AnnouncementsRun =
  | { outcome: 'ok'; announcements: number; refused: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface AnnouncementsSyncDeps {
  pool: pg.Pool;
  source: AnnouncementsSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK=true: the shrink guard is off (Ruling 549). */
  allowShrink?: boolean;
}

export class AnnouncementsSync {
  private readonly now: () => Date;

  constructor(private readonly deps: AnnouncementsSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<AnnouncementsRun> {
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
        log.info(
          { job: 'announcements_sync', outcome: 'busy' },
          'announcements sync already running',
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

  private async locked(c: pg.PoolClient): Promise<AnnouncementsRun> {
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
    const parsed = AnnouncementsFeed.safeParse(raw);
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
    const items = parsed.data.announcements;
    if (new Set(items.map((a) => a.code)).size !== items.length)
      return this.reject(now, 'duplicate_code');

    const today = istToday(now);
    const refused: string[] = [];
    const keep: FeedAnnouncement[] = [];
    for (const a of items) {
      if (a.validTill < today) continue;
      if (announcementTextProblem(a.text) !== null) refused.push(a.code);
      else keep.push({ ...a, text: cleanText(a.text) });
    }

    const done = await this.write(c, now, keep, refused, parsed.data.emptyConfirmed === true);
    if (done.held !== undefined) {
      const { before, kept } = done.held;
      this.deps.log.warn(
        { job: 'announcements_sync', outcome: 'held', reason: 'shrunk', before, kept },
        'announcements feed held back',
      );
      await this.alert(now, 'announcements_feed_rejected', { reason: 'shrunk', before, kept });
      return { outcome: 'rejected', reason: 'shrunk' };
    }
    const stored = done.count;
    if (refused.length > 0)
      await this.alert(now, 'announcements_text_refused', {
        codes: refused.slice(0, MAX_ALERT_CODES),
      });
    this.deps.log.info(
      { job: 'announcements_sync', outcome: 'ok', announcements: stored, refused: refused.length },
      'announcements synced',
    );
    return { outcome: 'ok', announcements: stored, refused: refused.length };
  }

  /**
   * One transaction: upsert by code, replace the audiences, delete the rest; returns the count.
   * Ruling 549: an announcement refused for its text keeps its stored row (the last good words);
   * and a feed that would empty or halve the announcements on show is held back (`held`).
   */
  private async write(
    c: pg.PoolClient,
    now: Date,
    items: FeedAnnouncement[],
    refusedCodes: string[],
    emptyConfirmed: boolean,
  ): Promise<{ count: number; held?: { before: number; kept: number } }> {
    try {
      await c.query('BEGIN');
      const codes = [
        ...new Set(items.filter((a) => a.audience === 'firms').flatMap((a) => a.firms)),
      ];
      const known = await c.query<{ id: string; card_code: string }>(
        'SELECT id, card_code FROM core.firm WHERE active AND card_code = ANY($1::text[])',
        [codes],
      );
      const firmOf = new Map(known.rows.map((r) => [r.card_code, r.id]));
      const audience = new Map<string, string[]>();
      const A: FeedAnnouncement[] = [];
      for (const a of items) {
        if (a.audience === 'all') {
          A.push(a);
          continue;
        }
        const ids = [...new Set(a.firms.map((f) => firmOf.get(f)).filter((x) => x !== undefined))];
        if (ids.length === 0) continue;
        audience.set(a.code, ids);
        A.push(a);
      }
      const stay = await c.query<{ code: string }>(
        'SELECT code FROM catalogue.announcement WHERE code = ANY($1::text[])',
        [refusedCodes],
      );
      const stayCodes = stay.rows.map((r) => r.code);
      // Only announcements the new set would still keep count: an ended one leaves by itself.
      const beforeN = (
        await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM catalogue.announcement WHERE valid_till >= $1::date`,
          [istToday(now)],
        )
      ).rows[0]!.n;
      const keptN = A.length + stayCodes.length;
      if (
        feedShrinks({
          before: beforeN,
          kept: keptN,
          emptyConfirmed,
          allowShrink: this.deps.allowShrink,
        })
      ) {
        await c.query('ROLLBACK');
        return { count: 0, held: { before: beforeN, kept: keptN } };
      }
      await c.query(
        `INSERT INTO catalogue.announcement (code, text, priority, link_target, link_ref,
                                             valid_from, valid_till, published_at, audience_all)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                              $6::date[], $7::date[], $8::timestamptz[], $9::boolean[])
         ON CONFLICT (code) DO UPDATE SET text = EXCLUDED.text, priority = EXCLUDED.priority,
           link_target = EXCLUDED.link_target, link_ref = EXCLUDED.link_ref,
           valid_from = EXCLUDED.valid_from, valid_till = EXCLUDED.valid_till,
           published_at = EXCLUDED.published_at, audience_all = EXCLUDED.audience_all`,
        [
          A.map((a) => a.code),
          A.map((a) => a.text),
          A.map((a) => a.priority),
          A.map((a) => a.link?.target ?? null),
          A.map((a) => a.link?.ref ?? null),
          A.map((a) => a.validFrom),
          A.map((a) => a.validTill),
          A.map((a) => a.publishedAt),
          A.map((a) => a.audience === 'all'),
        ],
      );
      // Withdrawn, expired, refused or without a firm: gone, with their audience and dismissals.
      await c.query('DELETE FROM catalogue.announcement WHERE code <> ALL($1::text[])', [
        [...A.map((a) => a.code), ...stayCodes],
      ]);
      // The audiences of the announcements in this run are replaced; a refused one keeps its own.
      await c.query(
        `DELETE FROM dealer.announcement_firm f USING catalogue.announcement a
          WHERE a.id = f.announcement_id AND a.code <> ALL($1::text[])`,
        [stayCodes],
      );
      const F = [...audience.entries()].flatMap(([code, ids]) => ids.map((id) => ({ code, id })));
      if (F.length > 0)
        await c.query(
          `INSERT INTO dealer.announcement_firm (announcement_id, firm_id)
           SELECT a.id, v.firm_id FROM unnest($1::text[], $2::uuid[]) AS v(code, firm_id)
             JOIN catalogue.announcement a ON a.code = v.code`,
          [F.map((x) => x.code), F.map((x) => x.id)],
        );
      await c.query(
        `INSERT INTO catalogue.announcement_sync_state (id, synced_at, announcements)
         VALUES (true, $1, $2)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at,
           announcements = EXCLUDED.announcements`,
        [now, A.length + stayCodes.length],
      );
      await c.query('COMMIT');
      return { count: A.length };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<AnnouncementsRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'announcements_sync', outcome: 'rejected', reason },
      'announcements feed rejected',
    );
    await this.alert(now, 'announcements_feed_rejected', detail);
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
