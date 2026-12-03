import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra } from '../infra.js';
import { reviewCodeMatches } from './review-code.js';

/**
 * Ruling 525 (owner 03-12-2026): the app store reviewer's sign-in. Active for ONE number only,
 * and only while all of these hold: REVIEW_LOGIN_PHONE and REVIEW_LOGIN_CODE_HASH are set, and
 * auth.review_login_open says the Sales Connect switch is on, its until date is today or later
 * (IST), the stored feed is under 30 minutes old, and the number's person is in demo firms only.
 * Any other number never reaches the database check, so it is unaffected. Never logs anything.
 */
@Injectable()
export class ReviewLogin {
  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(Infra) private readonly infra: Infra,
  ) {}

  /** True when `e164` is the reviewer's number and the gate is open right now. */
  async activeFor(e164: string): Promise<boolean> {
    const r = this.cfg.reviewLogin;
    if (r === undefined || e164 !== r.phone) return false;
    return this.gateOpen(r.phone);
  }

  /** The gate for the configured number (a review session checks it on every request). */
  async open(): Promise<boolean> {
    const r = this.cfg.reviewLogin;
    return r === undefined ? false : this.gateOpen(r.phone);
  }

  private async gateOpen(phone: string): Promise<boolean> {
    const q = await this.infra.authPool.query<{ ok: boolean }>(
      'SELECT auth.review_login_open($1) AS ok',
      [phone],
    );
    return q.rows[0]?.ok === true;
  }

  /** request_otp's limits and outcomes, with nothing sent; 'closed' when the gate shut meanwhile. */
  async request(
    e164: string,
    ipKey: string,
    netKey: string,
    binding: Buffer,
    deviceHash: Buffer | null,
  ): Promise<{ outcome: string; retry_after_s: number | null } | undefined> {
    const r = await this.infra.authPool.query<{ outcome: string; retry_after_s: number | null }>(
      'SELECT outcome, retry_after_s FROM auth.request_review_otp($1, $2, $3, $4, $5)',
      [e164, ipKey, netKey, binding, deviceHash],
    );
    return r.rows[0];
  }

  /**
   * When `code` is the fixed code, sets it on this flow's challenge so verify_otp_login accepts
   * it. A wrong code arms nothing: verify_otp_login then counts it as any wrong guess.
   */
  async armIfMatches(e164: string, binding: Buffer, code: string): Promise<void> {
    const r = this.cfg.reviewLogin;
    if (r === undefined || e164 !== r.phone) return;
    if (!(await reviewCodeMatches(code, r.codeHash))) return;
    await this.infra.authPool.query('SELECT auth.arm_review_challenge($1, $2, $3)', [
      e164,
      binding,
      code,
    ]);
  }
}
