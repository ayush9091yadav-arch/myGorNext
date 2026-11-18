import { Inject, Injectable } from '@nestjs/common';
import { Infra } from '../infra.js';

/** Requests allowed per session per window (global constraints). */
export const SESSION_RATE_LIMIT = 120;
const WINDOW_SECONDS = 60;

/**
 * Per-session request budget over a fixed 60 s window (not sliding): a Redis counter that
 * starts with a 60 s expiry on the first request of the window. Worst case ~240 requests
 * across a window boundary; the edge's per-IP limit still applies. Keyed by sha256(sid), never the raw sid.
 */
@Injectable()
export class SessionRate {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async hit(sidHash: string): Promise<{ ok: boolean; retryAfterSeconds: number }> {
    const key = `rate:sess:${sidHash}`;
    const res = await this.infra.redis
      .multi()
      .set(key, '0', 'EX', WINDOW_SECONDS, 'NX')
      .incr(key)
      .pttl(key)
      .exec();
    if (res === null) throw new Error('redis transaction aborted');
    for (const [err] of res) if (err) throw err;
    const count = Number(res[1]?.[1]);
    const pttl = Number(res[2]?.[1]);
    if (count <= SESSION_RATE_LIMIT) return { ok: true, retryAfterSeconds: 0 };
    const wait = pttl > 0 ? Math.ceil(pttl / 1000) : WINDOW_SECONDS;
    return { ok: false, retryAfterSeconds: Math.min(Math.max(wait, 1), WINDOW_SECONDS) };
  }
}
