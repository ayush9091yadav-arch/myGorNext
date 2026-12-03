import { createHash, randomBytes } from 'node:crypto';
import {
  ACCOUNT_DELETION_MAX_FIRMS,
  AccountDeletionRequest,
  type AccountDeletionState,
  accountDeletionErrorText,
  accountDeletionNoteProblem,
  accountDeletionRef,
  type AccountDeletionStatus,
  cleanAccountDeletionNote,
  isAccountDeletionOpen,
  OTP_LENGTH,
  OTP_RESEND_SECONDS,
  type Role,
} from '@mygronext/shared';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { Logger } from 'pino';
import { loginError } from '../auth/login.service.js';
import { ipKeys } from '../auth/request-context.js';
import { ReviewLogin } from '../auth/review-login.js';
import { fixedWindowHit } from '../auth/session-rate.js';
import { type Transport } from '../auth/request-context.js';
import { type Clock, CLOCK, Infra, LOGGER } from '../infra.js';

/** The code lives as long as a login code does (10 minutes), kept server-side for this person only. */
const CODE_WINDOW_S = 600;
/** Codes a person may ask for here per hour, and tries per code window (the database's own OTP limits apply too). */
const CODES_PER_HOUR = 5;
const VERIFY_TRIES = 5;

const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();
const flowKey = (personId: string) => `acctdel-flow:${personId}`;

export class DeletionError extends HttpException {
  constructor(code: string, status: HttpStatus, details?: Record<string, unknown>) {
    super(
      { code, message: accountDeletionErrorText(code), ...(details !== undefined && { details }) },
      status,
    );
  }
}

interface Row {
  id: string;
  status: AccountDeletionStatus;
  status_at: Date;
  created_at: Date;
  push_state: 'pending' | 'sent' | 'refused' | 'withdrawn';
  partner_reason: string | null;
  notice_seen_at: Date | null;
  cancel_requested_at: Date | null;
}

const COLUMNS = `id, status, status_at, created_at, push_state, partner_reason, notice_seen_at,
  cancel_requested_at`;

/** A request still waiting for a decision (a refused push is not waiting: the person may ask again). */
const isOpen = (r: Row): boolean => isAccountDeletionOpen(r.status) && r.push_state !== 'refused';

function shape(r: Row): AccountDeletionRequest {
  return AccountDeletionRequest.parse({
    id: r.id,
    ref: accountDeletionRef(r.id),
    status: r.status,
    cancelling: isOpen(r) && r.cancel_requested_at !== null,
    handover:
      r.push_state === 'pending'
        ? 'sending'
        : r.push_state === 'refused'
          ? 'not_received'
          : 'received',
    reason: r.partner_reason,
    unseen: r.status === 'rejected' && r.notice_seen_at === null,
    createdAt: r.created_at.toISOString(),
    statusAt: r.status_at.toISOString(),
  });
}

/**
 * "Delete my account" (Rulings 501-510). The signed-in person confirms with a FRESH code sent to
 * their own mobile (a session or a trusted device alone is not enough), through the same
 * request_otp / verify_otp_login the login uses, so the OTP limits, the lock history and the
 * worker's WhatsApp send are the existing ones. The code is bound to the person (their session
 * asked for it) and never opens a session. Nothing here touches how a normal login works.
 *
 * The request is one row of auth.deletion_request (also the outbox the worker pushes to Sales
 * Connect); the database allows one open request per person. Logs and audit carry ids only: never
 * the note, the name, a number or a code.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ReviewLogin) private readonly review: ReviewLogin,
  ) {}

  private async latest(personId: string, db: pg.Pool | pg.PoolClient = this.infra.authPool) {
    const r = await db.query<Row>(
      `SELECT ${COLUMNS} FROM auth.deletion_request WHERE person_id = $1
        ORDER BY created_at DESC, id LIMIT 1`,
      [personId],
    );
    return r.rows[0] ?? null;
  }

  private async person(personId: string, db: pg.Pool | pg.PoolClient = this.infra.authPool) {
    const r = await db.query<{ mobile: string; display_name: string; ext_ref: string | null }>(
      `SELECT mobile, display_name, ext_ref FROM auth.person
        WHERE id = $1 AND status = 'active' AND erased_at IS NULL`,
      [personId],
    );
    return r.rows[0] ?? null;
  }

  async state(personId: string): Promise<AccountDeletionState['data']> {
    const [row, p] = await Promise.all([this.latest(personId), this.person(personId)]);
    return {
      request: row === null ? null : shape(row),
      // Without a Partner User name Sales Connect could not find the person (contract section 2).
      canAsk: p?.ext_ref != null && (row === null || !isOpen(row)),
    };
  }

  /**
   * The token hash of the session's own trusted device, or null when it is gone or stale. The
   * deletion code runs in that device's lane (review L1): a stranger who types the number on the
   * login page asks in the new-device lane, so they neither cancel nor throttle this code. Without
   * a usable device the database falls back to the new-device lane, as before.
   */
  private async deviceHash(personId: string, deviceId: string): Promise<Buffer | null> {
    const r = await this.infra.authPool.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM auth.trusted_device WHERE id = $1 AND person_id = $2',
      [deviceId, personId],
    );
    return r.rows[0]?.token_hash ?? null;
  }

  /** Sends the fresh code to the person's own number. */
  async sendCode(
    s: { personId: string; deviceId: string },
    ip: string,
  ): Promise<{ resendAfterSeconds: number; codeLength: number }> {
    const { personId } = s;
    const p = await this.person(personId);
    if (p === null || p.ext_ref === null)
      throw new DeletionError('deletion_unavailable', HttpStatus.UNPROCESSABLE_ENTITY);
    const row = await this.latest(personId);
    if (row !== null && isOpen(row)) throw new DeletionError('deletion_open', HttpStatus.CONFLICT);
    const hit = await fixedWindowHit(
      this.infra.redis,
      `rate:acctdel:code:${personId}`,
      CODES_PER_HOUR,
      3600,
    );
    if (!hit.ok) throw this.limited(hit.retryAfterSeconds);
    // The trusted-device lane has no resend gap of its own: keep the new-device lane's 60 seconds
    // between codes here, per person (a stranger cannot touch it).
    const gap = await fixedWindowHit(
      this.infra.redis,
      `rate:acctdel:gap:${personId}`,
      1,
      OTP_RESEND_SECONDS,
    );
    if (!gap.ok) throw this.limited(gap.retryAfterSeconds);
    const secret = randomBytes(32).toString('base64url');
    const { ipKey, netKey } = ipKeys(ip);
    const deviceHash = await this.deviceHash(personId, s.deviceId);
    // Ruling 525: the store reviewer (gate open) gets no WhatsApp; the fixed code confirms.
    const out = (await this.review.activeFor(p.mobile))
      ? await this.review.request(p.mobile, ipKey, netKey, sha256(secret), deviceHash)
      : (
          await this.infra.authPool.query<{ outcome: string; retry_after_s: number | null }>(
            'SELECT outcome, retry_after_s FROM auth.request_otp($1, $2, $3, $4, $5)',
            [p.mobile, ipKey, netKey, sha256(secret), deviceHash],
          )
        ).rows[0];
    switch (out?.outcome) {
      case 'closed':
        throw new DeletionError('deletion_unavailable', HttpStatus.UNPROCESSABLE_ENTITY);
      case 'accepted':
        await this.infra.redis.set(flowKey(personId), secret, 'EX', CODE_WINDOW_S);
        return { resendAfterSeconds: OTP_RESEND_SECONDS, codeLength: OTP_LENGTH };
      case 'limited':
        throw this.limited(out.retry_after_s);
      case 'locked':
        throw loginError(
          HttpStatus.TOO_MANY_REQUESTS,
          'login_locked',
          'Locked',
          retryAfter(out.retry_after_s),
        );
      case 'paused':
        throw loginError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'login_paused',
          'Paused',
          retryAfter(out.retry_after_s),
        );
      default:
        throw new Error('request_otp returned an unknown outcome');
    }
  }

  private limited(seconds: number | null): HttpException {
    return loginError(
      HttpStatus.TOO_MANY_REQUESTS,
      'rate_limited',
      'Too many requests',
      retryAfter(seconds),
    );
  }

  /** Checks the code (single use), then stores the request. */
  async create(
    s: { personId: string; deviceId: string; transport: Transport },
    code: string,
    rawNote: string | undefined,
  ): Promise<AccountDeletionRequest> {
    const note = cleanAccountDeletionNote(rawNote);
    if (accountDeletionNoteProblem(note) !== null)
      throw new DeletionError('deletion_note_too_long', HttpStatus.BAD_REQUEST);
    const p = await this.person(s.personId);
    if (p === null || p.ext_ref === null)
      throw new DeletionError('deletion_unavailable', HttpStatus.UNPROCESSABLE_ENTITY);
    const secret = await this.infra.redis.get(flowKey(s.personId));
    if (secret === null)
      throw new DeletionError('deletion_code_expired', HttpStatus.UNPROCESSABLE_ENTITY);
    const tries = await fixedWindowHit(
      this.infra.redis,
      `rate:acctdel:verify:${s.personId}`,
      VERIFY_TRIES,
      CODE_WINDOW_S,
    );
    if (!tries.ok) throw this.limited(tries.retryAfterSeconds);
    if (await this.review.activeFor(p.mobile))
      await this.review.armIfMatches(p.mobile, sha256(secret), code);
    const v = await this.infra.authPool.query<{
      outcome: string;
      person_id: string | null;
      tries_left: number | null;
      retry_after_s: number | null;
    }>(
      `SELECT outcome, person_id, tries_left, retry_after_s
         FROM auth.verify_otp_login($1, $2, $3, $4)`,
      [p.mobile, sha256(secret), code, await this.deviceHash(s.personId, s.deviceId)],
    );
    const out = v.rows[0];
    switch (out?.outcome) {
      case 'ok':
        break;
      case 'wrong':
        throw new DeletionError('deletion_code_wrong', HttpStatus.UNPROCESSABLE_ENTITY, {
          triesLeft: out.tries_left ?? 0,
        });
      case 'expired':
        throw new DeletionError('deletion_code_expired', HttpStatus.UNPROCESSABLE_ENTITY);
      case 'limited':
        throw this.limited(out.retry_after_s);
      case 'locked':
        throw loginError(
          HttpStatus.TOO_MANY_REQUESTS,
          'login_locked',
          'Locked',
          retryAfter(out.retry_after_s),
        );
      case 'paused':
        throw loginError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'login_paused',
          'Paused',
          retryAfter(out.retry_after_s),
        );
      default:
        throw new Error('verify_otp returned an unknown outcome');
    }
    // The code is used up: it proves this person only, once.
    await this.infra.redis.del(flowKey(s.personId));
    if (out.person_id !== s.personId)
      throw new DeletionError('deletion_code_expired', HttpStatus.UNPROCESSABLE_ENTITY);
    return this.store(s.personId, p, note, s.transport === 'bearer' ? 'app' : 'web');
  }

  private async store(
    personId: string,
    p: { mobile: string; display_name: string; ext_ref: string | null },
    note: string | null,
    source: 'app' | 'web',
  ): Promise<AccountDeletionRequest> {
    const db = await this.infra.authPool.connect();
    try {
      await db.query('BEGIN');
      // The person row is the lock: two taps or two devices serialise here.
      const again = await db.query<{
        ext_ref: string | null;
        display_name: string;
        mobile: string;
      }>(
        `SELECT ext_ref, display_name, mobile FROM auth.person
          WHERE id = $1 AND status = 'active' AND erased_at IS NULL FOR UPDATE`,
        [personId],
      );
      const cur = again.rows[0];
      if (cur === undefined || cur.ext_ref === null)
        throw new DeletionError('deletion_unavailable', HttpStatus.UNPROCESSABLE_ENTITY);
      const open = await this.latest(personId, db);
      if (open !== null && isOpen(open))
        throw new DeletionError('deletion_open', HttpStatus.CONFLICT);
      const firms = await db.query<{ card_code: string; role: Role; last_owner: boolean }>(
        `SELECT f.card_code, m.role,
                (m.role = 'owner' AND NOT EXISTS (
                   SELECT 1 FROM auth.membership o JOIN auth.person op ON op.id = o.person_id
                    WHERE o.firm_id = m.firm_id AND o.role = 'owner' AND o.status = 'active'
                      AND o.person_id <> m.person_id AND op.status = 'active'
                      AND op.erased_at IS NULL)) AS last_owner
           FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
          WHERE m.person_id = $1 AND m.status = 'active' AND f.active
          ORDER BY f.card_code
          LIMIT ${ACCOUNT_DELETION_MAX_FIRMS}`,
        [personId],
      );
      if (firms.rows.length === 0)
        throw new DeletionError('deletion_unavailable', HttpStatus.UNPROCESSABLE_ENTITY);
      const ins = await db.query<Row>(
        `INSERT INTO auth.deletion_request
           (person_id, person_ref, name, mobile_last4, firms, last_owner_of, source, note)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         RETURNING ${COLUMNS}`,
        [
          personId,
          cur.ext_ref,
          cur.display_name.slice(0, 140),
          cur.mobile.slice(-4),
          JSON.stringify(firms.rows.map((f) => ({ cardCode: f.card_code, role: f.role }))),
          firms.rows.filter((f) => f.last_owner).map((f) => f.card_code),
          source,
          note,
        ],
      );
      const row = ins.rows[0]!;
      await db.query(
        `INSERT INTO audit.event (actor_person_id, action, detail) VALUES ($1, 'account_deletion.requested', $2)`,
        [personId, { requestId: row.id, source }],
      );
      await db.query('COMMIT');
      this.log.info({ request: row.id, source }, 'account deletion requested');
      return shape(row);
    } catch (err) {
      await db.query('ROLLBACK').catch(() => undefined);
      // the unique index (one open request per person) is the last word
      if ((err as { code?: string }).code === '23505')
        throw new DeletionError('deletion_open', HttpStatus.CONFLICT);
      throw err;
    } finally {
      db.release();
    }
  }

  /** The person's Cancel: the worker tells Sales Connect (or withdraws it unsent). Idempotent. */
  async cancel(personId: string): Promise<AccountDeletionRequest> {
    const row = await this.latest(personId);
    if (row === null || !isOpen(row))
      throw new DeletionError('deletion_not_open', HttpStatus.CONFLICT);
    if (row.cancel_requested_at === null) {
      const u = await this.infra.authPool.query<Row>(
        `UPDATE auth.deletion_request SET cancel_requested_at = now()
          WHERE id = $1 AND person_id = $2 AND status IN ('requested', 'in_review')
            AND cancel_requested_at IS NULL
        RETURNING ${COLUMNS}`,
        [row.id, personId],
      );
      await this.infra.authPool.query(
        `INSERT INTO audit.event (actor_person_id, action, detail) VALUES ($1, 'account_deletion.cancel_requested', $2)`,
        [personId, { requestId: row.id }],
      );
      return shape(u.rows[0] ?? row);
    }
    return shape(row);
  }

  /** The partner opened a rejection: the in-app notice is read. */
  async seen(personId: string): Promise<void> {
    await this.infra.authPool.query(
      `UPDATE auth.deletion_request SET notice_seen_at = now()
        WHERE person_id = $1 AND status = 'rejected' AND notice_seen_at IS NULL`,
      [personId],
    );
  }
}

const retryAfter = (s: number | null) => (s === null ? undefined : { retryAfterSeconds: s });
