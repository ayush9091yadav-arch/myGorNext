/**
 * Broadcasts sync (docs/notify-settings-contract.md): the Sales Connect broadcasts feed ("Send
 * notification", plus announcements and letters pushed on request) -> one in-app notice per
 * eligible firm (dealer.notification kind `broadcast`), which the push fan-out then sends to each
 * person of the firm (the settings' type row and quiet hours apply there). Every 2 minutes.
 *
 * The feed carries sent, due, not yet expired items with the audience already resolved to
 * card codes (Sales Connect has no approval step for them: only the CE, IT and SDA Heads send;
 * nothing here reads an approval field). Here: the document is checked strictly (a forbidden stock/cost key or a bad shape
 * rejects the run: nothing is written, one `broadcasts_feed_rejected` alert a day); a duplicate id
 * rejects it. Each broadcast is then checked on its own: title and text pass the partner rules
 * (no price, link, contact, NLC, stock, credit limit, firm or portal wording), else it is dropped
 * with one `broadcasts_text_refused` alert a day naming the ids. Due means send_at <= now <
 * expires_at, and send_at at most 24 hours ago (BROADCAST_MAX_AGE_HOURS).
 *
 * One notice per (firm, broadcast id): the event key is `broadcast:<id>`, so a re-run or a
 * resend of the same id changes nothing; editing a sent broadcast never resends it. A firm gets
 * at most the settings' daily cap (default 2) of broadcasts per IST day: one over the cap waits,
 * and is made on a later run if it is still due when the next day's count starts. Only
 * active firms named by card code are reached; unknown cards are left out. The notice carries a
 * target in `opens` (home, product, brand, scheme or letter) and its code in `ref`.
 *
 * The run holds a session advisory lock; a second run returns `busy`. Logs carry counts and ids.
 */
import {
  BROADCAST_MAX_AGE_HOURS,
  BROADCAST_TEXT_MAX,
  BROADCAST_TITLE_MAX,
  BroadcastsFeed,
  DEFAULT_TYPE_SETTING,
  type NotifyTypeSetting,
  broadcastForbiddenKeysIn,
  broadcastTextProblem,
  broadcastTypeOf,
  cleanText,
  istToday,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import type { BroadcastsSource } from './source.js';

const LOCK_KEY = 'broadcasts_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_IDS = 20;
const DEFAULT_CAP = 2;
const CHUNK = 2000;

export type BroadcastsRun =
  | { outcome: 'ok'; broadcasts: number; notices: number; refused: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface BroadcastsSyncDeps {
  pool: pg.Pool;
  source: BroadcastsSource;
  log: Logger;
  now?: () => Date;
}

export class BroadcastsSync {
  private readonly now: () => Date;

  constructor(private readonly deps: BroadcastsSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<BroadcastsRun> {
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
        log.info({ job: 'broadcasts_sync', outcome: 'busy' }, 'broadcasts sync already running');
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<BroadcastsRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      throw err;
    }
    const forbidden = broadcastForbiddenKeysIn(raw);
    if (forbidden.length > 0) return this.reject(now, 'forbidden_key', forbidden);
    const parsed = BroadcastsFeed.safeParse(raw);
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
    const ids = parsed.data.broadcasts.map((b) => b.id);
    if (new Set(ids).size !== ids.length) return this.reject(now, 'duplicate_id');

    const refused: string[] = [];
    const due = [];
    for (const b of parsed.data.broadcasts) {
      // Not yet due, expired, or sent more than a day ago (a late push is noise): skipped.
      if (
        Date.parse(b.send_at) > now.getTime() ||
        Date.parse(b.expires_at) <= now.getTime() ||
        now.getTime() - Date.parse(b.send_at) > BROADCAST_MAX_AGE_HOURS * 3600_000
      )
        continue;
      if (
        broadcastTextProblem(b.title, BROADCAST_TITLE_MAX) !== null ||
        broadcastTextProblem(b.text, BROADCAST_TEXT_MAX) !== null
      ) {
        refused.push(b.id);
        continue;
      }
      due.push({ ...b, title: cleanText(b.title), text: cleanText(b.text) });
    }

    const notices = await this.write(c, now, due);
    if (refused.length > 0)
      await this.alert(now, 'broadcasts_text_refused', { ids: refused.slice(0, MAX_ALERT_IDS) });
    this.deps.log.info(
      {
        job: 'broadcasts_sync',
        outcome: 'ok',
        broadcasts: due.length,
        notices,
        refused: refused.length,
      },
      'broadcasts synced',
    );
    return { outcome: 'ok', broadcasts: due.length, notices, refused: refused.length };
  }

  private async write(
    c: pg.PoolClient,
    now: Date,
    due: {
      id: string;
      title: string;
      text: string;
      opens: { kind: string; ref: string | null } | null;
      send_at: string;
      card_codes: string[];
    }[],
  ): Promise<number> {
    if (due.length === 0) return 0;
    const today = istToday(now);
    // IST day bounds as instants, for the daily cap.
    const dayStart = new Date(Date.parse(`${today}T00:00:00Z`) - 330 * 60_000);
    const settings = await c.query<{
      broadcast_daily_cap: number;
      types: Record<string, NotifyTypeSetting>;
    }>('SELECT broadcast_daily_cap, types FROM catalogue.notify_settings WHERE id');
    const cap = settings.rows[0]?.broadcast_daily_cap ?? DEFAULT_CAP;
    const types = settings.rows[0]?.types ?? {};
    let made = 0;
    try {
      await c.query('BEGIN');
      // Oldest first, so a firm over its cap keeps the earlier ones of the day.
      for (const b of [...due].sort((x, y) => Date.parse(x.send_at) - Date.parse(y.send_at))) {
        // A type GroNext switched off for both push and the in-app list makes no notice at all
        // (made later if it is switched back on while the broadcast is still due).
        const t = types[broadcastTypeOf(b.id)] ?? DEFAULT_TYPE_SETTING;
        if (!t.push && !t.in_app) continue;
        const cards = [...new Set(b.card_codes)];
        for (let i = 0; i < cards.length; i += CHUNK) {
          const r = await c.query(
            `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, body, opens,
                                              broadcast_type, created_at)
             SELECT f.id, 'broadcast', 'broadcast:' || $1::text, $2, $3, $4, $5, $6, $7
               FROM core.firm f
              WHERE f.active AND f.card_code = ANY($8::text[])
                AND NOT EXISTS (SELECT 1 FROM dealer.notification x
                                 WHERE x.firm_id = f.id AND x.event_key = 'broadcast:' || $1::text)
                AND (SELECT count(*) FROM dealer.notification x
                      WHERE x.firm_id = f.id AND x.kind = 'broadcast'
                        AND x.created_at >= $9::timestamptz) < $10
             ON CONFLICT (firm_id, event_key) DO NOTHING`,
            [
              b.id,
              b.opens === null || b.opens.kind === 'home' ? null : b.opens.ref,
              b.title,
              b.text,
              b.opens?.kind ?? 'home',
              broadcastTypeOf(b.id),
              now,
              cards.slice(i, i + CHUNK),
              dayStart,
              cap,
            ],
          );
          made += r.rowCount ?? 0;
        }
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
    return made;
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<BroadcastsRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'broadcasts_sync', outcome: 'rejected', reason },
      'broadcasts feed rejected',
    );
    await this.alert(now, 'broadcasts_feed_rejected', detail);
    return { outcome: 'rejected', reason };
  }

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
