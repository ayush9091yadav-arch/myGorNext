import type pg from 'pg';
import type { Logger } from 'pino';

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Counts older than this are deleted. */
const KEEP_DAYS = 3;

export const NO_OUTSIDE_TRAFFIC = 'no_outside_traffic';
export const OUTSIDE_TRAFFIC_RESTORED = 'outside_traffic_restored';

export interface OutsideTrafficConfig {
  /** Window, in minutes, in which zero outside requests raises the alert. */
  windowMinutes: number;
  /** Business hours in IST: from `startHour` (inclusive) to `endHour` (exclusive). */
  startHour: number;
  endHour: number;
}

/**
 * Incident 07-12-2026: for two hours no request from the internet reached the server while every
 * internal check stayed green. The API counts requests from outside the office network per minute
 * (audit.outside_traffic); this job, every 5 minutes, raises ONE severity 1 alert
 * `no_outside_traffic` when, inside business hours, the last `windowMinutes` hold none although
 * there was traffic earlier the same IST day (so quiet days and early mornings stay silent). It
 * stays quiet until traffic returns, then records `outside_traffic_restored`, so the audit log
 * holds the start and the end of the outage. State lives in audit.alert itself: the latest of the
 * two codes decides whether an outage is open.
 */
export class OutsideTrafficWatch {
  constructor(
    private readonly deps: { pool: pg.Pool; log: Logger; config: OutsideTrafficConfig },
  ) {}

  /** Returns what it did, for the log and the tests. */
  async runOnce(now: Date): Promise<'alerted' | 'restored' | 'none'> {
    const { pool, config } = this.deps;
    const nowMs = now.getTime();
    const windowStart = new Date(
      Math.floor(nowMs / MINUTE_MS) * MINUTE_MS - config.windowMinutes * MINUTE_MS,
    );
    const istMidnight = new Date(
      Math.floor((nowMs + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS,
    );

    await pool.query(`DELETE FROM audit.outside_traffic WHERE minute < $1::timestamptz`, [
      new Date(nowMs - KEEP_DAYS * DAY_MS),
    ]);

    const { rows: stat } = await pool.query<{ recent: string; last_seen: Date | null }>(
      `SELECT coalesce(sum(n) FILTER (WHERE minute >= $1), 0) AS recent,
              max(minute) AS last_seen
         FROM audit.outside_traffic WHERE minute >= $2`,
      [windowStart, new Date(nowMs - KEEP_DAYS * DAY_MS)],
    );
    const recent = Number(stat[0]?.recent ?? 0);
    const lastSeen = stat[0]?.last_seen ?? null;

    const { rows: open } = await pool.query<{
      id: string;
      code: string;
      detail: { lastSeenAt?: string };
    }>(
      `SELECT id, code, detail FROM audit.alert
        WHERE code IN ($1, $2) ORDER BY id DESC LIMIT 1`,
      [NO_OUTSIDE_TRAFFIC, OUTSIDE_TRAFFIC_RESTORED],
    );
    const latest = open[0];
    const outageOpen = latest?.code === NO_OUTSIDE_TRAFFIC;

    if (recent > 0) {
      if (!outageOpen || latest === undefined) return 'none';
      const from = latest.detail.lastSeenAt ?? null;
      const { rows: back } = await pool.query<{ first: Date | null }>(
        `SELECT min(minute) AS first FROM audit.outside_traffic
          WHERE n > 0 AND minute > coalesce($1::timestamptz, '-infinity')`,
        [from],
      );
      const first = back[0]?.first ?? now;
      const downMinutes =
        from === null ? null : Math.round((first.getTime() - new Date(from).getTime()) / MINUTE_MS);
      await pool.query(
        `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 2, $2, $3::jsonb)`,
        [
          now,
          OUTSIDE_TRAFFIC_RESTORED,
          JSON.stringify({
            alertId: latest.id,
            outageFrom: from,
            outageTo: first.toISOString(),
            downMinutes,
          }),
        ],
      );
      this.deps.log.info({ alertId: latest.id, downMinutes }, 'outside traffic is back');
      return 'restored';
    }

    if (outageOpen) return 'none';
    const hour = new Date(nowMs + IST_OFFSET_MS).getUTCHours();
    if (hour < config.startHour || hour >= config.endHour) return 'none';
    // Quiet days: no outside request yet today means nothing to compare with.
    if (lastSeen === null || lastSeen < istMidnight) return 'none';

    await pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 1, $2, $3::jsonb)`,
      [
        now,
        NO_OUTSIDE_TRAFFIC,
        JSON.stringify({ windowMinutes: config.windowMinutes, lastSeenAt: lastSeen.toISOString() }),
      ],
    );
    this.deps.log.error(
      { windowMinutes: config.windowMinutes, lastSeenAt: lastSeen.toISOString() },
      'no outside traffic reached the API',
    );
    return 'alerted';
  }
}
