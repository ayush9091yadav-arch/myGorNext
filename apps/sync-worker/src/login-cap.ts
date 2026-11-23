import type pg from 'pg';
import type { Logger } from 'pino';

/**
 * Ruling 391: writes the global daily cap of real login codes (OTP_GLOBAL_DAILY_CAP) into
 * auth.login_control.otp_daily_cap, which auth.request_otp reads. A change is audited
 * (`login.otp_daily_cap`, old and new value) and logged; the same value changes nothing.
 * Returns the value that was there before.
 */
export async function applyOtpDailyCap(
  pool: Pick<pg.Pool, 'query'>,
  cap: number,
  log: Pick<Logger, 'warn'>,
): Promise<number> {
  if (!Number.isInteger(cap) || cap < 1)
    throw new Error('OTP daily cap must be a positive integer');
  const r = await pool.query<{ was: number }>(
    `WITH old AS (SELECT otp_daily_cap AS was FROM auth.login_control WHERE id = 1 FOR UPDATE),
          upd AS (UPDATE auth.login_control SET otp_daily_cap = $1
                   WHERE id = 1 AND otp_daily_cap IS DISTINCT FROM $1 RETURNING 1),
          aud AS (INSERT INTO audit.event (at, action, detail)
                  SELECT now(), 'login.otp_daily_cap', jsonb_build_object('was', old.was, 'now', $1::int)
                    FROM old WHERE old.was IS DISTINCT FROM $1)
     SELECT was FROM old`,
    [cap],
  );
  const was = r.rows[0]?.was ?? cap;
  if (was !== cap) log.warn({ was, now: cap }, 'OTP global daily cap changed');
  return was;
}
