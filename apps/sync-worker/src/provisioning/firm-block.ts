import type pg from 'pg';
import { firmLockSql, purgeFirmData } from '../account/sync.js';
import type { NoticeChange } from '../notify/message-dispatcher.js';
import type { FirmBlock, FirmUnblock } from './contract.js';

/**
 * "Block store for everyone" and "Unblock store" from Sales Connect (block-gaps ruling,
 * 08-12-2026). A block switches the store off exactly as the admin CLI's `firm:deactivate` does
 * (`core.firm.active = false`; migration 069 notifies the API so everyone of the store gets 401 at
 * once; its account data and sync state are purged under the per-firm lock, Ruling 97). It is
 * never reactivated automatically: only a Credit Head's "Unblock store", held 24 h with notice to
 * the store's Owners, or the admin CLI `firm:activate`. A store switched off by the CLI cannot be
 * switched on by a provisioning unblock (`not_blocked_here`).
 */

type Db = pg.PoolClient;

interface StoreResult {
  outcome: 'applied' | 'held' | 'rejected';
  reason?: string;
  changes: string[];
}

export interface StoreNoticeSink {
  audit(action: string, detail: Record<string, unknown>): Promise<void>;
  notice(
    personId: string,
    change: NoticeChange,
    firmIds: string[],
    toPerson: boolean,
    held: boolean,
    notifyPersonIds: string[],
    store: string,
  ): void;
  readonly db: Db;
  readonly now: Date;
  readonly opts: { holdHours: number };
}

interface FirmRow {
  id: string;
  name: string;
  active: boolean;
}

/** Active Owners (active person, active Owner membership) of the firm, whatever the firm's state. */
export async function storeOwners(db: Db, firmId: string): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `SELECT p.id FROM auth.membership m JOIN auth.person p ON p.id = m.person_id
      WHERE m.firm_id = $1 AND m.role = 'owner' AND m.status = 'active' AND p.status = 'active'
      ORDER BY p.id`,
    [firmId],
  );
  return r.rows.map((x) => x.id);
}

async function firmRow(db: Db, cardCode: string): Promise<FirmRow | undefined> {
  const r = await db.query<FirmRow>(
    'SELECT id, name, active FROM core.firm WHERE card_code = $1 FOR UPDATE',
    [cardCode],
  );
  return r.rows[0];
}

async function stateSeq(db: Db, cardCode: string): Promise<number> {
  const r = await db.query<{ seq: string; blocked: boolean }>(
    'SELECT seq, blocked FROM provisioning.firm_state WHERE card_code = $1 FOR UPDATE',
    [cardCode],
  );
  return Number(r.rows[0]?.seq ?? 0);
}

function noticeOwners(
  run: StoreNoticeSink,
  owners: string[],
  change: NoticeChange,
  held: boolean,
  name: string,
): void {
  const first = owners[0];
  if (first !== undefined) run.notice(first, change, [], false, held, owners, name);
}

export async function firmBlock(run: StoreNoticeSink, ev: FirmBlock): Promise<StoreResult> {
  const { db, now } = run;
  if (ev.seq <= (await stateSeq(db, ev.cardCode)))
    return { outcome: 'rejected', reason: 'stale', changes: [] };
  const firm = await firmRow(db, ev.cardCode);
  await db.query(
    `INSERT INTO provisioning.firm_state
       (card_code, seq, blocked, blocked_at, blocked_by, reason, unblock_apply_after, unblock_requested_by)
     VALUES ($1, $2, true, $3, $4, $5, NULL, NULL)
     ON CONFLICT (card_code) DO UPDATE
       SET seq = EXCLUDED.seq, blocked = true, blocked_at = EXCLUDED.blocked_at,
           blocked_by = EXCLUDED.blocked_by, reason = EXCLUDED.reason,
           unblock_apply_after = NULL, unblock_requested_by = NULL`,
    [ev.cardCode, ev.seq, now, ev.blockedBy, ev.reason],
  );
  if (firm === undefined) {
    // Not activated here yet: nothing to switch off. The state row stops a later first login from
    // activating it (see autoActivate).
    await run.audit('provisioning.firm_block', {
      cardCode: ev.cardCode,
      blockedBy: ev.blockedBy,
      reason: ev.reason,
      switchedOff: false,
    });
    return { outcome: 'applied', changes: ['firm_block:not_activated'] };
  }
  const owners = await storeOwners(db, firm.id);
  await db.query(firmLockSql, [firm.id]);
  await db.query('UPDATE core.firm SET active = false WHERE id = $1', [firm.id]);
  const rows = await purgeFirmData(db, firm.id);
  await run.audit('provisioning.firm_block', {
    cardCode: ev.cardCode,
    firmId: firm.id,
    blockedBy: ev.blockedBy,
    reason: ev.reason,
    switchedOff: firm.active,
    purged: true,
    rows,
  });
  if (firm.active) noticeOwners(run, owners, 'store_blocked', false, firm.name);
  return { outcome: 'applied', changes: [firm.active ? 'firm_block' : 'firm_block:already_off'] };
}

export async function firmUnblock(run: StoreNoticeSink, ev: FirmUnblock): Promise<StoreResult> {
  const { db, now } = run;
  const st = await db.query<{ seq: string; blocked: boolean }>(
    'SELECT seq, blocked FROM provisioning.firm_state WHERE card_code = $1 FOR UPDATE',
    [ev.cardCode],
  );
  const row = st.rows[0];
  if (row !== undefined && ev.seq <= Number(row.seq))
    return { outcome: 'rejected', reason: 'stale', changes: [] };
  // Only a store that provisioning itself switched off can be switched on by provisioning.
  if (row === undefined || !row.blocked)
    return { outcome: 'rejected', reason: 'not_blocked_here', changes: [] };
  const hours = run.opts.holdHours;
  const after = new Date(now.getTime() + hours * 3_600_000);
  await db.query(
    `UPDATE provisioning.firm_state
        SET seq = $2, unblock_apply_after = $3, unblock_requested_by = $4 WHERE card_code = $1`,
    [ev.cardCode, ev.seq, after, ev.unblockedBy],
  );
  const firm = await firmRow(db, ev.cardCode);
  await run.audit('provisioning.firm_unblock_requested', {
    cardCode: ev.cardCode,
    firmId: firm?.id ?? null,
    unblockedBy: ev.unblockedBy,
    reason: ev.reason,
    applyAfter: after.toISOString(),
  });
  if (firm !== undefined)
    noticeOwners(run, await storeOwners(db, firm.id), 'store_unblock_held', hours > 0, firm.name);
  return { outcome: hours > 0 ? 'held' : 'applied', changes: ['firm_unblock'] };
}

/**
 * The held_changes job: switches on every store whose provisioning unblock hold is over (a block
 * since then cleared the hold). Returns how many were switched on. The caller holds the
 * provisioning lock and a transaction.
 */
export async function applyDueFirmUnblocks(db: Db, now: Date): Promise<number> {
  const due = await db.query<{ card_code: string; unblock_requested_by: string | null }>(
    `SELECT card_code, unblock_requested_by FROM provisioning.firm_state
      WHERE blocked AND unblock_apply_after IS NOT NULL AND unblock_apply_after <= $1
      ORDER BY card_code FOR UPDATE`,
    [now],
  );
  let n = 0;
  for (const d of due.rows) {
    const firm = await firmRow(db, d.card_code);
    if (firm !== undefined)
      await db.query('UPDATE core.firm SET active = true WHERE id = $1', [firm.id]);
    await db.query(
      `UPDATE provisioning.firm_state SET blocked = false, unblock_apply_after = NULL WHERE card_code = $1`,
      [d.card_code],
    );
    await db.query('INSERT INTO audit.event (at, action, detail) VALUES ($1, $2, $3)', [
      now,
      'provisioning.firm_unblocked',
      { cardCode: d.card_code, firmId: firm?.id ?? null, unblockedBy: d.unblock_requested_by },
    ]);
    if (firm !== undefined) {
      const owners = await storeOwners(db, firm.id);
      const first = owners[0];
      if (first !== undefined)
        await db.query(
          `INSERT INTO auth.message_outbox (kind, person_id, params, created_at)
           VALUES ('provisioning_notice', $1, $2, $3)`,
          [
            first,
            {
              change: 'store_unblocked',
              firmIds: [],
              toPerson: false,
              effectiveAt: null,
              notifyPersonIds: owners,
              store: firm.name,
            },
            now,
          ],
        );
    }
    n++;
  }
  return n;
}
