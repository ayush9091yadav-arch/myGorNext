/**
 * Contact feed sync (Ruling 525): the Sales Connect contact feed -> catalogue.contact_settings
 * (one row): GroNext's contact number and the "Allow app store reviewer login" switch with its
 * until date. Every 5 minutes; each good run stamps fetched_at, and the API treats a row older
 * than 30 minutes as "reviewer sign-in off" (fail closed when Sales Connect cannot be reached).
 *
 * A document the strict contract refuses (or the source refuses: bad signature, too large)
 * writes nothing new, switches the reviewer sign-in off at once (the contact number stays), and
 * raises one `contact_feed_rejected` alert a day with the reason and key paths only. A network
 * error just fails the run (the row then goes stale).
 */
import { ContactFeed } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import type { ContactSource } from './source.js';

const ALERT_REPEAT_HOURS = 24;

export type ContactRun =
  { outcome: 'ok'; reviewLogin: boolean } | { outcome: 'rejected'; reason: string };

export class ContactSync {
  private readonly now: () => Date;

  constructor(
    private readonly deps: { pool: pg.Pool; source: ContactSource; log: Logger; now?: () => Date },
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<ContactRun> {
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(err.reason, []);
      throw err;
    }
    const parsed = ContactFeed.safeParse(raw);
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
    await this.deps.pool.query(
      `INSERT INTO catalogue.contact_settings (id, contact_phone, review_login_enabled,
                                               review_login_until, fetched_at)
       VALUES (true, $1, $2, $3::date, $4)
       ON CONFLICT (id) DO UPDATE SET contact_phone = EXCLUDED.contact_phone,
         review_login_enabled = EXCLUDED.review_login_enabled,
         review_login_until = EXCLUDED.review_login_until, fetched_at = EXCLUDED.fetched_at`,
      [f.phone, f.reviewLogin.enabled, f.reviewLogin.until, this.now()],
    );
    this.deps.log.info(
      { job: 'contact_sync', reviewLogin: f.reviewLogin.enabled },
      'contact feed synced',
    );
    return { outcome: 'ok', reviewLogin: f.reviewLogin.enabled };
  }

  private async reject(reason: string, paths: string[]): Promise<ContactRun> {
    await this.deps.pool.query(
      'UPDATE catalogue.contact_settings SET review_login_enabled = false WHERE id',
    );
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'contact_feed_rejected', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'contact_feed_rejected' AND at > $1::timestamptz - make_interval(hours => $3))`,
      [this.now(), JSON.stringify({ reason, paths }), ALERT_REPEAT_HOURS],
    );
    this.deps.log.warn({ job: 'contact_sync', reason }, 'contact feed rejected');
    return { outcome: 'rejected', reason };
  }
}
