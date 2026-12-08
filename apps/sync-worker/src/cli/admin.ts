import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import {
  DEVICE_PUSH_STATES,
  DEVICE_PUSH_STATE_TEXT,
  devicePushState,
  type DevicePushPermission,
  type BannerRow,
  IndianMobile,
  MAX_HOME_BANNERS,
  MAX_LOGIN_SLIDES,
  bannerProblem,
  brandArtProblem,
  type BrandArtRow,
  normaliseMobile,
  slideProblem,
  type SlideRules,
  toE164,
} from '@mygronext/shared';
import type { Logger } from 'pino';
import { firmLockSql, purgeFirmData } from '../account/sync.js';
import { exportUsageCsv } from '../usage/usage.js';
import { buildPushSenders } from '../notify/push-wiring.js';
import type { SapParam } from '../sap/sap-reader.js';
import { FIRM_SQL, INTERNAL_GROUPS, lookupSapFirm } from '../firm/sap-firm.js';
import type { PushSender, PushTarget } from '../notify/push-sender.js';

/**
 * Admin CLI on the core VM (security design: activated firms and the login kill switches 1, 2
 * and 4). Runs as portal_sync inside the sync-worker container:
 *
 *   pnpm admin firm:activate <CardCode> --group <key> [--force]
 *   pnpm admin firm:deactivate <CardCode>
 *   pnpm admin person:block <personRef>              kill switch 4
 *   pnpm admin person:unblock <personRef>            lifts the kill-switch-4 block only
 *   pnpm admin number:unlock <mobile>                lifts the number lock (Rulings 57, 391)
 *   pnpm admin slides:list                           login slides, and why any would be left out
 *   pnpm admin slides:set <order> <image_url> <alt>  sets login slide 1-5 (Task 12c)
 *   pnpm admin slides:disable <order>                hides a login slide (the row stays)
 *   pnpm admin banners:list                          Home banners, and why any would be left out
 *   pnpm admin banners:set <slot> --headline <text> (--photo <item code> | --image <url>)
 *         --target <target> [--sub <text>] [--audience all|IT|CE|SDA] [--from YYYY-MM-DD]
 *         [--to YYYY-MM-DD]                          sets Home banner 1-8 (Ruling 419); target:
 *         offer:<id> | offers[:<brand>] | brand:<slug> | category:IT|CE|SDA |
 *         product:<item code> | bundles | new
 *   pnpm admin banners:disable <slot>                hides a Home banner (the row stays)
 *   pnpm admin brand-art:list                        brand logo and slide overrides (Ruling 423)
 *   pnpm admin brand-art:set <kit> [--logo <url>] [--slides <file.json>]
 *                                                    a brand's logo and/or up to 5 store slides
 *                                                    ([{ "image", "headline", "group" }]), in
 *                                                    place of the bundled art
 *   pnpm admin brand-art:clear <kit>                 back to the bundled art (the row stays)
 *   pnpm admin whatsapp-alerts:stop <mobile>         switches message alerts off for one WhatsApp
 *   pnpm admin whatsapp-alerts:start <mobile>        number, or on again (Ruling 531: no webhook;
 *                                                    the person asks by an issue)
 *   pnpm admin push:test <mobile> [--title <t>] [--body <b>]
 *                                                    sends one test push to every device of the
 *                                                    person with this phone number (server side;
 *                                                    needs a push sender on: NOTIFY_PUSH / WEB_PUSH)
 *   pnpm admin devices:report [--days N] [--summary]
 *                                                    the app phones of active people used in the
 *                                                    last N days (default 30): store, person, app
 *                                                    version and build, OTA update, push state; then
 *                                                    counts by app version and by push state
 *                                                    (push reach; read only; --summary: counts only)
 *   pnpm admin otp:pause [--minutes N]               kill switch 1
 *   pnpm admin otp:resume
 *   pnpm admin sessions:logout-everyone              kill switch 2
 *   pnpm admin usage:export --days N --out <file>    usage events of the last N days as CSV
 *                                                    (Ruling 398; the file is mode 600)
 *
 * Every command writes an `admin.*` audit event (ids and codes only). Exit codes: 0 done,
 * 1 refused (unknown firm or person, internal group, changed group key), 2 usage.
 */

export { FIRM_SQL };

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
  /** Usage text goes here as plain text (default: process.stderr). */
  stderr?: (text: string) => void;
  /** slides:list output (default: process.stdout). */
  stdout?: (text: string) => void;
  /** Login slide rules (config SLIDES_CDN_ORIGIN, PILOT_READ_ONLY); none: no picture allowed. */
  slides?: SlideRules;
  /** push:test: the push senders that are on (none: the command says push is off). */
  push?: { app?: PushSender; web?: PushSender };
}

/** The provisioning receiver's advisory lock: a CLI block never interleaves with an event. */
const PROVISIONING_LOCK = 'mygronext.provisioning';

const USAGE = `usage:
  admin firm:activate <CardCode> --group <key> [--force]
  admin firm:deactivate <CardCode>
  admin person:block <personRef>
  admin person:unblock <personRef>
  admin number:unlock <mobile>
  admin slides:list
  admin slides:set <order> <image_url> <alt>
  admin slides:disable <order>
  admin banners:list
  admin banners:set <slot> --headline <text> (--photo <item code> | --image <url>) --target <target>
        [--sub <text>] [--audience all|IT|CE|SDA] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  admin banners:disable <slot>
  admin brand-art:list
  admin brand-art:set <kit> [--logo <url>] [--slides <file.json>]
  admin brand-art:clear <kit>
  admin whatsapp-alerts:stop <mobile>
  admin whatsapp-alerts:start <mobile>
  admin push:test <mobile> [--title <t>] [--body <b>]
  admin devices:report [--days N] [--summary]
  admin otp:pause [--minutes N]
  admin otp:resume
  admin sessions:logout-everyone
  admin cache:clear-everyone
  admin usage:export --days N --out <file.csv>`;

class UsageError extends Error {}

/** Flags that take no value. */
const SWITCHES = new Set(['--force', '--summary']);

/** `[positional args, --flags]`; a flag takes the next argument as its value, a switch none. */
function parse(args: string[]): { pos: string[]; flags: Map<string, string> } {
  const pos: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (SWITCHES.has(a)) flags.set(a.slice(2), 'true');
    else if (a.startsWith('--')) {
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
  try {
    const p = parse(rest);
    switch (cmd) {
      case 'firm:activate':
        only(p, 1, ['group', 'force']);
        if (!p.flags.get('group')) throw new UsageError('--group is required');
        return await firmActivate(
          deps,
          p.pos[0] as string,
          p.flags.get('group') as string,
          p.flags.has('force'),
        );
      case 'firm:deactivate':
        only(p, 1);
        return await firmDeactivate(deps, p.pos[0] as string);
      case 'person:block':
        only(p, 1);
        return await personBlock(deps, p.pos[0] as string);
      case 'person:unblock':
        only(p, 1);
        return await personUnblock(deps, p.pos[0] as string);
      case 'number:unlock': {
        only(p, 1);
        const digits = normaliseMobile(p.pos[0] as string);
        // normaliseMobile keeps the first 10 digits: a longer or foreign number is refused.
        const all = (p.pos[0] as string).replace(/\D/g, '');
        const known = [digits, `91${digits}`, `0${digits}`].includes(all);
        if (!known || !IndianMobile.safeParse(digits).success)
          throw new UsageError('number:unlock needs a 10-digit Indian mobile');
        return await numberUnlock(deps, toE164(digits));
      }
      case 'whatsapp-alerts:stop':
      case 'whatsapp-alerts:start': {
        only(p, 1);
        const raw = p.pos[0] as string;
        const digits = normaliseMobile(raw);
        const all = raw.replace(/\D/g, '');
        if (
          ![digits, `91${digits}`, `0${digits}`].includes(all) ||
          !IndianMobile.safeParse(digits).success
        )
          throw new UsageError(`${cmd} needs a 10-digit Indian mobile`);
        return await whatsappAlerts(deps, toE164(digits), cmd === 'whatsapp-alerts:stop');
      }
      case 'push:test': {
        only(p, 1, ['title', 'body']);
        const raw = p.pos[0] as string;
        const digits = normaliseMobile(raw);
        const all = raw.replace(/\D/g, '');
        if (
          ![digits, `91${digits}`, `0${digits}`].includes(all) ||
          !IndianMobile.safeParse(digits).success
        )
          throw new UsageError('push:test needs a 10-digit Indian mobile');
        return await pushTest(
          deps,
          toE164(digits),
          p.flags.get('title') ?? 'Test notification',
          p.flags.get('body') ?? 'This is a test from GroNext.',
        );
      }
      case 'devices:report': {
        only(p, 0, ['days', 'summary']);
        const d = p.flags.get('days') ?? '30';
        if (!/^[1-9]\d{0,3}$/.test(d) || Number(d) > 3660)
          throw new UsageError('--days must be 1 to 3660');
        return await devicesReport(deps, Number(d), p.flags.has('summary'));
      }
      case 'slides:list':
        only(p, 0);
        return await slidesList(deps);
      case 'slides:set': {
        only(p, 3);
        const [order, url, alt] = p.pos as [string, string, string];
        return await slidesSet(deps, slideOrder(order), url, alt);
      }
      case 'slides:disable':
        only(p, 1);
        return await slidesDisable(deps, slideOrder(p.pos[0] as string));
      case 'banners:list':
        only(p, 0);
        return await bannersList(deps);
      case 'banners:set': {
        only(p, 1, ['headline', 'sub', 'photo', 'image', 'target', 'audience', 'from', 'to']);
        const f = (k: string) => p.flags.get(k) ?? null;
        const headline = f('headline');
        const target = f('target');
        if (headline === null) throw new UsageError('--headline is required');
        if (target === null) throw new UsageError('--target is required');
        return await bannersSet(deps, {
          slot: bannerSlot(p.pos[0] as string),
          headline,
          sub: f('sub'),
          imageUrl: f('image'),
          photoItem: f('photo'),
          target,
          audience: f('audience') ?? 'all',
          activeFrom: f('from'),
          activeTo: f('to'),
        });
      }
      case 'banners:disable':
        only(p, 1);
        return await bannersDisable(deps, bannerSlot(p.pos[0] as string));
      case 'brand-art:list':
        only(p, 0);
        return await brandArtList(deps);
      case 'brand-art:set': {
        only(p, 1, ['logo', 'slides']);
        const logo = p.flags.get('logo') ?? null;
        const file = p.flags.get('slides') ?? null;
        if (logo === null && file === null) throw new UsageError('--logo or --slides is required');
        return await brandArtSet(deps, p.pos[0] as string, logo, file);
      }
      case 'brand-art:clear':
        only(p, 1);
        return await brandArtClear(deps, p.pos[0] as string);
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
      case 'cache:clear-everyone':
        only(p, 0);
        return await clearEveryoneCache(deps);
      case 'usage:export': {
        only(p, 0, ['days', 'out']);
        const days = Number(p.flags.get('days'));
        const out = p.flags.get('out');
        if (!Number.isInteger(days) || days < 1 || days > 3660)
          throw new UsageError('--days must be 1 to 3660');
        if (out === undefined || out === '') throw new UsageError('--out <file.csv> is needed');
        return await usageExport(deps, days, out);
      }
      default:
        throw new UsageError(cmd === undefined ? 'no command' : `unknown command ${cmd}`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      const write = deps.stderr ?? ((t: string) => void process.stderr.write(t));
      write(`admin: ${err.message}\n${USAGE}\n`);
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

async function firmActivate(
  deps: AdminDeps,
  cardCode: string,
  groupKey: string,
  force: boolean,
): Promise<number> {
  const now = deps.now();
  const refuse = async (reason: string, extra: Record<string, unknown> = {}) => {
    await inTx(deps.db, (tx) =>
      audit(tx, now, 'admin.firm_activate_refused', { cardCode, groupKey, reason, ...extra }),
    );
    deps.log.error({ firm: cardCode, reason }, 'firm:activate refused');
    return 1;
  };
  if (INTERNAL_GROUPS.has(groupKey)) return refuse('internal_group');
  const bp = await lookupSapFirm(deps.sap, cardCode);
  if (!bp.found) return refuse('unknown_card_code');
  if (bp.internal) return refuse('internal_group', { sapGroup: bp.sapGroup });
  // A changed group key can leave the firm's users across groups (firm_groups_differ is checked
  // only on provisioning events), so it needs --force, and both values are audited.
  const cur = await deps.db.query<{ group_key: string }>(
    'SELECT group_key FROM core.firm WHERE card_code = $1',
    [cardCode],
  );
  const oldGroupKey = cur.rows[0]?.group_key;
  const changed = oldGroupKey !== undefined && oldGroupKey !== groupKey;
  if (changed && !force) return refuse('group_changed', { oldGroupKey });
  const firmId = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ id: string }>(
      `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ($1, $2, $3, true)
       ON CONFLICT (card_code) DO UPDATE
         SET name = EXCLUDED.name, group_key = EXCLUDED.group_key, active = true
       RETURNING id`,
      [cardCode, bp.name, groupKey],
    );
    const id = r.rows[0]?.id as string;
    await audit(tx, now, 'admin.firm_activate', {
      cardCode,
      firmId: id,
      groupKey,
      sapGroup: bp.sapGroup,
      ...(changed && { oldGroupKey, forced: true }),
    });
    return id;
  });
  deps.log.info({ firm: cardCode, firmId }, 'firm activated');
  return 0;
}

/**
 * Partners of the firm lose it at once: `core.firm.active` is read with each membership and
 * migration 069 makes a firm change notify the API's access cache (Ruling 15; the 15-second TTL
 * is only the backstop for a lost notification). No version bump: their other firms stay.
 * The firm's account data and sync state are purged in the same transaction (Ruling 97), under
 * the sync's per-firm lock so a publish in flight never writes them back.
 */
async function firmDeactivate(deps: AdminDeps, cardCode: string): Promise<number> {
  const now = deps.now();
  const firmId = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ id: string }>(
      'UPDATE core.firm SET active = false WHERE card_code = $1 RETURNING id',
      [cardCode],
    );
    const id = r.rows[0]?.id;
    if (id !== undefined) {
      await tx.query(firmLockSql, [id]);
      const rows = await purgeFirmData(tx, id);
      await audit(tx, now, 'admin.firm_deactivate', { cardCode, firmId: id, purged: true, rows });
    }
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
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [PROVISIONING_LOCK]);
    const r = await tx.query<{ id: string; status: string }>(
      'SELECT id, status FROM auth.person WHERE ext_ref = $1 FOR UPDATE',
      [personRef],
    );
    const p = r.rows[0];
    if (p === undefined) return undefined;
    // Recorded even when already blocked: Sales Connect can no longer lift it (migration 010).
    await tx.query(
      'INSERT INTO provisioning.admin_block (person_id, at) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [p.id, now],
    );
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

/**
 * Lifts the kill-switch-4 block only. The person's status is Sales Connect's: a person still
 * blocked stays blocked until Sales Connect sends active, which takes the usual 24 h unblock.
 */
async function personUnblock(deps: AdminDeps, personRef: string): Promise<number> {
  const now = deps.now();
  const result = await inTx(deps.db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [PROVISIONING_LOCK]);
    const r = await tx.query<{ id: string }>('SELECT id FROM auth.person WHERE ext_ref = $1', [
      personRef,
    ]);
    const p = r.rows[0];
    if (p === undefined) return undefined;
    const d = await tx.query('DELETE FROM provisioning.admin_block WHERE person_id = $1', [p.id]);
    const hadAdminBlock = (d.rowCount ?? 0) > 0;
    await audit(tx, now, 'admin.person_unblock', { personRef, personId: p.id, hadAdminBlock });
    return { id: p.id, hadAdminBlock };
  });
  if (result === undefined) {
    deps.log.error({ personRef }, 'person:unblock: no such person');
    return 1;
  }
  deps.log.info(
    { personRef, personId: result.id, hadAdminBlock: result.hadAdminBlock },
    'admin block lifted; Sales Connect status applies',
  );
  return 0;
}

/**
 * Ruling 531: staff switch message alerts off (`stop`) or on (`start`) for one WhatsApp number,
 * the same state the retired Meta webhook set (core.wa_stop, honoured by the sender). Through
 * core.staff_set_wa_stop (portal_sync has no table access). Repeating a command changes nothing
 * and is still audited. Audit and logs carry the last 4 digits only.
 */
async function whatsappAlerts(deps: AdminDeps, mobile: string, stop: boolean): Promise<number> {
  const now = deps.now();
  const mobileLast4 = mobile.slice(-4);
  const changed = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ changed: boolean }>(
      'SELECT core.staff_set_wa_stop($1, $2) AS changed',
      [mobile, stop],
    );
    const c = r.rows[0]?.changed === true;
    await audit(tx, now, stop ? 'admin.whatsapp_alerts_stop' : 'admin.whatsapp_alerts_start', {
      mobileLast4,
      changed: c,
    });
    return c;
  });
  deps.log.warn(
    { mobileLast4, stop, changed },
    stop ? 'message alerts switched off' : 'message alerts switched on',
  );
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  write(
    `${stop ? 'Message alerts are off' : 'Message alerts are on'} for ...${mobileLast4}` +
      `${changed ? '' : ' (no change: already so)'}.\n`,
  );
  return 0;
}

/**
 * Lifts the number lock (15 min, 1 h or 4 h, Ruling 391; both lanes) and forgets the burnt codes and new-device wrong
 * guesses behind it (Ruling 62), through
 * auth.unlock_number (portal_sync has no access to otp.*). Unlocking a number that is not
 * locked changes nothing and is still audited. Audit and logs carry the last 4 digits only.
 */
async function numberUnlock(deps: AdminDeps, mobile: string): Promise<number> {
  const now = deps.now();
  const mobileLast4 = mobile.slice(-4);
  const r = await inTx(deps.db, async (tx) => {
    const u = await tx.query<{ was_locked: boolean; burnt: number }>(
      'SELECT was_locked, burnt FROM auth.unlock_number($1)',
      [mobile],
    );
    const row = u.rows[0] ?? { was_locked: false, burnt: 0 };
    await audit(tx, now, 'admin.number_unlock', {
      mobileLast4,
      wasLocked: row.was_locked,
      burnt: row.burnt,
    });
    return row;
  });
  deps.log.warn(
    { mobileLast4, wasLocked: r.was_locked, burnt: r.burnt },
    r.was_locked ? 'number unlocked' : 'number was not locked',
  );
  // Code M5: the unlock clears the lock, not the request limits (otp.request_log).
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  write(
    `${r.was_locked ? 'Number unlocked.' : 'The number was not locked.'} ` +
      'The request limits (3 codes in 15 minutes, 10 in 24 hours) still apply for up to 24 hours.\n',
  );
  return 0;
}

/**
 * push:test: one test push to every live device of the person with this number, straight through
 * the configured senders (nothing is stored; no notice is made). Prints how many devices took it;
 * a dead token is removed, as the real send does. Never prints a token or the person's name.
 */
async function pushTest(
  deps: AdminDeps,
  mobile: string,
  title: string,
  body: string,
): Promise<number> {
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  const mobileLast4 = mobile.slice(-4);
  const senders = deps.push ?? {};
  if (senders.app === undefined && senders.web === undefined) {
    write('Push is off here: no push sender is configured.\n');
    return 1;
  }
  if (title.length > 80 || body.length > 120)
    throw new UsageError('--title is at most 80 characters and --body at most 120');
  const p = await deps.db.query<{ id: string; firm: string | null }>(
    `SELECT p.id, (SELECT m.firm_id FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
                    WHERE m.person_id = p.id AND m.status = 'active' AND f.active
                    ORDER BY m.firm_id LIMIT 1) AS firm
       FROM auth.person p WHERE p.mobile = $1 AND p.status = 'active'`,
    [mobile],
  );
  const person = p.rows[0];
  if (person === undefined) {
    write('No active person has this number.\n');
    return 1;
  }
  const subs = await deps.db.query<{
    id: string;
    platform: PushTarget['platform'];
    device_token: string | null;
    endpoint: string | null;
    p256dh: string | null;
    auth_key: string | null;
  }>(
    `SELECT s.id, s.platform, s.device_token, s.endpoint, s.p256dh, s.auth_key
       FROM auth.push_subscription s WHERE s.person_id = $1 ORDER BY s.created_at, s.id`,
    [person.id],
  );
  const targets: PushTarget[] = subs.rows.map((s) => ({
    subscriptionId: s.id,
    platform: s.platform,
    ...(s.device_token !== null && { token: s.device_token }),
    ...(s.endpoint !== null && { endpoint: s.endpoint }),
    ...(s.p256dh !== null && { p256dh: s.p256dh }),
    ...(s.auth_key !== null && { auth: s.auth_key }),
  }));
  if (targets.length === 0) {
    write('The person has no phone or browser registered for push.\n');
    return 1;
  }
  const note = {
    title,
    body,
    // A test names no notice: the data keeps its shape (a made-up notice id and the person's firm).
    data: { n: randomUUID(), firm: person.firm ?? randomUUID() },
    ttlSeconds: 3600,
    marketing: false,
  };
  let sent = 0;
  let removed = 0;
  let failed = 0;
  for (const channel of ['app', 'web'] as const) {
    const sender = senders[channel];
    const group = targets.filter((t) => (t.platform === 'web') === (channel === 'web'));
    if (group.length === 0) continue;
    if (sender === undefined) {
      failed += group.length;
      continue;
    }
    let out;
    try {
      out = await sender.send(group, note);
    } catch {
      out = group.map(() => ({ status: 'failed' as const, reason: 'sender_error' }));
    }
    for (const [i, t] of group.entries()) {
      const o = out[i];
      if (o?.status === 'ok') sent++;
      else if (o?.status === 'gone') {
        removed++;
        await deps.db.query('DELETE FROM auth.push_subscription WHERE id = $1', [t.subscriptionId]);
      } else failed++;
    }
  }
  await inTx(deps.db, (tx) =>
    audit(tx, deps.now(), 'admin.push_test', { mobileLast4, sent, failed, removed }),
  );
  deps.log.warn({ mobileLast4, sent, failed, removed }, 'test push sent');
  write(`Test push: ${sent} sent, ${failed} failed, ${removed} dead device(s) removed.\n`);
  return sent > 0 ? 0 : 1;
}

/** A slide order argument: 1 to MAX_LOGIN_SLIDES, else a usage error. */
function slideOrder(arg: string): number {
  if (!/^[1-9]$/.test(arg) || Number(arg) > MAX_LOGIN_SLIDES)
    throw new UsageError(`the order must be a whole number from 1 to ${MAX_LOGIN_SLIDES}`);
  return Number(arg);
}

const NO_SLIDE_RULES: SlideRules = { cdnOrigin: undefined, pilotReadOnly: true };

/**
 * Sets login slide `order` (active), replacing what was there, after the same checks the
 * public route applies (https on SLIDES_CDN_ORIGIN, PNG/WebP/JPEG, the pilot's alt-text rule).
 * A refusal changes nothing and is audited, as firm:activate refusals are.
 */
async function slidesSet(deps: AdminDeps, order: number, imageUrl: string, alt: string) {
  const now = deps.now();
  const reason = slideProblem({ image: imageUrl, alt, order }, deps.slides ?? NO_SLIDE_RULES);
  if (reason !== null) {
    await inTx(deps.db, (tx) =>
      audit(tx, now, 'admin.slides_set_refused', { order, imageUrl, alt, reason }),
    );
    deps.log.error({ order, reason }, 'slides:set refused');
    return 1;
  }
  const replaced = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ replaced: boolean }>(
      `INSERT INTO content.login_slide AS s (sort_order, image_url, alt, active, updated_at)
       VALUES ($1, $2, $3, true, $4)
       ON CONFLICT (sort_order) DO UPDATE
         SET image_url = EXCLUDED.image_url, alt = EXCLUDED.alt, active = true,
             updated_at = EXCLUDED.updated_at
       RETURNING (xmax <> 0) AS replaced`,
      [order, imageUrl, alt, now],
    );
    const was = r.rows[0]?.replaced ?? false;
    await audit(tx, now, 'admin.slides_set', { order, imageUrl, alt, replaced: was });
    return was;
  });
  deps.log.info({ order, replaced }, 'login slide set');
  return 0;
}

/** Hides login slide `order`; the row stays as history. No slide there: refused (exit 1). */
async function slidesDisable(deps: AdminDeps, order: number): Promise<number> {
  const now = deps.now();
  const found = await inTx(deps.db, async (tx) => {
    const r = await tx.query(
      'UPDATE content.login_slide SET active = false, updated_at = $2 WHERE sort_order = $1',
      [order, now],
    );
    if ((r.rowCount ?? 0) === 0) return false;
    await audit(tx, now, 'admin.slides_disable', { order });
    return true;
  });
  if (!found) {
    deps.log.error({ order }, 'slides:disable: no slide with that order');
    return 1;
  }
  deps.log.info({ order }, 'login slide disabled');
  return 0;
}

/** Every slide row, active or not, with the reason the public route would leave one out. */
/**
 * Push reach: every app phone (trusted device signed in through the app) of an active person
 * used in the last `days`, with what the app last reported and whether the phone is registered
 * for push, then counts by app version and by push state. Read only; no phone number or token is
 * printed (the person's name and the last 4 digits of the number, as push:test).
 */
async function devicesReport(deps: AdminDeps, days: number, summaryOnly: boolean): Promise<number> {
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  const r = await deps.db.query<{
    stores: string | null;
    name: string;
    last4: string;
    label: string;
    last_used_at: Date;
    app_version: string | null;
    build: string | null;
    update_id: string | null;
    runtime_version: string | null;
    os: string | null;
    os_version: string | null;
    push_capable: boolean | null;
    push_permission: DevicePushPermission | null;
    reported_at: Date | null;
    registered: boolean;
  }>(
    `SELECT (SELECT string_agg(f.name, ', ' ORDER BY f.name)
               FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
              WHERE m.person_id = p.id AND m.status = 'active' AND f.active) AS stores,
            p.display_name AS name, right(p.mobile, 4) AS last4, d.label, d.last_used_at,
            i.app_version, i.build, i.update_id, i.runtime_version, i.os, i.os_version,
            i.push_capable, i.push_permission, i.reported_at,
            (s.device_id IS NOT NULL) AS registered
       FROM auth.trusted_device d
       JOIN auth.person p ON p.id = d.person_id AND p.status = 'active'
       LEFT JOIN auth.device_info i ON i.device_id = d.id
       LEFT JOIN auth.push_subscription s ON s.device_id = d.id
      WHERE d.ua_family = 'app' AND d.last_used_at >= $1::timestamptz - make_interval(days => $2)
      ORDER BY stores NULLS LAST, p.display_name, d.last_used_at DESC`,
    [deps.now(), days],
  );
  const day = (d: Date | null) => (d === null ? '-' : d.toISOString().slice(0, 10));
  const rows = r.rows.map((x) => ({
    ...x,
    state: devicePushState(
      x.push_capable === null || x.push_permission === null
        ? null
        : { pushCapable: x.push_capable, pushPermission: x.push_permission },
      x.registered,
    ),
  }));
  if (!summaryOnly) {
    write(
      'store | person | device | platform | app | build | OTA update | push capable | permission | registered | last used\n',
    );
    for (const x of rows)
      write(
        [
          x.stores ?? '(no active store)',
          `${x.name} (…${x.last4})`,
          x.label,
          x.os === null ? '-' : `${x.os} ${x.os_version ?? ''}`.trim(),
          x.app_version ?? '-',
          x.build ?? '-',
          x.update_id === null
            ? x.app_version === null
              ? '-'
              : 'embedded'
            : x.update_id.slice(0, 8),
          x.push_capable === null ? '-' : x.push_capable ? 'yes' : 'no',
          x.push_permission ?? '-',
          x.registered ? 'yes' : 'no',
          day(x.last_used_at),
        ].join(' | ') + '\n',
      );
    write('\n');
  }
  const count = (key: (x: (typeof rows)[number]) => string) => {
    const m = new Map<string, number>();
    for (const x of rows) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
    return m;
  };
  write(`App phones used in the last ${days} days: ${rows.length}\n`);
  write(`People: ${new Set(rows.map((x) => `${x.name}${x.last4}`)).size}\n\n`);
  write('By app version (and build):\n');
  const versions = count((x) =>
    x.app_version === null
      ? 'no report'
      : `${x.app_version}${x.build === null ? '' : ` (${x.build})`}`,
  );
  for (const [k, v] of [...versions].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    write(`  ${k}: ${v}\n`);
  write('\nBy push state:\n');
  const states = count((x) => x.state);
  for (const st of DEVICE_PUSH_STATES)
    write(`  ${DEVICE_PUSH_STATE_TEXT[st]}: ${states.get(st) ?? 0}\n`);
  return 0;
}

async function slidesList(deps: AdminDeps): Promise<number> {
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  const r = await deps.db.query<{
    sort_order: number;
    image_url: string;
    alt: string;
    active: boolean;
  }>('SELECT sort_order, image_url, alt, active FROM content.login_slide ORDER BY sort_order');
  if (r.rows.length === 0) write('no login slides: the web and app show the bundled set\n');
  for (const row of r.rows) {
    write(
      `${row.sort_order}  ${row.active ? 'active  ' : 'disabled'}  ${row.alt}  ${row.image_url}\n`,
    );
    const why = slideProblem(
      { image: row.image_url, alt: row.alt, order: row.sort_order },
      deps.slides ?? NO_SLIDE_RULES,
    );
    if (row.active && why !== null) write(`   left out: ${why}\n`);
  }
  return 0;
}

/** A banner slot as typed: 1..MAX_HOME_BANNERS. */
function bannerSlot(arg: string): number {
  if (!/^[1-9]$/.test(arg) || Number(arg) > MAX_HOME_BANNERS)
    throw new UsageError(`the slot must be a whole number from 1 to ${MAX_HOME_BANNERS}`);
  return Number(arg);
}

/**
 * Sets Home banner `slot` (active), replacing what was there, after the checks the API applies
 * again when it serves it (bannerProblem: words, one picture, target, audience, dates). The
 * item codes (`--photo`, `product:<code>`) are checked against the catalogue when served, so a
 * banner whose product leaves the catalogue is left out, never broken. Refusals are audited.
 */
async function bannersSet(deps: AdminDeps, row: BannerRow): Promise<number> {
  const now = deps.now();
  const reason = bannerProblem(row, deps.slides ?? NO_SLIDE_RULES);
  if (reason !== null) {
    await inTx(deps.db, (tx) => audit(tx, now, 'admin.banners_set_refused', { ...row, reason }));
    deps.log.error({ slot: row.slot, reason }, 'banners:set refused');
    return 1;
  }
  const replaced = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ replaced: boolean }>(
      `INSERT INTO content.home_banner AS b
         (slot, headline, sub, image_url, photo_item, target, audience, active_from, active_to,
          active, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, true, $10)
       ON CONFLICT (slot) DO UPDATE
         SET headline = EXCLUDED.headline, sub = EXCLUDED.sub, image_url = EXCLUDED.image_url,
             photo_item = EXCLUDED.photo_item, target = EXCLUDED.target,
             audience = EXCLUDED.audience, active_from = EXCLUDED.active_from,
             active_to = EXCLUDED.active_to, active = true, updated_at = EXCLUDED.updated_at
       RETURNING (xmax <> 0) AS replaced`,
      [
        row.slot,
        row.headline,
        row.sub,
        row.imageUrl,
        row.photoItem,
        row.target,
        row.audience,
        row.activeFrom,
        row.activeTo,
        now,
      ],
    );
    const was = r.rows[0]?.replaced ?? false;
    await audit(tx, now, 'admin.banners_set', { ...row, replaced: was });
    return was;
  });
  deps.log.info({ slot: row.slot, replaced }, 'home banner set');
  return 0;
}

/** Hides Home banner `slot`; the row stays as history. No banner there: refused (exit 1). */
async function bannersDisable(deps: AdminDeps, slot: number): Promise<number> {
  const now = deps.now();
  const found = await inTx(deps.db, async (tx) => {
    const r = await tx.query(
      'UPDATE content.home_banner SET active = false, updated_at = $2 WHERE slot = $1',
      [slot, now],
    );
    if ((r.rowCount ?? 0) === 0) return false;
    await audit(tx, now, 'admin.banners_disable', { slot });
    return true;
  });
  if (!found) {
    deps.log.error({ slot }, 'banners:disable: no banner in that slot');
    return 1;
  }
  deps.log.info({ slot }, 'home banner disabled');
  return 0;
}

/** Every banner row, active or not, with why the API would leave one out. */
async function bannersList(deps: AdminDeps): Promise<number> {
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  const r = await deps.db.query<{
    slot: number;
    headline: string;
    sub: string | null;
    image_url: string | null;
    photo_item: string | null;
    target: string;
    audience: string;
    active_from: string | null;
    active_to: string | null;
    active: boolean;
  }>(
    `SELECT slot, headline, sub, image_url, photo_item, target, audience,
            to_char(active_from, 'YYYY-MM-DD') AS active_from,
            to_char(active_to, 'YYYY-MM-DD') AS active_to, active
       FROM content.home_banner ORDER BY slot`,
  );
  if (r.rows.length === 0)
    write('no home banners: Home shows banners made from live offers, new launches and bundles\n');
  for (const x of r.rows) {
    const row: BannerRow = {
      slot: x.slot,
      headline: x.headline,
      sub: x.sub,
      imageUrl: x.image_url,
      photoItem: x.photo_item,
      target: x.target,
      audience: x.audience,
      activeFrom: x.active_from,
      activeTo: x.active_to,
    };
    const when = `${x.active_from ?? '…'} to ${x.active_to ?? '…'}`;
    write(
      `${x.slot}  ${x.active ? 'active  ' : 'disabled'}  ${x.headline}  -> ${x.target}  [${x.audience}, ${when}]  ${x.image_url ?? `photo of ${x.photo_item ?? ''}`}\n`,
    );
    const why = bannerProblem(row, deps.slides ?? NO_SLIDE_RULES);
    if (x.active && why !== null) write(`   left out: ${why}\n`);
  }
  return 0;
}

/**
 * Ruling 423: GroNext's own art for a brand's store (a partner-kit logo, HP's product API
 * pictures) in place of the bundled art, without a release. `--logo` and `--slides` replace the
 * row's logo and slides (the one not given is emptied); the API checks the row again whenever it
 * serves it (brandArtProblem). Refusals are audited.
 */
async function brandArtSet(
  deps: AdminDeps,
  kit: string,
  logoUrl: string | null,
  file: string | null,
): Promise<number> {
  const now = deps.now();
  let slides: unknown = [];
  let reason: string | null = null;
  if (file !== null) {
    try {
      slides = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      reason = 'the slides file is not JSON';
    }
  }
  const row = { kit, logoUrl, slides } as BrandArtRow;
  reason ??= Array.isArray(slides)
    ? brandArtProblem(row, deps.slides ?? NO_SLIDE_RULES)
    : 'the slides file must hold a list';
  if (reason !== null) {
    await inTx(deps.db, (tx) =>
      audit(tx, now, 'admin.brand_art_set_refused', { kit, logoUrl, file, reason }),
    );
    deps.log.error({ kit, reason }, 'brand-art:set refused');
    return 1;
  }
  const replaced = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ replaced: boolean }>(
      `INSERT INTO content.brand_art AS a (kit, logo_url, slides, active, updated_at)
       VALUES ($1, $2, $3::jsonb, true, $4)
       ON CONFLICT (kit) DO UPDATE
         SET logo_url = EXCLUDED.logo_url, slides = EXCLUDED.slides, active = true,
             updated_at = EXCLUDED.updated_at
       RETURNING (xmax <> 0) AS replaced`,
      [kit, logoUrl, JSON.stringify(slides), now],
    );
    const was = r.rows[0]?.replaced ?? false;
    await audit(tx, now, 'admin.brand_art_set', { ...row, replaced: was });
    return was;
  });
  deps.log.info({ kit, replaced }, 'brand art set');
  return 0;
}

/** Back to the bundled art; the row stays as history. No row: refused (exit 1). */
async function brandArtClear(deps: AdminDeps, kit: string): Promise<number> {
  const now = deps.now();
  const found = await inTx(deps.db, async (tx) => {
    const r = await tx.query(
      'UPDATE content.brand_art SET active = false, updated_at = $2 WHERE kit = $1',
      [kit, now],
    );
    if ((r.rowCount ?? 0) === 0) return false;
    await audit(tx, now, 'admin.brand_art_clear', { kit });
    return true;
  });
  if (!found) {
    deps.log.error({ kit }, 'brand-art:clear: no override for that brand');
    return 1;
  }
  deps.log.info({ kit }, 'brand art cleared');
  return 0;
}

/** Every override row, with why the API would leave one out. */
async function brandArtList(deps: AdminDeps): Promise<number> {
  const write = deps.stdout ?? ((t: string) => void process.stdout.write(t));
  const r = await deps.db.query<{
    kit: string;
    logo_url: string | null;
    slides: unknown;
    active: boolean;
  }>('SELECT kit, logo_url, slides, active FROM content.brand_art ORDER BY kit');
  if (r.rows.length === 0) write('no brand art overrides: every store shows its bundled art\n');
  for (const x of r.rows) {
    const slides = Array.isArray(x.slides) ? (x.slides as BrandArtRow['slides']) : [];
    write(
      `${x.kit}  ${x.active ? 'active ' : 'cleared'}  logo ${x.logo_url ?? 'bundled'}  ${slides.length} slides\n`,
    );
    const why = brandArtProblem(
      { kit: x.kit, logoUrl: x.logo_url, slides },
      deps.slides ?? NO_SLIDE_RULES,
    );
    if (x.active && why !== null) write(`   left out: ${why}\n`);
  }
  return 0;
}

/** Kill switch 1: new devices get `paused` from request_otp; trusted devices still sign in. */
async function otpPause(deps: AdminDeps, minutes: number | null): Promise<number> {
  const now = deps.now();
  const wanted = new Date(now.getTime() + (minutes === null ? FAR_FUTURE_MS : minutes * 60_000));
  // Never shortens a longer pause already running (an earlier admin pause or the breaker's).
  const until = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ until: Date | null }>(
      'SELECT otp_paused_until AS until FROM auth.login_control WHERE id = 1 FOR UPDATE',
    );
    const running = r.rows[0]?.until ?? null;
    const keep = running !== null && running > wanted;
    if (!keep)
      await tx.query(
        `UPDATE auth.login_control SET otp_paused_until = $1, pause_reason = 'admin' WHERE id = 1`,
        [wanted],
      );
    const u = keep ? (running as Date) : wanted;
    await audit(tx, now, 'admin.otp_pause', {
      minutes,
      until: u.toISOString(),
      ...(keep && { keptLongerPause: true }),
    });
    return u;
  });
  deps.log.warn({ until: until.toISOString() }, 'OTP sends paused');
  return 0;
}

/**
 * Also clears a spray-breaker pause and every network it paused (auth.resume_networks, security
 * review 30-11): resuming is the admin's call.
 */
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
    const nets = await tx.query<{ n: number }>('SELECT auth.resume_networks(NULL) AS n');
    await audit(tx, now, 'admin.otp_resume', {
      wasPausedUntil: r.rows[0]?.until?.toISOString() ?? null,
      wasReason: r.rows[0]?.reason ?? null,
      networksResumed: nets.rows[0]?.n ?? 0,
    });
  });
  deps.log.warn('OTP sends resumed');
  return 0;
}

/** Ruling 398: the owner's CSV of usage events (written mode 600), audited with the count. */
async function usageExport(deps: AdminDeps, days: number, out: string): Promise<number> {
  const now = deps.now();
  const rows = await exportUsageCsv(deps.db, days, out, now);
  await inTx(deps.db, (tx) => audit(tx, now, 'admin.usage_export', { days, rows }));
  deps.log.info({ days, rows }, 'usage events exported');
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

/**
 * Ruling 455 (owner 28-11-2026: "show from admin"): every partner's browser and app drops its
 * held copies on its next open (GET /v1/me answers clearCache once per session). Sessions stay.
 */
async function clearEveryoneCache(deps: AdminDeps): Promise<number> {
  const now = deps.now();
  const epoch = await inTx(deps.db, async (tx) => {
    const r = await tx.query<{ e: number }>(
      'UPDATE auth.login_control SET cache_epoch = cache_epoch + 1 WHERE id = 1 RETURNING cache_epoch AS e',
    );
    const e = r.rows[0]?.e ?? 0;
    await audit(tx, now, 'admin.cache_clear', { epoch: e });
    return e;
  });
  deps.log.warn({ epoch }, 'every partner cache will be cleared on its next open');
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
      slides: config.slides,
      // Only push:test needs the senders (and their key files): built for that command alone.
      ...(process.argv[2] === 'push:test' && {
        push: buildPushSenders(
          config.push,
          config.nodeEnv,
          config.catalogue.http?.photoHosts ?? [],
        ),
      }),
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
