/**
 * Settings sync (docs/notify-settings-contract.md): the Sales Connect settings feed ("myGroNext
 * Settings") -> catalogue.notify_settings, ONE row, the last good copy. Every 5 minutes. It says which
 * notification types send a push and show in-app, whether amounts show, the global quiet hours
 * and the broadcast daily cap; the notify jobs and the API read the row.
 *
 * A document the strict contract refuses (a bad shape, an unknown kind, a doubled kind, or one
 * the source refuses: bad signature, too large) writes nothing: the last good copy stays, and one
 * `settings_feed_rejected` alert a day names the reason and key paths (never values). A network
 * error just fails the run. With no copy ever, the defaults apply (all on, amounts off, no quiet
 * hours): that is the notify jobs' job, not a row here.
 */
import { SettingsFeed, hhmmToMinutes } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import type { SettingsSource } from './source.js';

const ALERT_REPEAT_HOURS = 24;

export type SettingsRun =
  { outcome: 'ok'; types: number } | { outcome: 'rejected'; reason: string };

export class SettingsSync {
  private readonly now: () => Date;

  constructor(
    private readonly deps: { pool: pg.Pool; source: SettingsSource; log: Logger; now?: () => Date },
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<SettingsRun> {
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(err.reason, []);
      throw err;
    }
    const parsed = SettingsFeed.safeParse(raw);
    if (!parsed.success)
      return this.reject(
        'bad_shape',
        parsed.error.issues.slice(0, 10).flatMap((i) => {
          const at = i.path.map(String).join('.');
          return i.code === 'unrecognized_keys'
            ? i.keys.map((k) => (at ? `${at}.${k}` : k))
            : [at || '(root)'];
        }),
      );
    const f = parsed.data;
    const kinds = f.notification_types.map((t) => t.kind);
    if (new Set(kinds).size !== kinds.length) return this.reject('duplicate_kind', []);
    const types = Object.fromEntries(
      f.notification_types.map((t) => [
        t.kind,
        { push: t.push, in_app: t.in_app, show_amounts: t.show_amounts },
      ]),
    );
    await this.deps.pool.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, quiet_from, quiet_to,
                                         broadcast_daily_cap)
       VALUES (true, $1, $2::jsonb, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at, types = EXCLUDED.types,
         quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to,
         broadcast_daily_cap = EXCLUDED.broadcast_daily_cap`,
      [
        this.now(),
        JSON.stringify(types),
        f.quiet_hours === null ? null : hhmmToMinutes(f.quiet_hours.start),
        f.quiet_hours === null ? null : hhmmToMinutes(f.quiet_hours.end),
        f.broadcast_daily_cap,
      ],
    );
    this.deps.log.info(
      { job: 'settings_sync', outcome: 'ok', types: kinds.length },
      'notification settings synced',
    );
    return { outcome: 'ok', types: kinds.length };
  }

  private async reject(reason: string, paths: string[]): Promise<SettingsRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths.length > 0) detail['paths'] = paths.map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'settings_sync', outcome: 'rejected', reason },
      'settings feed rejected',
    );
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'settings_feed_rejected', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'settings_feed_rejected'
             AND at > $1::timestamptz - make_interval(hours => $3))`,
      [this.now(), JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
    return { outcome: 'rejected', reason };
  }
}
