import { istToday } from '@mygronext/shared';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK, Infra } from '../infra.js';

/** PDF downloads (documents and the ledger statement) per person per UTC clock hour (hh:30 IST). */
export const DOWNLOADS_PER_PERSON_HOUR = 60;
/** PDF downloads per firm per IST day. */
export const DOWNLOADS_PER_FIRM_DAY = 300;

const HOUR_MS = 3_600_000;

/** The Redis counters of one download: `dl:p:<person>:<hour>` and `dl:f:<firm>:<day>`. */
export function downloadKeys(
  personId: string,
  firmId: string,
  now: number,
): { person: string; firm: string; personTtl: number; firmTtl: number } {
  const hour = Math.floor(now / HOUR_MS);
  return {
    person: `dl:p:${personId}:${hour}`,
    firm: `dl:f:${firmId}:${istToday(new Date(now))}`,
    // the bucket's own end plus a margin; the key name already pins the window
    personTtl: Math.ceil(((hour + 1) * HOUR_MS - now) / 1000) + 60,
    firmTtl: 25 * 3600,
  };
}

/*
 * Both counters are checked first and raised only when both are under their limit, in one
 * Lua script (atomic): a refused attempt never uses up the firm's budget, so one person
 * hammering the button cannot lock the rest of the firm out for the day.
 * Returns 0 when allowed, else the refusing key's remaining ttl in ms (at least 1).
 */
const TAKE = `
local p = tonumber(redis.call('GET', KEYS[1]) or '0')
local f = tonumber(redis.call('GET', KEYS[2]) or '0')
if p >= tonumber(ARGV[1]) then return math.max(redis.call('PTTL', KEYS[1]), 1) end
if f >= tonumber(ARGV[2]) then return math.max(redis.call('PTTL', KEYS[2]), 1) end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], ARGV[4]) end
return 0
`;

/** Download budget and audit for partner PDFs (documents, ledger statement). */
@Injectable()
export class DownloadLimit {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Counts one download, or throws 429 rate_limited (60 per person per hour, 300 per firm per day). */
  async take(personId: string, firmId: string): Promise<void> {
    const k = downloadKeys(personId, firmId, this.clock.now());
    const wait = Number(
      await this.infra.redis.eval(
        TAKE,
        2,
        k.person,
        k.firm,
        DOWNLOADS_PER_PERSON_HOUR,
        DOWNLOADS_PER_FIRM_DAY,
        k.personTtl,
        k.firmTtl,
      ),
    );
    if (wait > 0)
      throw new HttpException(
        {
          code: 'rate_limited',
          message: 'Download limit reached, try again later',
          details: { retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /** audit.event with ids and dates only (never a document number or amount). */
  async audit(
    s: SessionData,
    action: 'document.pdf' | 'ledger.pdf',
    detail: Record<string, string>,
    requestId: string,
  ): Promise<void> {
    await this.infra.authPool.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [s.personId, s.firmId, action, { ...detail, sessionDeviceId: s.deviceId }, requestId],
    );
  }
}
