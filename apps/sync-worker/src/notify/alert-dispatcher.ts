import { BRAND } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { QUARANTINE_REASONS } from '../provisioning/contract.js';
import type { Mailer } from './mailer.js';
import { formatIst } from './message-dispatcher.js';
import { reasonOf } from './otp-dispatcher.js';
import type { WhatsAppSender } from './whatsapp.js';

export interface AlertDispatcherDeps {
  /** portal_sync */
  pool: pg.Pool;
  whatsapp: WhatsAppSender;
  mailer: Mailer;
  log: Logger;
  /** ALERT_MOBILES (E.164) */
  mobiles: string[];
  /** ALERT_EMAILS */
  emails: string[];
}

interface AlertRow {
  id: string;
  at: Date;
  severity: number;
  code: string;
  detail: Record<string, unknown>;
}

const BATCH = 50;
/** Detail keys that are ids or references; nothing else from detail leaves the database. */
const ID_KEY = /(Id|Ids|Ref)$/;
/** Fixed reason codes that may appear too (they are codes, never personal data). */
const REASON_CODES = new Set<string>(QUARANTINE_REASONS);

/**
 * Sends unsent `audit.alert` rows to the security team: WhatsApp template `security_alert`
 * to ALERT_MOBILES and an email to ALERT_EMAILS. Messages carry ids and codes only. A failed
 * send leaves the alert unsent for the next run.
 */
export class AlertDispatcher {
  constructor(private readonly deps: AlertDispatcherDeps) {}

  /** Sends up to 50 unsent alerts; returns how many went out. */
  async runOnce(): Promise<number> {
    const { mobiles, emails } = this.deps;
    if (mobiles.length === 0 && emails.length === 0) return 0;
    const { rows } = await this.deps.pool.query<AlertRow>(
      `SELECT id, at, severity, code, detail FROM audit.alert
        WHERE sent_at IS NULL ORDER BY at, id LIMIT $1`,
      [BATCH],
    );
    let sent = 0;
    for (const a of rows) {
      try {
        const when = formatIst(a.at);
        for (const m of mobiles)
          await this.deps.whatsapp.sendTemplate(m, 'security_alert', [
            String(a.id),
            a.code,
            `severity ${a.severity}`,
            when,
          ]);
        if (emails.length > 0) {
          const ids = Object.entries(a.detail ?? {})
            .filter(([k, v]) => ID_KEY.test(k) || (k === 'reason' && REASON_CODES.has(String(v))))
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
          await this.deps.mailer.send(
            emails,
            `[${BRAND.name}] severity ${a.severity} alert ${a.code} #${a.id}`,
            [
              `Alert #${a.id}`,
              `Code: ${a.code}`,
              `Severity: ${a.severity}`,
              `At: ${when} IST`,
              ...ids,
            ].join('\n'),
          );
        }
        await this.deps.pool.query('UPDATE audit.alert SET sent_at = now() WHERE id = $1', [a.id]);
        sent++;
      } catch (err) {
        this.deps.log.warn(
          { alertId: a.id, code: a.code, reason: reasonOf(err) },
          'alert send failed',
        );
      }
    }
    return sent;
  }
}
