import type pg from 'pg';
import type { NoticeChange, ProvisioningNoticeParams } from '../notify/message-dispatcher.js';
import type {
  BrandUpsert,
  Outcome,
  QuarantineReason,
  ProvisioningEvent,
  FirmBlock,
  FirmUnblock,
  StatusList,
  UserLogoutAll,
  UserUnlockLogin,
  UserUpsert,
} from './contract.js';
import { firmBlock, firmUnblock } from './firm-block.js';
import { INTERNAL_GROUPS, lookupSapFirm, type FirmSap } from '../firm/sap-firm.js';

/**
 * Applies one signed provisioning event from Xcelerate (Sales Connect) in one transaction,
 * and records it in provisioning.event. What a push can and cannot do is security design §7:
 * blocks apply at once; a new user is capped and announced to the firm Owners; contact
 * changes, unblocks and new Owners on a firm that already has users are held 24 h with
 * notice; anything outside the rules is quarantined with an alert. A quarantine never uses
 * up the person's seq, so Sales Connect's "Resend current state" (a new event) can apply
 * once the cause is fixed. There is no portal-side release of a quarantine.
 *
 * Ruling 49 (amended 09-12-2026): only a security-relevant change raises auth.person.version,
 * which ends every session of the person: a mobile number change, a block (person or store), a
 * removal from a store, or a role change. A name or e-mail change, a store added, an identical
 * resend or a held-only change keeps the sessions (the seq lives in provisioning.person_seq).
 */

export const HOLD_MS = 24 * 3_600_000;
const LOCK = 'mygronext.provisioning';
const MASS_BLOCKS_PER_HOUR = 10;

export interface ApplyOptions {
  keyId: string;
  dailyNewUsers?: number;
  dailyContactChanges?: number;
  /**
   * Hours a held change waits (PROVISIONING_HOLD_HOURS, default 24). 0 (owner 05-12-2026): the
   * change is due at once, the event answers `applied`, and the held_changes job (every minute)
   * writes it.
   */
  holdHours?: number;
  /**
   * Read-only SAP. With it, a store that has no core.firm row yet is activated automatically
   * (owner 04-12-2026); without it, such a store is quarantined `firm_not_activated`.
   */
  sap?: FirmSap;
}

export interface ApplyResult {
  outcome: Outcome;
  /** Only for `quarantined` and `rejected`. */
  reason?: string;
}

type Db = pg.PoolClient;

interface Result {
  outcome: Exclude<Outcome, 'duplicate'>;
  reason?: string;
  /** Change codes recorded in provisioning.event.reason for accepted events. */
  changes: string[];
  blocks: number;
  personRef: string | null;
}

interface PersonRow {
  id: string;
  mobile: string;
  email: string | null;
  status: 'active' | 'blocked';
  display_name: string;
  /** Ruling 504: the person was erased (a tombstone); no event can bring it back. */
  erased: boolean;
  /** The last applied seq (provisioning.person_seq), 0 if none. */
  seq: number;
  /** Migration 095: 'store' or 'brand'; never changes. */
  kind: 'store' | 'brand';
}

interface FirmRow {
  id: string;
  card_code: string;
  group_key: string;
  active: boolean;
}

export type HeldChange =
  | { kind: 'contact'; mobile: string; email: string | null }
  | { kind: 'unblock' }
  | { kind: 'membership'; firmId: string; cardCode: string; role: string; status: 'active' };

interface PendingHold {
  id: string;
  change: HeldChange;
}

class Run {
  readonly notices: { personId: string; params: ProvisioningNoticeParams }[] = [];

  constructor(
    readonly db: Db,
    readonly eventId: string,
    readonly now: Date,
    readonly opts: Required<Omit<ApplyOptions, 'sap'>> & { sap?: FirmSap },
  ) {}

  get effectiveAt(): string {
    return new Date(this.now.getTime() + this.opts.holdHours * 3_600_000).toISOString();
  }

  notice(
    personId: string,
    change: NoticeChange,
    firmIds: string[],
    toPerson: boolean,
    held: boolean,
    notifyPersonIds: string[] = [],
    store?: string,
  ) {
    this.notices.push({
      personId,
      params: {
        change,
        firmIds,
        toPerson,
        effectiveAt: held ? this.effectiveAt : null,
        ...(notifyPersonIds.length > 0 && { notifyPersonIds }),
        ...(store !== undefined && { store }),
      },
    });
  }

  async flushNotices(): Promise<void> {
    for (const n of this.notices)
      await this.db.query(
        `INSERT INTO auth.message_outbox (kind, person_id, params, created_at)
         VALUES ('provisioning_notice', $1, $2, $3)`,
        [n.personId, n.params, this.now],
      );
  }

  async audit(action: string, detail: Record<string, unknown>): Promise<void> {
    await this.db.query('INSERT INTO audit.event (at, action, detail) VALUES ($1, $2, $3)', [
      this.now,
      action,
      { eventId: this.eventId, ...detail },
    ]);
  }

  async alert(severity: 1 | 2, code: string, detail: Record<string, unknown>): Promise<void> {
    await this.db.query(
      'INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, $2, $3, $4)',
      [this.now, severity, code, detail],
    );
  }
}

const quarantine = (reason: QuarantineReason, personRef: string): Result => ({
  outcome: 'quarantined',
  reason,
  changes: [],
  blocks: 0,
  personRef,
});
const rejected = (reason: string, personRef: string | null): Result => ({
  outcome: 'rejected',
  reason,
  changes: [],
  blocks: 0,
  personRef,
});

export async function applyEvent(
  db: Db,
  eventId: string,
  ev: ProvisioningEvent,
  now: Date,
  opts: ApplyOptions,
): Promise<ApplyResult> {
  const run = new Run(db, eventId, now, {
    dailyNewUsers: 10,
    dailyContactChanges: 3,
    holdHours: HOLD_MS / 3_600_000,
    ...opts,
  });
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
    const seen = await db.query('SELECT 1 FROM provisioning.event WHERE event_id = $1', [eventId]);
    if ((seen.rowCount ?? 0) > 0) {
      await db.query('ROLLBACK');
      return { outcome: 'duplicate' };
    }
    const r =
      ev.type === 'user.upsert'
        ? await upsert(run, ev)
        : ev.type === 'brand.upsert'
          ? await brandUpsert(run, ev)
          : ev.type === 'user.logout_all'
            ? await logoutAll(run, ev)
            : ev.type === 'user.unlock_login'
              ? await unlockLogin(run, ev)
              : ev.type === 'firm.block' || ev.type === 'firm.unblock'
                ? await storeEvent(run, ev)
                : await statusList(run, ev);

    if (r.outcome === 'quarantined') {
      await db.query(
        'INSERT INTO provisioning.quarantine (event_id, reason, body, at) VALUES ($1, $2, $3, $4)',
        [eventId, r.reason, ev, now],
      );
      await run.alert(2, 'provisioning_quarantined', {
        eventId,
        personRef: r.personRef,
        reason: r.reason,
      });
    }
    const recorded =
      r.outcome === 'applied' || r.outcome === 'held'
        ? [...(r.blocks > 0 ? [`block:${r.blocks}`] : []), ...r.changes].join(',') || null
        : (r.reason ?? null);
    await db.query(
      `INSERT INTO provisioning.event (event_id, key_id, received_at, type, person_ref, outcome, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [eventId, run.opts.keyId, now, ev.type, r.personRef, r.outcome, recorded],
    );
    if (r.blocks > 0) await massBlockCheck(run);
    await run.flushNotices();
    await db.query('COMMIT');
    return r.outcome === 'quarantined' || r.outcome === 'rejected'
      ? { outcome: r.outcome, reason: r.reason ?? '' }
      : { outcome: r.outcome };
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

/** A signed event whose body breaks the contract: recorded as rejected. False if the id was seen. */
export async function recordInvalidEvent(
  db: pg.Pool | Db,
  eventId: string,
  keyId: string,
  now: Date,
): Promise<boolean> {
  const r = await db.query(
    `INSERT INTO provisioning.event (event_id, key_id, received_at, type, outcome, reason)
     VALUES ($1, $2, $3, 'invalid', 'rejected', 'invalid_event') ON CONFLICT (event_id) DO NOTHING`,
    [eventId, keyId, now],
  );
  return (r.rowCount ?? 0) > 0;
}

async function massBlockCheck(run: Run): Promise<void> {
  const r = await run.db.query<{ n: string }>(
    `SELECT coalesce(sum(substring(reason FROM 'block:(\\d+)')::int), 0) AS n
       FROM provisioning.event
      WHERE outcome IN ('applied', 'held') AND received_at > $1::timestamptz - interval '1 hour'
        AND received_at <= $1`,
    [run.now],
  );
  const n = Number(r.rows[0]?.n ?? 0);
  if (n <= MASS_BLOCKS_PER_HOUR) return;
  const recent = await run.db.query(
    `SELECT 1 FROM audit.alert WHERE code = 'provisioning_mass_block'
        AND at > $1::timestamptz - interval '1 hour' AND at <= $1`,
    [run.now],
  );
  if ((recent.rowCount ?? 0) === 0) await run.alert(1, 'provisioning_mass_block', { blocks1h: n });
}

async function lockPerson(db: Db, personRef: string): Promise<PersonRow | undefined> {
  const r = await db.query<Omit<PersonRow, 'seq'> & { seq: string }>(
    `SELECT p.id, p.mobile, p.email, p.status, p.display_name, p.erased_at IS NOT NULL AS erased,
            p.kind, coalesce(s.seq, 0) AS seq
       FROM auth.person p LEFT JOIN provisioning.person_seq s ON s.person_ref = p.ext_ref
      WHERE p.ext_ref = $1 FOR UPDATE OF p`,
    [personRef],
  );
  const row = r.rows[0];
  return row === undefined ? undefined : { ...row, seq: Number(row.seq) };
}

/** The person carries a portal-side block (admin CLI `person:block`, migration 010). */
export async function adminBlocked(db: Db, personId: string): Promise<boolean> {
  const r = await db.query('SELECT 1 FROM provisioning.admin_block WHERE person_id = $1', [
    personId,
  ]);
  return (r.rowCount ?? 0) > 0;
}

/** Ruling 49: the seq is kept apart from auth.person, so storing it never signs anyone out. */
async function setSeq(db: Db, personRef: string, seq: number): Promise<void> {
  await db.query(
    `INSERT INTO provisioning.person_seq (person_ref, seq) VALUES ($1, $2)
     ON CONFLICT (person_ref) DO UPDATE SET seq = EXCLUDED.seq`,
    [personRef, seq],
  );
}

/**
 * Ruling 43, narrowed by review Task 10 I2: a firm is new only if it has never had a membership,
 * in any status, and no Owner change for it is pending. A firm whose users were all blocked is
 * not new, so blocking the Owners first cannot turn an Owner replacement into an immediate one.
 */
async function firmIsNew(db: Db, firmId: string): Promise<boolean> {
  const r = await db.query(
    `SELECT 1 FROM auth.membership WHERE firm_id = $1
     UNION ALL
     SELECT 1 FROM provisioning.held_change
      WHERE change->>'kind' = 'membership' AND change->>'firmId' = $1::text
        AND applied_at IS NULL AND cancelled_at IS NULL
     LIMIT 1`,
    [firmId],
  );
  return (r.rowCount ?? 0) === 0;
}

const TELL_BLOCKED_OWNERS_DAYS = 30;

/**
 * Owners of the firm who lost the Owner role through provisioning (blocked or demoted) in the
 * last 30 days: they hear of an Owner change, so removing the real Owner first cannot hide it.
 */
async function recentlyBlockedOwners(run: Run, firmId: string): Promise<string[]> {
  const r = await run.db.query<{ person_id: string }>(
    `SELECT DISTINCT person_id FROM provisioning.membership_block
      WHERE firm_id = $1 AND role = 'owner' AND at > $2::timestamptz - make_interval(days => $3)
      ORDER BY person_id`,
    [firmId, run.now, TELL_BLOCKED_OWNERS_DAYS],
  );
  return r.rows.map((x) => x.person_id);
}

async function logBlock(
  run: Run,
  personId: string,
  firmId: string,
  role: string,
  reason: 'block' | 'demote' = 'block',
): Promise<void> {
  await run.db.query(
    `INSERT INTO provisioning.membership_block (person_id, firm_id, role, at, reason)
     VALUES ($1, $2, $3, $4, $5)`,
    [personId, firmId, role, run.now, reason],
  );
}

async function pendingHolds(db: Db, personRef: string): Promise<PendingHold[]> {
  const r = await db.query<PendingHold>(
    `SELECT id, change FROM provisioning.held_change
      WHERE person_ref = $1 AND applied_at IS NULL AND cancelled_at IS NULL ORDER BY id`,
    [personRef],
  );
  return r.rows;
}

/**
 * Owner 04-12-2026: a store activates itself on the first approved login (the Credit Head's
 * approval in Sales Connect is the per-store check). Only CardCodes with no core.firm row at
 * all: a row with active = false was switched off on purpose and is never reactivated here.
 * Group key: that of the person's other stores if one is already activated, else the lowest
 * CardCode among the person's stores. SAP must know the store and it must not be in an internal
 * group. A SAP failure throws: the event rolls back, the receiver answers 500 and Sales Connect
 * retries with the same event id (the same path as any database fault).
 * Returns a quarantine reason, or null when every missing store now has its row.
 */
async function autoActivate(
  run: Run,
  ev: UserUpsert,
  missing: string[],
  sap: FirmSap,
): Promise<QuarantineReason | null> {
  const { db } = run;
  const found = new Map<string, { name: string; sapGroup: number }>();
  for (const code of [...missing].sort()) {
    const bp = await lookupSapFirm(sap, code);
    if (!bp.found) return 'firm_unknown_in_sap';
    if (bp.internal) return 'firm_not_activated';
    // Block-gaps ruling: a store Sales Connect blocked before it was ever activated here stays off.
    const blockedHere = await db.query(
      'SELECT 1 FROM provisioning.firm_state WHERE card_code = $1 AND blocked',
      [code],
    );
    if ((blockedHere.rowCount ?? 0) > 0) return 'firm_not_activated';
    found.set(code, bp);
  }
  const all = ev.memberships.map((m) => m.cardCode);
  const existing = await db.query<{ group_key: string }>(
    'SELECT group_key FROM core.firm WHERE card_code = ANY($1) ORDER BY card_code LIMIT 1',
    [all],
  );
  const groupKey = existing.rows[0]?.group_key ?? [...all].sort()[0];
  if (groupKey === undefined || INTERNAL_GROUPS.has(groupKey)) return 'firm_not_activated';
  for (const [cardCode, bp] of found) {
    const r = await db.query<{ id: string }>(
      `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ($1, $2, $3, true)
       ON CONFLICT (card_code) DO NOTHING RETURNING id`,
      [cardCode, bp.name, groupKey],
    );
    const id = r.rows[0]?.id;
    // Lost a race to a concurrent event or the CLI: the row exists now, the rules check it.
    if (id === undefined) continue;
    await run.audit('provisioning.firm_auto_activate', {
      cardCode,
      firmId: id,
      groupKey,
      sapGroup: bp.sapGroup,
      personRef: ev.personRef,
    });
  }
  return null;
}

async function upsert(run: Run, ev: UserUpsert): Promise<Result> {
  const { db } = run;
  const p = await lockPerson(db, ev.personRef);
  // Ruling 504: an erased person never comes back; a new login needs a new Partner User.
  if (p?.erased === true) return rejected('erased', ev.personRef);
  // Owner 08-12-2026: a brand login never gets a store (and a store login never becomes one).
  if (p !== undefined && p.kind !== 'store') return rejected('kind_mismatch', ev.personRef);
  if (p !== undefined && ev.seq <= p.seq) return rejected('stale', ev.personRef);

  // Firm rules (security design §5, §7): activated on portal-core, one group, more than 3 needs a
  // second approval. Checked on the whole event before anything changes.
  const codes = ev.memberships.map((m) => m.cardCode);
  const fetchFirms = async (): Promise<Map<string, FirmRow>> => {
    const fr = await db.query<FirmRow>(
      'SELECT id, card_code, group_key, active FROM core.firm WHERE card_code = ANY($1)',
      [codes],
    );
    return new Map(fr.rows.map((f) => [f.card_code, f]));
  };
  let firms = await fetchFirms();
  const missing = codes.filter((c) => !firms.has(c));
  if (missing.length > 0 && run.opts.sap !== undefined) {
    const refused = await autoActivate(run, ev, missing, run.opts.sap);
    if (refused !== null) return quarantine(refused, ev.personRef);
    firms = await fetchFirms();
  }
  for (const code of codes) {
    const f = firms.get(code);
    if (f === undefined || !f.active || INTERNAL_GROUPS.has(f.group_key))
      return quarantine('firm_not_activated', ev.personRef);
  }
  if (new Set([...firms.values()].map((f) => f.group_key)).size > 1)
    return quarantine('firm_groups_differ', ev.personRef);
  if (
    ev.memberships.filter((m) => m.status === 'active').length > 3 &&
    !ev.secondApprovalForMoreThan3Firms
  )
    return quarantine('second_approval_required', ev.personRef);

  // A mobile belongs to one person, including one waiting in another person's held change.
  if (p === undefined || ev.mobile !== p.mobile) {
    const taken = await db.query(
      `SELECT 1 FROM auth.person WHERE mobile = $1 AND ($2::uuid IS NULL OR id <> $2)
       UNION ALL
       SELECT 1 FROM provisioning.held_change
        WHERE change->>'kind' = 'contact' AND change->>'mobile' = $1 AND person_ref <> $3
          AND applied_at IS NULL AND cancelled_at IS NULL`,
      [ev.mobile, p?.id ?? null, ev.personRef],
    );
    if ((taken.rowCount ?? 0) > 0) return quarantine('mobile_in_use', ev.personRef);
  }

  const firmOf = (code: string): FirmRow => firms.get(code) as FirmRow;
  return p === undefined ? createPerson(run, ev, firmOf) : updatePerson(run, ev, p, firmOf);
}

/** A mobile belongs to one person, including one waiting in another person's held change. */
async function mobileTaken(
  db: Db,
  mobile: string,
  personId: string | null,
  personRef: string,
): Promise<boolean> {
  const taken = await db.query(
    `SELECT 1 FROM auth.person WHERE mobile = $1 AND ($2::uuid IS NULL OR id <> $2)
     UNION ALL
     SELECT 1 FROM provisioning.held_change
      WHERE change->>'kind' = 'contact' AND change->>'mobile' = $1 AND person_ref <> $3
        AND applied_at IS NULL AND cancelled_at IS NULL`,
    [mobile, personId, personRef],
  );
  return (taken.rowCount ?? 0) > 0;
}

/** New users (store and brand logins together) accepted in the 24 h before `run.now`. */
async function newUsersToday(run: Run): Promise<number> {
  const n = await run.db.query<{ n: string }>(
    `SELECT count(*) AS n FROM provisioning.event
      WHERE outcome IN ('applied', 'held') AND reason ~ '(^|,)new_user(,|$)'
        AND received_at > $1::timestamptz - interval '24 hours' AND received_at <= $1`,
    [run.now],
  );
  return Number(n.rows[0]?.n ?? 0);
}

/** Contact changes whose hold ends within the next 24 h (the daily cap). */
async function contactChangesToday(run: Run): Promise<number> {
  const n = await run.db.query<{ n: string }>(
    `SELECT count(*) AS n FROM provisioning.held_change
      WHERE change->>'kind' = 'contact' AND apply_after > $1 AND apply_after <= $1::timestamptz + interval '24 hours'`,
    [run.now],
  );
  return Number(n.rows[0]?.n ?? 0);
}

async function createPerson(
  run: Run,
  ev: UserUpsert,
  firmOf: (c: string) => FirmRow,
): Promise<Result> {
  const { db } = run;
  const n = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM provisioning.event
      WHERE outcome IN ('applied', 'held') AND reason ~ '(^|,)new_user(,|$)'
        AND received_at > $1::timestamptz - interval '24 hours' AND received_at <= $1`,
    [run.now],
  );
  if (Number(n.rows[0]?.n ?? 0) >= run.opts.dailyNewUsers)
    return quarantine('new_user_cap', ev.personRef);

  const ins = await db.query<{ id: string }>(
    `INSERT INTO auth.person (ext_ref, mobile, display_name, status, email)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [ev.personRef, ev.mobile, ev.displayName, ev.status, ev.email],
  );
  const id = ins.rows[0]?.id as string;
  await setSeq(db, ev.personRef, ev.seq);
  const changes = ['new_user'];
  let held = 0;
  for (const m of ev.memberships) {
    const f = firmOf(m.cardCode);
    // Ruling 43: the first Owner of a firm that never had a user applies at once; any other waits.
    if (m.status === 'active' && m.role === 'owner' && !(await firmIsNew(db, f.id))) {
      const told = await recentlyBlockedOwners(run, f.id);
      await hold(run, ev.personRef, {
        kind: 'membership',
        firmId: f.id,
        cardCode: f.card_code,
        role: m.role,
        status: 'active',
      });
      run.notice(id, 'owner_change', [f.id], true, true, told);
      changes.push('owner_change');
      held++;
    } else {
      await db.query(
        'INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, $4)',
        [id, f.id, m.role, m.status],
      );
    }
  }
  const firmIds = ev.memberships.map((m) => firmOf(m.cardCode).id);
  if (firmIds.length > 0) run.notice(id, 'user_added', firmIds, false, false);
  await run.audit('provisioning.user_upsert', { personRef: ev.personRef, personId: id, changes });
  return {
    outcome: held > 0 && run.opts.holdHours > 0 ? 'held' : 'applied',
    changes,
    blocks: 0,
    personRef: ev.personRef,
  };
}

async function hold(run: Run, personRef: string, change: HeldChange): Promise<void> {
  await run.db.query(
    'INSERT INTO provisioning.held_change (person_ref, change, apply_after) VALUES ($1, $2, $3)',
    [personRef, change, run.effectiveAt],
  );
}

const sameHold = (a: HeldChange, b: HeldChange): boolean => JSON.stringify(a) === JSON.stringify(b);

async function updatePerson(
  run: Run,
  ev: UserUpsert,
  p: PersonRow,
  firmOf: (c: string) => FirmRow,
): Promise<Result> {
  const { db } = run;
  const pending = await pendingHolds(db, ev.personRef);
  const keep = new Set<string>();
  const newHolds: { change: HeldChange; notice: () => void }[] = [];
  const now: (() => Promise<void>)[] = [];
  const changes: string[] = [];
  /** Losses to record in provisioning.membership_block: [firmId, role, reason]. */
  const blockLog: [string, string, 'block' | 'demote'][] = [];
  let blocks = 0;
  /** A role changed on an active membership (signs the person out, Ruling 49). */
  let roleChange = false;

  /** Keeps an identical pending hold (its 24 h clock runs on), or plans a new one. */
  const want = (change: HeldChange, notice: () => void): boolean => {
    const same = pending.find((h) => sameHold(h.change, change));
    if (same) {
      keep.add(same.id);
      return false;
    }
    newHolds.push({ change, notice });
    return true;
  };

  // Contact: held 24 h with notice (security design flow F). A new mobile number ends devices and
  // sessions now; an e-mail change alone does not (Ruling 49 amended 09-12-2026: sign-in is by
  // the mobile number only).
  let contactChange = false;
  const mobileChange = ev.mobile !== p.mobile;
  if (mobileChange || ev.email !== p.email)
    contactChange = want({ kind: 'contact', mobile: ev.mobile, email: ev.email }, () =>
      run.notice(p.id, 'contact_change', [], true, true),
    );
  if (contactChange) {
    const n = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM provisioning.held_change
        WHERE change->>'kind' = 'contact' AND apply_after > $1 AND apply_after <= $1::timestamptz + interval '24 hours'`,
      [run.now],
    );
    if (Number(n.rows[0]?.n ?? 0) >= run.opts.dailyContactChanges)
      return quarantine('contact_change_cap', ev.personRef);
    changes.push('contact_change');
  }

  // Person status: a block applies now (and cancels a pending unblock); an unblock is held.
  let status = p.status;
  if (ev.status === 'blocked' && p.status === 'active') {
    status = 'blocked';
    blocks++;
  } else if (ev.status === 'active' && p.status === 'blocked' && (await adminBlocked(db, p.id))) {
    // Kill switch 4 (review Task 11 I1): a portal-side block outlives Sales Connect. The person
    // stays blocked (no unblock hold; a pending one is cancelled below), the rest applies.
    changes.push('admin_block_kept');
    await run.alert(2, 'provisioning_admin_block_kept', {
      eventId: run.eventId,
      personRef: ev.personRef,
      personId: p.id,
      reason: 'admin_block_kept',
    });
  } else if (ev.status === 'active' && p.status === 'blocked') {
    const activeFirms = ev.memberships
      .filter((m) => m.status === 'active')
      .map((m) => firmOf(m.cardCode).id);
    if (want({ kind: 'unblock' }, () => run.notice(p.id, 'unblock', activeFirms, true, true)))
      changes.push('unblock');
  }

  // Memberships (full state: a firm missing from the event is blocked).
  const cur = new Map(
    (
      await db.query<{ firm_id: string; role: string; status: string }>(
        'SELECT firm_id, role, status FROM auth.membership WHERE person_id = $1',
        [p.id],
      )
    ).rows.map((m) => [m.firm_id, m]),
  );
  const setMembership = (firmId: string, role: string, st: string) =>
    now.push(async () => {
      await db.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, $4)
         ON CONFLICT (person_id, firm_id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status`,
        [p.id, firmId, role, st],
      );
    });
  const seen = new Set<string>();
  for (const m of ev.memberships) {
    const f = firmOf(m.cardCode);
    seen.add(f.id);
    const c = cur.get(f.id);
    if (m.status === 'blocked') {
      if (c === undefined || c.status !== 'blocked' || c.role !== m.role)
        setMembership(f.id, m.role, 'blocked');
      if (c?.status === 'active') {
        blocks++;
        blockLog.push([f.id, c.role, 'block']);
      }
      continue;
    }
    const unblocking = c?.status === 'blocked';
    const becomingOwner = m.role === 'owner' && !(c?.role === 'owner' && c.status === 'active');
    if (unblocking || (becomingOwner && !(await firmIsNew(db, f.id)))) {
      const kind: NoticeChange = unblocking ? 'unblock' : 'owner_change';
      const told = kind === 'owner_change' ? await recentlyBlockedOwners(run, f.id) : [];
      const change: HeldChange = {
        kind: 'membership',
        firmId: f.id,
        cardCode: f.card_code,
        role: m.role,
        status: 'active',
      };
      if (want(change, () => run.notice(p.id, kind, [f.id], true, true, told))) changes.push(kind);
    } else if (c === undefined) {
      setMembership(f.id, m.role, 'active');
      run.notice(p.id, 'firm_added', [f.id], false, false);
      changes.push('firm_added');
    } else if (c.role !== m.role) {
      setMembership(f.id, m.role, 'active');
      changes.push('role_change');
      if (c.status === 'active') roleChange = true;
      // Losing the Owner role is logged like a block and told to the person and the firm Owners.
      if (c.role === 'owner' && c.status === 'active') {
        blockLog.push([f.id, 'owner', 'demote']);
        run.notice(p.id, 'owner_removed', [f.id], true, false);
        changes.push('owner_removed');
      }
    }
  }
  for (const [firmId, c] of cur)
    if (!seen.has(firmId) && c.status === 'active') {
      setMembership(firmId, c.role, 'blocked');
      blocks++;
      blockLog.push([firmId, c.role, 'block']);
    }
  // A person block cuts every firm the person is active on.
  if (status === 'blocked' && p.status === 'active')
    for (const [firmId, c] of cur)
      if (c.status === 'active') blockLog.push([firmId, c.role, 'block']);
  if (ev.displayName !== p.display_name) changes.push('name');

  // Nothing above has written yet: now apply.
  const cancel = pending.filter((h) => !keep.has(h.id)).map((h) => h.id);
  if (cancel.length > 0)
    await db.query('UPDATE provisioning.held_change SET cancelled_at = $2 WHERE id = ANY($1)', [
      cancel,
      run.now,
    ]);
  const newMobile = contactChange && mobileChange;
  if (newMobile) await db.query('DELETE FROM auth.trusted_device WHERE person_id = $1', [p.id]);
  for (const step of now) await step();
  for (const h of newHolds) {
    await hold(run, ev.personRef, h.change);
    h.notice();
  }
  for (const [firmId, role, reason] of blockLog) await logBlock(run, p.id, firmId, role, reason);
  // Ruling 49 (amended 09-12-2026): only a security-relevant change signs the person out: the
  // person's status, a block or removal from a store (counted in `blocks`), a role change, or the
  // start of a mobile-number hold. A name or e-mail change, a store added, an identical resend or
  // a held-only change keeps the sessions (push review 09-12: a routine Sales Connect update must
  // not look like a random log-out).
  const accessChanged = status !== p.status || blocks > 0 || roleChange || newMobile;
  await db.query(
    'UPDATE auth.person SET display_name = $2, status = $3, version = version + $4 WHERE id = $1',
    [p.id, ev.displayName, status, accessChanged ? 1 : 0],
  );
  await setSeq(db, ev.personRef, ev.seq);
  await run.audit('provisioning.user_upsert', {
    personRef: ev.personRef,
    personId: p.id,
    changes: [...(blocks > 0 ? ['block'] : []), ...changes],
    heldChanges: newHolds.length + keep.size,
  });
  return {
    outcome: newHolds.length + keep.size > 0 && run.opts.holdHours > 0 ? 'held' : 'applied',
    changes,
    blocks,
    personRef: ev.personRef,
  };
}

/**
 * Owner 08-12-2026: a brand login (brand.upsert). The same safety rules as a store login where
 * they apply: the daily new-user cap (store and brand logins count together), one mobile per
 * person, a contact change held 24 h with notice and capped per day (devices and sessions end
 * now), a block at once, an unblock held 24 h, a portal-side block kept. A brand login has no
 * store, so there are no Owners to tell and no store rules. The allowed brands and the last day
 * (validUntil) apply at once and end the person's sessions when they change (Ruling 49: an
 * access change signs out); a name change does not.
 */
async function brandUpsert(run: Run, ev: BrandUpsert): Promise<Result> {
  const { db } = run;
  const p = await lockPerson(db, ev.personRef);
  if (p?.erased === true) return rejected('erased', ev.personRef);
  if (p !== undefined && p.kind !== 'brand') return rejected('kind_mismatch', ev.personRef);
  if (p !== undefined && ev.seq <= p.seq) return rejected('stale', ev.personRef);
  if (
    (p === undefined || ev.mobile !== p.mobile) &&
    (await mobileTaken(db, ev.mobile, p?.id ?? null, ev.personRef))
  )
    return quarantine('mobile_in_use', ev.personRef);
  const brands = [...ev.brands].sort();

  if (p === undefined) {
    if ((await newUsersToday(run)) >= run.opts.dailyNewUsers)
      return quarantine('new_user_cap', ev.personRef);
    const ins = await db.query<{ id: string }>(
      `INSERT INTO auth.person (ext_ref, mobile, display_name, status, email, kind, valid_until)
       VALUES ($1, $2, $3, $4, $5, 'brand', $6) RETURNING id`,
      [ev.personRef, ev.mobile, ev.displayName, ev.status, ev.email, ev.validUntil],
    );
    const id = ins.rows[0]?.id as string;
    await db.query(
      'INSERT INTO auth.brand_scope (person_id, brand_code) SELECT $1, unnest($2::text[])',
      [id, brands],
    );
    await setSeq(db, ev.personRef, ev.seq);
    const changes = ['new_user', 'brand_login'];
    await run.audit('provisioning.brand_upsert', {
      personRef: ev.personRef,
      personId: id,
      changes,
      brands,
    });
    return { outcome: 'applied', changes, blocks: 0, personRef: ev.personRef };
  }

  const pending = await pendingHolds(db, ev.personRef);
  const keep = new Set<string>();
  const newHolds: { change: HeldChange; notice: () => void }[] = [];
  const want = (change: HeldChange, notice: () => void): boolean => {
    const same = pending.find((h) => sameHold(h.change, change));
    if (same) {
      keep.add(same.id);
      return false;
    }
    newHolds.push({ change, notice });
    return true;
  };
  const changes: string[] = [];

  let contactChange = false;
  const mobileChange = ev.mobile !== p.mobile;
  if (mobileChange || ev.email !== p.email)
    contactChange = want({ kind: 'contact', mobile: ev.mobile, email: ev.email }, () =>
      run.notice(p.id, 'contact_change', [], true, true),
    );
  if (contactChange) {
    if ((await contactChangesToday(run)) >= run.opts.dailyContactChanges)
      return quarantine('contact_change_cap', ev.personRef);
    changes.push('contact_change');
  }

  let status = p.status;
  let blocks = 0;
  if (ev.status === 'blocked' && p.status === 'active') {
    status = 'blocked';
    blocks++;
  } else if (ev.status === 'active' && p.status === 'blocked' && (await adminBlocked(db, p.id))) {
    changes.push('admin_block_kept');
    await run.alert(2, 'provisioning_admin_block_kept', {
      eventId: run.eventId,
      personRef: ev.personRef,
      personId: p.id,
      reason: 'admin_block_kept',
    });
  } else if (ev.status === 'active' && p.status === 'blocked') {
    if (want({ kind: 'unblock' }, () => run.notice(p.id, 'unblock', [], true, true)))
      changes.push('unblock');
  }

  const cur = await db.query<{ brand_code: string }>(
    'SELECT brand_code FROM auth.brand_scope WHERE person_id = $1 ORDER BY brand_code',
    [p.id],
  );
  const before = cur.rows.map((r) => r.brand_code).sort();
  const scopeChanged = before.join('\n') !== brands.join('\n');
  if (scopeChanged) changes.push('brands');
  const until = await db.query<{ v: string | null }>(
    `SELECT to_char(valid_until, 'YYYY-MM-DD') AS v FROM auth.person WHERE id = $1`,
    [p.id],
  );
  const untilChanged = (until.rows[0]?.v ?? null) !== ev.validUntil;
  if (untilChanged) changes.push('valid_until');
  if (ev.displayName !== p.display_name) changes.push('name');

  const cancel = pending.filter((h) => !keep.has(h.id)).map((h) => h.id);
  if (cancel.length > 0)
    await db.query('UPDATE provisioning.held_change SET cancelled_at = $2 WHERE id = ANY($1)', [
      cancel,
      run.now,
    ]);
  // As for a store login: only a new mobile number ends devices and sessions (Ruling 49 amended).
  const newMobile = contactChange && mobileChange;
  if (newMobile) await db.query('DELETE FROM auth.trusted_device WHERE person_id = $1', [p.id]);
  if (scopeChanged) {
    await db.query('DELETE FROM auth.brand_scope WHERE person_id = $1', [p.id]);
    await db.query(
      'INSERT INTO auth.brand_scope (person_id, brand_code) SELECT $1, unnest($2::text[])',
      [p.id, brands],
    );
  }
  for (const h of newHolds) {
    await hold(run, ev.personRef, h.change);
    h.notice();
  }
  const accessChanged = status !== p.status || scopeChanged || untilChanged || newMobile;
  await db.query(
    `UPDATE auth.person SET display_name = $2, status = $3, valid_until = $4,
            version = version + $5 WHERE id = $1`,
    [p.id, ev.displayName, status, ev.validUntil, accessChanged ? 1 : 0],
  );
  await setSeq(db, ev.personRef, ev.seq);
  await run.audit('provisioning.brand_upsert', {
    personRef: ev.personRef,
    personId: p.id,
    changes: [...(blocks > 0 ? ['block'] : []), ...changes],
    brands,
    heldChanges: newHolds.length + keep.size,
  });
  return {
    outcome: newHolds.length + keep.size > 0 && run.opts.holdHours > 0 ? 'held' : 'applied',
    changes,
    blocks,
    personRef: ev.personRef,
  };
}

/** Block-gaps ruling: a store-level event (firm.block / firm.unblock). */
async function storeEvent(run: Run, ev: FirmBlock | FirmUnblock): Promise<Result> {
  const r = ev.type === 'firm.block' ? await firmBlock(run, ev) : await firmUnblock(run, ev);
  return {
    outcome: r.outcome,
    ...(r.reason !== undefined && { reason: r.reason }),
    changes: r.changes.map((c) => `${c}:${ev.cardCode}`),
    blocks: 0,
    personRef: null,
  };
}

async function logoutAll(run: Run, ev: UserLogoutAll): Promise<Result> {
  const p = await lockPerson(run.db, ev.personRef);
  if (p === undefined) return rejected('unknown_person', ev.personRef);
  if (p.erased) return rejected('erased', ev.personRef);
  if (ev.seq <= p.seq) return rejected('stale', ev.personRef);
  await run.db.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [p.id]);
  await setSeq(run.db, ev.personRef, ev.seq);
  await run.audit('provisioning.logout_all', { personRef: ev.personRef, personId: p.id });
  return { outcome: 'applied', changes: ['logout_all'], blocks: 0, personRef: ev.personRef };
}

/**
 * Ruling 391: Sales Connect's "Unlock myGroNext login". Lifts the sign-in lock of the person's
 * current number through auth.unlock_number (both lanes; the burnt codes, new-device wrong
 * guesses and lock history go with it), as the admin CLI does. Audited with who pressed it, when
 * and the number's last 4 digits (never the whole number). Sessions and trusted devices are
 * left alone (no version bump); the daily request limits still apply (code M5).
 */
async function unlockLogin(run: Run, ev: UserUnlockLogin): Promise<Result> {
  const p = await lockPerson(run.db, ev.personRef);
  if (p === undefined) return rejected('unknown_person', ev.personRef);
  if (p.erased) return rejected('erased', ev.personRef);
  if (ev.seq <= p.seq) return rejected('stale', ev.personRef);
  const u = await run.db.query<{ was_locked: boolean; burnt: number }>(
    'SELECT was_locked, burnt FROM auth.unlock_number($1)',
    [p.mobile],
  );
  const row = u.rows[0] ?? { was_locked: false, burnt: 0 };
  await setSeq(run.db, ev.personRef, ev.seq);
  await run.audit('provisioning.unlock_login', {
    personRef: ev.personRef,
    personId: p.id,
    mobileLast4: p.mobile.slice(-4),
    unlockedBy: ev.unlockedBy,
    wasLocked: row.was_locked,
    burnt: row.burnt,
  });
  return {
    outcome: 'applied',
    changes: [row.was_locked ? 'unlock_login' : 'unlock_login:not_locked'],
    blocks: 0,
    personRef: ev.personRef,
  };
}

/**
 * The 15-minute list of every provisioned user. Only `blocked` entries act (a block lost in
 * transit still lands); it never unblocks or creates. An entry older than what the portal
 * last applied (lower seq) is ignored. Receipt feeds the 2-hour watchdog.
 */
async function statusList(run: Run, ev: StatusList): Promise<Result> {
  const blocked: string[] = [];
  for (const u of ev.users) {
    if (u.status !== 'blocked') continue;
    const p = await lockPerson(run.db, u.personRef);
    if (p === undefined || p.status !== 'active' || u.seq < p.seq) continue;
    await run.db.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [p.id],
    );
    await run.db.query(
      `UPDATE provisioning.held_change SET cancelled_at = $2
        WHERE person_ref = $1 AND change->>'kind' = 'unblock' AND applied_at IS NULL AND cancelled_at IS NULL`,
      [u.personRef, run.now],
    );
    const active = await run.db.query<{ firm_id: string; role: string }>(
      `SELECT firm_id, role FROM auth.membership WHERE person_id = $1 AND status = 'active'`,
      [p.id],
    );
    for (const m of active.rows) await logBlock(run, p.id, m.firm_id, m.role);
    blocked.push(p.id);
  }
  await run.audit('provisioning.status_list', {
    users: ev.users.length,
    blockedPersonIds: blocked,
  });
  return { outcome: 'applied', changes: [], blocks: blocked.length, personRef: null };
}
