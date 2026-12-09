/**
 * Team sync (plan 9, rulings 139-146): one SC-6 team feed -> dealer.team_contact, plus the status
 * of the firms' portal issues (dealer.partner_issue.status).
 *
 * Gate, as the offers sync: the raw JSON is walked for stock-like keys before the strict schema;
 * either refusal (or a document the source refuses), or a card code listed twice, rejects the
 * whole run: nothing is written, the old contacts stay, and a severity-2 `team_feed_rejected`
 * alert (reason + key paths, never values) is raised at most once in 24 hours. A network error
 * just fails the run (`team_stale` once a day when the last good run is over 2 hours old).
 *
 * A good feed: every name and the territory are cleaned and must be plain (`teamNameProblem`); a
 * refused one is dropped (null: the card falls back one step) and one `team_text_refused` alert a
 * day names the card codes, never the text. Only activated firms are kept. ONE transaction
 * replaces the rows of the listed firms, deletes the rows of firms the feed no longer lists (they
 * show the desks), and applies each issue status to the issue of the SAME firm only (an id under
 * another card code is ignored). Logs and alerts carry counts, reasons and codes only.
 */
import {
  type IssueStatus,
  TeamFeed,
  type TeamFeedFirm,
  cleanText,
  stockKeysIn,
  teamNameProblem,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import { feedShrinks } from '../feed-guard.js';
import type { TeamSource } from './source.js';

const LOCK_KEY = 'team_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_CODES = 20;
/** An unreachable feed this long after the last good run raises `team_stale`. */
const STALE_ALERT_HOURS = 2;

export type TeamRun =
  | { outcome: 'ok'; firms: number; refused: number; statuses: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface TeamSyncDeps {
  pool: pg.Pool;
  source: TeamSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK=true: the shrink guard is off (Ruling 549). */
  allowShrink?: boolean;
}

/** A name cleaned for partners, or null when empty or not plain (refused). */
function plainName(name: string | null | undefined): { v: string | null; refused: boolean } {
  if (name === null || name === undefined) return { v: null, refused: false };
  const t = cleanText(name);
  if (t === '') return { v: null, refused: false };
  return teamNameProblem(t) === null ? { v: t, refused: false } : { v: null, refused: true };
}

interface Row {
  firmId: string;
  territory: string | null;
  buys: string[];
  salesPerson: string | null;
  hasMap: boolean;
  owners: [string | null, string | null, string | null];
}

export class TeamSync {
  private readonly now: () => Date;

  constructor(private readonly deps: TeamSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<TeamRun> {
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
        log.info({ job: 'team_sync', outcome: 'busy' }, 'team sync already running');
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<TeamRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      await this.staleCheck(c, now);
      throw err;
    }
    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject(now, 'stock_key', stock);
    const parsed = TeamFeed.safeParse(raw);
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
    const codes = feed.firms.map((f) => f.cardCode);
    if (new Set(codes).size !== codes.length) return this.reject(now, 'duplicate_code');

    const known = await c.query<{ id: string; card_code: string }>(
      'SELECT id, card_code FROM core.firm WHERE active AND card_code = ANY($1::text[])',
      [codes],
    );
    const firmOf = new Map(known.rows.map((r) => [r.card_code, r.id]));
    const refused: string[] = [];
    const rows: Row[] = [];
    const statuses: { id: string; firmId: string; status: IssueStatus; at: string }[] = [];
    for (const f of feed.firms) {
      const firmId = firmOf.get(f.cardCode);
      if (firmId === undefined) continue;
      const { row, bad } = this.toRow(firmId, f);
      if (bad) refused.push(f.cardCode);
      rows.push(row);
      for (const i of f.issues)
        statuses.push({ id: i.id, firmId, status: i.status, at: i.updatedAt });
    }

    // Ruling 549: a feed that would empty or halve the cards on show is held back, nothing written.
    // Only stored cards of firms that are still active count (the new set could keep them).
    const before = (
      await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM dealer.team_contact t
           JOIN core.firm f ON f.id = t.firm_id AND f.active`,
      )
    ).rows[0]!.n;
    if (
      feedShrinks({
        before,
        kept: rows.length,
        emptyConfirmed: feed.emptyConfirmed === true,
        allowShrink: this.deps.allowShrink,
      })
    ) {
      const kept = rows.length;
      this.deps.log.warn(
        { job: 'team_sync', outcome: 'held', reason: 'shrunk', before, kept },
        'team feed held back',
      );
      await this.alert(now, 'team_feed_rejected', { reason: 'shrunk', before, kept });
      return { outcome: 'rejected', reason: 'shrunk' };
    }

    const applied = await this.write(c, now, rows, statuses);
    if (refused.length > 0)
      await this.alert(now, 'team_text_refused', { firms: refused.slice(0, MAX_ALERT_CODES) });
    this.deps.log.info(
      {
        job: 'team_sync',
        outcome: 'ok',
        firms: rows.length,
        refused: refused.length,
        statuses: applied,
      },
      'team synced',
    );
    return { outcome: 'ok', firms: rows.length, refused: refused.length, statuses: applied };
  }

  private toRow(firmId: string, f: TeamFeedFirm): { row: Row; bad: boolean } {
    const territory = plainName(f.territory);
    const sales = plainName(f.salesPerson?.name);
    const o = f.territoryOwners;
    const owners = [plainName(o?.IT?.name), plainName(o?.CE?.name), plainName(o?.SDA?.name)];
    const bad = [territory, sales, ...owners].some((x) => x.refused);
    return {
      bad,
      row: {
        firmId,
        territory: territory.v,
        buys: [...new Set(f.buys)],
        salesPerson: sales.v,
        hasMap: o !== null,
        owners: [owners[0]!.v, owners[1]!.v, owners[2]!.v],
      },
    };
  }

  /** One transaction; returns how many issue statuses changed. */
  private async write(
    c: pg.PoolClient,
    now: Date,
    R: Row[],
    S: { id: string; firmId: string; status: IssueStatus; at: string }[],
  ): Promise<number> {
    try {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO dealer.team_contact (firm_id, territory, buys, sales_person, has_map,
                                          owner_it, owner_ce, owner_sda, synced_at)
         SELECT v.firm_id, v.territory, string_to_array(v.buys, ','), v.sales_person, v.has_map,
                v.owner_it, v.owner_ce, v.owner_sda, $9
           FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::boolean[],
                       $6::text[], $7::text[], $8::text[])
                AS v(firm_id, territory, buys, sales_person, has_map, owner_it, owner_ce, owner_sda)
         ON CONFLICT (firm_id) DO UPDATE SET territory = EXCLUDED.territory,
           buys = EXCLUDED.buys, sales_person = EXCLUDED.sales_person,
           has_map = EXCLUDED.has_map, owner_it = EXCLUDED.owner_it,
           owner_ce = EXCLUDED.owner_ce, owner_sda = EXCLUDED.owner_sda,
           synced_at = EXCLUDED.synced_at`,
        [
          R.map((r) => r.firmId),
          R.map((r) => r.territory),
          R.map((r) => r.buys.join(',')),
          R.map((r) => r.salesPerson),
          R.map((r) => r.hasMap),
          R.map((r) => r.owners[0]),
          R.map((r) => r.owners[1]),
          R.map((r) => r.owners[2]),
          now,
        ],
      );
      await c.query('DELETE FROM dealer.team_contact WHERE firm_id <> ALL($1::uuid[])', [
        R.map((r) => r.firmId),
      ]);
      // Status back (ruling 147): only the issue with that id AND that firm; only a change.
      const changed = await c.query(
        // The time is Sales Connect's, kept inside the report's own life (never before it was
        // sent, never after this run), so a wrong clock there cannot show a future date.
        `UPDATE dealer.partner_issue p
            SET status = v.status, status_at = greatest(p.created_at, least(v.at, $5))
           FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::timestamptz[])
                AS v(id, firm_id, status, at)
          WHERE p.id = v.id AND p.firm_id = v.firm_id AND p.status <> v.status`,
        [
          S.map((s) => s.id),
          S.map((s) => s.firmId),
          S.map((s) => s.status),
          S.map((s) => s.at),
          now,
        ],
      );
      await c.query('COMMIT');
      return changed.rowCount ?? 0;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  /** `team_stale` (once a day) when the last good run is over STALE_ALERT_HOURS old. */
  private async staleCheck(c: pg.PoolClient, now: Date): Promise<void> {
    const r = await c.query<{ at: Date | null }>(
      'SELECT max(synced_at) AS at FROM dealer.team_contact',
    );
    const at = r.rows[0]?.at ?? null;
    if (at === null || now.getTime() - at.getTime() <= STALE_ALERT_HOURS * 3_600_000) return;
    await this.alert(now, 'team_stale', { lastGoodRun: at.toISOString() });
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<TeamRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn({ job: 'team_sync', outcome: 'rejected', reason }, 'team feed rejected');
    await this.alert(now, 'team_feed_rejected', detail);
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
