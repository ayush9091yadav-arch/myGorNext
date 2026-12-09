import { BRAND } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { maskMobile } from '../logger.js';
import type { Mailer } from '../notify/mailer.js';
import { formatIst } from '../notify/message-dispatcher.js';
import { adminBlocked, type HeldChange } from './apply.js';
import { applyDueFirmUnblocks } from './firm-block.js';

const LOCK = 'mygronext.provisioning';
const WATCHDOG_MS = 2 * 3_600_000;

export interface ProvisioningJobsDeps {
  /** portal_sync */
  pool: pg.Pool;
  log: Logger;
  mailer: Mailer;
  /** DIGEST_EMAILS */
  digestEmails: string[];
}

/** Held changes, the status-list watchdog and the daily digest (security design §7, §8). */
export class ProvisioningJobs {
  constructor(private readonly deps: ProvisioningJobsDeps) {}

  /**
   * Applies held changes whose 24 h are over (every minute); a new mobile number, an unblock and a
   * role change raise the version (Ruling 49 amended 09-12-2026). A
   * cancelled change (a later block, or a newer event that no longer wants it) is skipped.
   * Returns how many were applied.
   */
  async applyDueChanges(now: Date): Promise<number> {
    const db = await this.deps.pool.connect();
    let applied = 0;
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
      const due = await db.query<{ id: string; person_ref: string; change: HeldChange }>(
        `SELECT id, person_ref, change FROM provisioning.held_change
          WHERE applied_at IS NULL AND cancelled_at IS NULL AND apply_after <= $1
          ORDER BY id`,
        [now],
      );
      for (const h of due.rows) {
        const ok = await this.applyOne(db, h, now);
        await db.query(
          `UPDATE provisioning.held_change SET ${ok ? 'applied_at' : 'cancelled_at'} = $2 WHERE id = $1`,
          [h.id, now],
        );
        if (ok) applied++;
      }
      // Block-gaps ruling: a store unblock whose 24 h hold is over switches the store on.
      applied += await applyDueFirmUnblocks(db, now);
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      db.release();
    }
    return applied;
  }

  private async applyOne(
    db: pg.PoolClient,
    h: { id: string; person_ref: string; change: HeldChange },
    now: Date,
  ): Promise<boolean> {
    const pr = await db.query<{ id: string; status: string; mobile: string }>(
      'SELECT id, status, mobile FROM auth.person WHERE ext_ref = $1 FOR UPDATE',
      [h.person_ref],
    );
    const p = pr.rows[0];
    if (p === undefined) return false;
    const c = h.change;
    if (c.kind === 'contact') {
      const taken = await db.query('SELECT 1 FROM auth.person WHERE mobile = $1 AND id <> $2', [
        c.mobile,
        p.id,
      ]);
      if ((taken.rowCount ?? 0) > 0) {
        await db.query(
          `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 2, 'provisioning_held_conflict', $2)`,
          [now, { heldChangeId: Number(h.id), personRef: h.person_ref }],
        );
        return false;
      }
      // A new number: devices enrolled during the hold go too, the new number starts clean, and
      // every session ends. An e-mail change alone keeps both (Ruling 49 amended 09-12-2026;
      // migration 100 lets the e-mail change without a version bump).
      const newMobile = c.mobile !== p.mobile;
      if (newMobile) await db.query('DELETE FROM auth.trusted_device WHERE person_id = $1', [p.id]);
      await db.query(
        'UPDATE auth.person SET mobile = $2, email = $3, version = version + $4 WHERE id = $1',
        [p.id, c.mobile, c.email, newMobile ? 1 : 0],
      );
    } else if (c.kind === 'unblock') {
      if (p.status !== 'blocked' || (await adminBlocked(db, p.id))) return false;
      await db.query(
        `UPDATE auth.person SET status = 'active', version = version + 1 WHERE id = $1`,
        [p.id],
      );
    } else {
      const f = await db.query('SELECT 1 FROM core.firm WHERE id = $1 AND active', [c.firmId]);
      if ((f.rowCount ?? 0) === 0) return false;
      const was = await db.query<{ role: string; status: string }>(
        'SELECT role, status FROM auth.membership WHERE person_id = $1 AND firm_id = $2',
        [p.id, c.firmId],
      );
      const before = was.rows[0];
      await db.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, 'active')
         ON CONFLICT (person_id, firm_id) DO UPDATE SET role = EXCLUDED.role, status = 'active'`,
        [p.id, c.firmId, c.role],
      );
      // Ruling 49 (amended 09-12-2026): a role change on an active membership signs the person
      // out; a store added or unblocked (more access) does not.
      if (before !== undefined && before.status === 'active' && before.role !== c.role)
        await db.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [p.id]);
    }
    await db.query('INSERT INTO audit.event (at, action, detail) VALUES ($1, $2, $3)', [
      now,
      'provisioning.held_applied',
      { heldChangeId: Number(h.id), personRef: h.person_ref, personId: p.id, kind: c.kind },
    ]);
    return true;
  }

  /** Deletes Owner-loss log rows older than 30 days (they matter for 30 days only). */
  async purgeOwnerLossLog(now: Date): Promise<number> {
    const r = await this.deps.pool.query(
      `DELETE FROM provisioning.membership_block WHERE at < $1::timestamptz - interval '30 days'`,
      [now],
    );
    return r.rowCount ?? 0;
  }

  /**
   * Every 5 min: a severity-2 alert when no status list arrived for 2 h (Sales Connect sends
   * one every 15 min), at most once per 2 h. Silent until the first provisioning event ever.
   */
  async statusListWatchdog(now: Date): Promise<boolean> {
    const r = await this.deps.pool.query<{ last: Date | null; n: string }>(
      `SELECT max(received_at) FILTER (WHERE type = 'status.list' AND outcome = 'applied') AS last,
              count(*) AS n
         FROM provisioning.event WHERE received_at <= $1`,
      [now],
    );
    const row = r.rows[0];
    if (Number(row?.n ?? 0) === 0) return false;
    if (row?.last && now.getTime() - row.last.getTime() <= WATCHDOG_MS) return false;
    const recent = await this.deps.pool.query(
      `SELECT 1 FROM audit.alert WHERE code = 'provisioning_status_list_missing'
          AND at > $1::timestamptz - interval '2 hours' AND at <= $1`,
      [now],
    );
    if ((recent.rowCount ?? 0) > 0) return false;
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 2, 'provisioning_status_list_missing', '{}')`,
      [now],
    );
    this.deps.log.warn('no provisioning status list for 2 hours');
    return true;
  }

  /**
   * 08:00 IST: every provisioning event of the last 24 h to DIGEST_EMAILS, so a hacked Xcelerate
   * cannot hide its own pushes. Counts by type and outcome, then each event with its personRef
   * and the person's mobile masked to the last 4 digits.
   */
  async sendDailyDigest(now: Date): Promise<boolean> {
    if (this.deps.digestEmails.length === 0) return false;
    const counts = await this.deps.pool.query<{ type: string; outcome: string; n: string }>(
      `SELECT type, outcome, count(*) AS n FROM provisioning.event
        WHERE received_at > $1::timestamptz - interval '24 hours' AND received_at <= $1
        GROUP BY type, outcome ORDER BY type, outcome`,
      [now],
    );
    const events = await this.deps.pool.query<{
      received_at: Date;
      type: string;
      outcome: string;
      reason: string | null;
      person_ref: string | null;
      mobile: string | null;
    }>(
      `SELECT e.received_at, e.type, e.outcome, e.reason, e.person_ref, p.mobile
         FROM provisioning.event e LEFT JOIN auth.person p ON p.ext_ref = e.person_ref
        WHERE e.received_at > $1::timestamptz - interval '24 hours' AND e.received_at <= $1
        ORDER BY e.received_at, e.event_id`,
      [now],
    );
    const lines = [
      `${BRAND.name}: provisioning events, 24 h to ${formatIst(now)} IST`,
      '',
      'Counts (type, outcome, events):',
      ...(counts.rows.length === 0
        ? ['  none']
        : counts.rows.map((c) => `  ${c.type} ${c.outcome} ${c.n}`)),
      '',
      'Events:',
      ...events.rows.map((e) =>
        [
          ' ',
          formatIst(e.received_at),
          e.type,
          e.outcome,
          e.reason ?? '-',
          e.person_ref ?? '-',
          e.mobile ? maskMobile(e.mobile) : '-',
        ].join(' '),
      ),
    ];
    await this.deps.mailer.send(
      this.deps.digestEmails,
      `${BRAND.name}: provisioning digest ${formatIst(now).slice(0, 10)}`,
      lines.join('\n'),
    );
    return true;
  }
}
