import { pathToFileURL } from 'node:url';
import pg from 'pg';
import type { Logger } from 'pino';
import type { SapParam } from '../sap/sap-reader.js';

/**
 * Admin CLI on the core VM (security design: activated firms and the login kill switches 1, 2
 * and 4). Runs as portal_sync inside the sync-worker container:
 *
 *   pnpm admin firm:activate <CardCode> --group <key>
 *   pnpm admin firm:deactivate <CardCode>
 *   pnpm admin person:block <personRef>              kill switch 4
 *   pnpm admin otp:pause [--minutes N]               kill switch 1
 *   pnpm admin otp:resume
 *   pnpm admin sessions:logout-everyone              kill switch 2
 *
 * Every command writes an `admin.*` audit event (ids and codes only). Exit codes: 0 done,
 * 1 refused (unknown firm or person, internal group), 2 usage.
 */

/** The SAP read for firm:activate (SELECT only; the SapReader guard checks it again). */
export const FIRM_SQL = `SELECT T0."CardCode", T0."CardName", T0."GroupCode" FROM OCRD T0 WHERE T0."CardCode" = @c AND T0."CardType" = 'C'`;

/** SAP business-partner groups for GroNext's own accounts; never a partner firm. */
const INTERNAL_GROUPS = new Set(['109', '110']);

/** "Far future" for otp:pause without --minutes. 10 years keeps request_otp's retry_after_s
 * (an int of seconds) in range. */
const FAR_FUTURE_MS = 10 * 365 * 86_400_000;

/** The part of SapReader the CLI uses (a fake in tests). */
export interface AdminSap {
  query<T>(text: string, params?: Record<string, SapParam>): Promise<T[]>;
}

export interface AdminDeps {
  /** portal_sync */
  db: pg.Pool;
  sap: AdminSap;
  log: Logger;
  now: () => Date;
}

const USAGE = `usage:
  admin firm:activate <CardCode> --group <key>
  admin firm:deactivate <CardCode>
  admin person:block <personRef>
  admin otp:pause [--minutes N]
  admin otp:resume
  admin sessions:logout-everyone`;

class UsageError extends Error {}

/** `[positional args, --flags]`; a flag always takes the next argument as its value. */
function parse(args: string[]): { pos: string[]; flags: Map<string, string> } {
  const pos: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a.startsWith('--')) {
      const v = args[i + 1];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      flags.set(a.slice(2), v);
      i++;
    } else pos.push(a);
  }
  return { pos, flags };
}

function only(
  p: { pos: string[]; flags: Map<string, string> },
  nPos: number,
  allowed: string[] = [],
): void {
  if (p.pos.length !== nPos) throw new UsageError('wrong number of arguments');
  for (const k of p.flags.keys()) if (!allowed.includes(k)) throw new UsageError(`--${k}?`);
}

type Tx = pg.PoolClient;

async function audit(tx: Tx, now: Date, action: string, detail: Record<string, unknown>) {
  await tx.query('INSERT INTO audit.event (at, action, detail) VALUES ($1, $2, $3)', [
    now,
    action,
    detail,
  ]);
}

export async function runAdmin(argv: string[], deps: AdminDeps): Promise<number> {
  const [cmd, ...rest] = argv;
  const { log } = deps;
  try {
    const p = parse(rest);
    switch (cmd) {
      case 'firm:activate':
        only(p, 1, ['group']);
        if (!p.flags.get('group')) throw new UsageError('--group is required');
        return await firmActivate(deps, p.pos[0] as string, p.flags.get('group') as string);
      case 'firm:deactivate':
        only(p, 1);
        return await firmDeactivate(deps, p.pos[0] as string);
      case 'person:block':
        only(p, 1);
        return await personBlock(deps, p.pos[0] as string);
      case 'otp:pause': {
        only(p, 0, ['minutes']);
        const m = p.flags.get('minutes');
        if (m !== undefined && !/^[1-9]\d{0,6}$/.test(m))
          throw new UsageError('--minutes must be a whole number above 0');
        return await otpPause(deps, m === undefined ? null : Number(m));
      }
      case 'otp:resume':
        only(p, 0);
        return await otpResume(deps);
      case 'sessions:logout-everyone':
        only(p, 0);
        return await logoutEveryone(deps);
      default:
        throw new UsageError(cmd === undefined ? 'no command' : `unknown command ${cmd}`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      log.error({ command: cmd, problem: err.message }, USAGE);
      return 2;
    }
    throw err;
  }
}

/** Runs `fn` in one transaction (the audit row commits with the change, or neither does). */
async function inTx<T>(db: pg.Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    const out = await fn(tx);
    await tx.query('COMMIT');
    return out;
  } catch (err) {
    await tx.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    tx.release();
  }
}

async function firmActivate(deps: AdminDeps, cardCode: string, groupKey: string): Promise<number> {
  const now = deps.now();
  const refuse = async (reason: string, extra: Record<string, unknown> = {}) => {
    await inTx(deps.db, (tx) =>
      audit(tx, now, 'admin.firm_activate_refused', { cardCode, groupKey, reason, ...extra }),
    );
    deps.log.error({ firm: cardCode, reason }, 'firm:activate refused');
    return 1;
  };
  if (INTERNAL_GROUPS.has(groupKey)) return refuse('internal_group');
  const rows = await deps.sap.query<{ CardCode: string; CardName: string; GroupCode: number }>(
    FIRM_SQL,
    { c: cardCode },
  );
  const bp = rows[0];
  if (bp === undefined) return refuse('unknown_card_code');
  if (INTERNAL_GROUPS.has(String(bp.GroupCode)))
    return refuse('internal_group', { sapGroup: bp.GroupCode });
  const firmId = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ id: string }>(
      `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ($1, $2, $3, true)
       ON CONFLICT (card_code) DO UPDATE
         SET name = EXCLUDED.name, group_key = EXCLUDED.group_key, active = true
       RETURNING id`,
      [cardCode, bp.CardName, groupKey],
    );
    const id = r.rows[0]?.id as string;
    await audit(tx, now, 'admin.firm_activate', {
      cardCode,
      firmId: id,
      groupKey,
      sapGroup: bp.GroupCode,
    });
    return id;
  });
  deps.log.info({ firm: cardCode, firmId }, 'firm activated');
  return 0;
}

/**
 * Partners of the firm lose it within the API's 15-second access cache (Ruling 15): the cache
 * reads `core.firm.active` with each membership. No version bump: their other firms stay.
 */
async function firmDeactivate(deps: AdminDeps, cardCode: string): Promise<number> {
  const now = deps.now();
  const firmId = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ id: string }>(
      'UPDATE core.firm SET active = false WHERE card_code = $1 RETURNING id',
      [cardCode],
    );
    const id = r.rows[0]?.id;
    if (id !== undefined) await audit(tx, now, 'admin.firm_deactivate', { cardCode, firmId: id });
    return id;
  });
  if (firmId === undefined) {
    deps.log.error({ firm: cardCode }, 'firm:deactivate: no such firm');
    return 1;
  }
  deps.log.info({ firm: cardCode, firmId }, 'firm deactivated');
  return 0;
}

/**
 * Kill switch 4. An access change (Ruling 49): status blocked and a version bump, so every
 * session ends. Each active membership is logged in provisioning.membership_block (reason
 * block), so a later Owner change for those firms is told to a blocked Owner; a pending
 * unblock is cancelled, as a provisioning block does.
 */
async function personBlock(deps: AdminDeps, personRef: string): Promise<number> {
  const now = deps.now();
  const result = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ id: string; status: string }>(
      'SELECT id, status FROM auth.person WHERE ext_ref = $1 FOR UPDATE',
      [personRef],
    );
    const p = r.rows[0];
    if (p === undefined) return undefined;
    const changed = p.status !== 'blocked';
    if (changed) {
      await tx.query(
        `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
        [p.id],
      );
      await tx.query(
        `INSERT INTO provisioning.membership_block (person_id, firm_id, role, at, reason)
         SELECT person_id, firm_id, role, $2, 'block' FROM auth.membership
          WHERE person_id = $1 AND status = 'active'`,
        [p.id, now],
      );
      await tx.query(
        `UPDATE provisioning.held_change SET cancelled_at = $2
          WHERE person_ref = $1 AND change->>'kind' = 'unblock'
            AND applied_at IS NULL AND cancelled_at IS NULL`,
        [personRef, now],
      );
    }
    await audit(tx, now, 'admin.person_block', { personRef, personId: p.id, changed });
    return { id: p.id, changed };
  });
  if (result === undefined) {
    deps.log.error({ personRef }, 'person:block: no such person');
    return 1;
  }
  deps.log.info({ personRef, personId: result.id, changed: result.changed }, 'person blocked');
  return 0;
}

/** Kill switch 1: new devices get `paused` from request_otp; trusted devices still sign in. */
async function otpPause(deps: AdminDeps, minutes: number | null): Promise<number> {
  const now = deps.now();
  const until = new Date(now.getTime() + (minutes === null ? FAR_FUTURE_MS : minutes * 60_000));
  await inTx(deps.db, async (tx) => {
    await tx.query(
      `UPDATE auth.login_control SET otp_paused_until = $1, pause_reason = 'admin' WHERE id = 1`,
      [until],
    );
    await audit(tx, now, 'admin.otp_pause', { minutes, until: until.toISOString() });
  });
  deps.log.warn({ until: until.toISOString() }, 'OTP sends paused');
  return 0;
}

/** Also clears a spray-breaker pause: resuming is the admin's call. */
async function otpResume(deps: AdminDeps): Promise<number> {
  const now = deps.now();
  await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ until: Date | null; reason: string | null }>(
      `SELECT otp_paused_until AS until, pause_reason AS reason FROM auth.login_control
        WHERE id = 1 FOR UPDATE`,
    );
    await tx.query(
      'UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL WHERE id = 1',
    );
    await audit(tx, now, 'admin.otp_resume', {
      wasPausedUntil: r.rows[0]?.until?.toISOString() ?? null,
      wasReason: r.rows[0]?.reason ?? null,
    });
  });
  deps.log.warn('OTP sends resumed');
  return 0;
}

/** Kill switch 2: every person's version rises, so every session everywhere ends. */
async function logoutEveryone(deps: AdminDeps): Promise<number> {
  const now = deps.now();
  const n = await inTx(deps.db, async (tx) => {
    const r = await tx.query('UPDATE auth.person SET version = version + 1');
    await audit(tx, now, 'admin.logout_everyone', { persons: r.rowCount ?? 0 });
    return r.rowCount ?? 0;
  });
  deps.log.warn({ persons: n }, 'every session ended');
  return 0;
}

/* c8 ignore start: the process entry, exercised by hand (runbook in infra/README.md). */
async function main(): Promise<void> {
  const { loadConfig } = await import('../config.js');
  const { createLogger } = await import('../logger.js');
  const { SapReader } = await import('../sap/sap-reader.js');
  const config = loadConfig();
  const log = createLogger(undefined, config.logLevel);
  const db = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
  // Lazy: connects to SAP only if the command reads it (firm:activate).
  const sap = SapReader.fromConfig(config.sap, log);
  try {
    process.exitCode = await runAdmin(process.argv.slice(2), {
      db,
      sap,
      log,
      now: () => new Date(),
    });
  } catch (err) {
    log.error({ err }, 'admin command failed');
    process.exitCode = 1;
  } finally {
    await sap.close();
    await db.end();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  void main();
/* c8 ignore stop */
