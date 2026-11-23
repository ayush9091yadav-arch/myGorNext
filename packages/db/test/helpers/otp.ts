import { createHash, randomBytes, randomInt } from 'node:crypto';
import type pg from 'pg';

export const sha256 = (b: Buffer | string): Buffer => createHash('sha256').update(b).digest();

/** Timestamp columns that backdate() shifts, per table. */
const TIME_COLUMNS: Record<string, string[]> = {
  'otp.request_log': ['at'],
  'otp.fail_log': ['at'],
  'otp.challenge': ['created_at', 'expires_at'],
  'otp.number_lock': ['locked_until'],
  'otp.burnt_code': ['at'],
  'otp.lock_log': ['at'],
};

/**
 * Simulate history without clock tricks: move a mobile's rows `seconds` into the past.
 * Runs as admin (no runtime role can touch otp.*).
 */
export async function backdate(
  admin: pg.Client,
  table: keyof typeof TIME_COLUMNS,
  mobile: string,
  seconds: number,
): Promise<void> {
  const cols = TIME_COLUMNS[table] ?? [];
  const set = cols.map((c) => `${c} = ${c} - make_interval(secs => $2)`).join(', ');
  await admin.query(`UPDATE ${table} SET ${set} WHERE mobile = $1`, [mobile, seconds]);
}

/** Every otp table at once (request_log, fail_log, challenge, number_lock, burnt_code, lock_log). */
export async function backdateAll(admin: pg.Client, mobile: string, seconds: number) {
  for (const t of Object.keys(TIME_COLUMNS)) await backdate(admin, t, mobile, seconds);
}

export interface RequestOpts {
  ip?: string;
  net?: string;
  binding?: Buffer;
  device?: Buffer | null;
}

export interface Requested {
  outcome: string;
  retry_after_s: number | null;
  binding: Buffer;
}

export interface Verified {
  outcome: string;
  person_id: string | null;
  tries_left: number | null;
}

/** Calls the OTP functions the way the API (portal_auth) and the worker (portal_sync) will. */
export class OtpDriver {
  private n = 0;

  constructor(
    readonly auth: pg.Client,
    readonly sync: pg.Client,
    readonly run: string,
  ) {}

  /** A fresh client key, so tests do not share IP or subnet counters unless they ask to. */
  key(kind: 'ip' | 'net'): string {
    return `${kind}-${this.run}-${++this.n}`;
  }

  async request(mobile: string, o: RequestOpts = {}): Promise<Requested> {
    const binding = o.binding ?? sha256(randomBytes(32));
    const r = await this.auth.query<{ outcome: string; retry_after_s: number | null }>(
      'SELECT * FROM auth.request_otp($1, $2, $3, $4, $5)',
      [mobile, o.ip ?? this.key('ip'), o.net ?? this.key('net'), binding, o.device ?? null],
    );
    const row = r.rows[0];
    if (row === undefined) throw new Error('request_otp returned no row');
    return { ...row, binding };
  }

  async verify(
    mobile: string,
    binding: Buffer,
    code: string,
    device: Buffer | null = null,
  ): Promise<Verified> {
    const r = await this.auth.query<Verified>('SELECT * FROM auth.verify_otp($1, $2, $3, $4)', [
      mobile,
      binding,
      code,
      device,
    ]);
    const row = r.rows[0];
    if (row === undefined) throw new Error('verify_otp returned no row');
    return row;
  }

  /** Claim this mobile's pending send (as the worker) and store a known code. */
  async deliver(mobile: string, code = String(randomInt(10_000_000, 100_000_000))) {
    const claimed = await this.sync.query<{ challenge_id: string; mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    const mine = claimed.rows.find((r) => r.mobile === mobile);
    if (mine === undefined) throw new Error('no pending send for this mobile');
    const ok = await this.sync.query<{ ok: boolean }>('SELECT auth.set_otp_code($1, $2) AS ok', [
      mine.challenge_id,
      code,
    ]);
    if (ok.rows[0]?.ok !== true) throw new Error('set_otp_code refused');
    return { code, challengeId: mine.challenge_id };
  }

  /** request + claim + set_otp_code with a known code. */
  async issue(mobile: string, o: RequestOpts = {}) {
    const req = await this.request(mobile, o);
    if (req.outcome !== 'accepted') throw new Error(`request_otp: ${req.outcome}`);
    const sent = await this.deliver(mobile);
    return { ...sent, binding: req.binding };
  }
}

/** A different 8-digit code from `code`. */
export const wrongCode = (code: string): string =>
  String(((Number(code) - 10_000_000 + 1) % 90_000_000) + 10_000_000);
