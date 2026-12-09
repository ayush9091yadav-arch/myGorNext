import type pg from 'pg';
import type { Logger } from 'pino';
import { type JobWatch, stallLimitMs } from './schedule.js';

/**
 * Push review 09-12 (finding 6): the worker watches itself once a minute.
 *
 * - `worker_job_stalled`: a scheduled job's run has lasted past its limit (3 intervals, 15 minutes
 *   to 2 hours): its loop has stopped, nothing of that job happens until the worker restarts.
 * - `worker_job_failing`: a job has failed every run for at least 15 minutes (5 runs at least; a
 *   daily job, Ruling 549: 2 days in a row).
 * - `notify_queue_stuck`: the notification outbox is late: a message due more than 15 minutes ago
 *   is still pending (detail `stage: send` and its `channel`), or a notice more than 15 minutes
 *   old was never fanned out (`stage: fan_out`). Checked only while that job runs at all.
 *
 * Each is raised at most once a day for the same job (or stage and channel). A worker that is
 * dead cannot tell anyone: infra/monitor/worker-watch.py on the host covers that.
 */
export const QUEUE_STUCK_MINUTES = 15;
const FAILING_MINUTES = 15;
const ALERT_REPEAT_HOURS = 24;
const DAILY_MS = 86_400_000;
const DAILY_FAILING_RUNS = 2;

export interface WorkerWatchDeps {
  /** portal_sync */
  pool: pg.Pool;
  log: Logger;
  watch: JobWatch;
  /** True while the notification outbox job (notify_messages) is scheduled. */
  notifyQueue: boolean;
  now?: () => Date;
}

export interface WatchResult {
  stalled: string[];
  failing: string[];
  queue: { stage: 'send' | 'fan_out'; channel?: string; count: number; minutes: number }[];
}

export class WorkerWatch {
  constructor(private readonly deps: WorkerWatchDeps) {}

  async runOnce(): Promise<WatchResult> {
    const now = (this.deps.now ?? (() => new Date()))();
    const out: WatchResult = { stalled: [], failing: [], queue: [] };
    for (const s of this.deps.watch.stalled(now.getTime())) {
      if (s.name === 'worker_watch') continue;
      out.stalled.push(s.name);
      const minutes = Math.floor((now.getTime() - (s.runningSince ?? now.getTime())) / 60_000);
      this.deps.log.error(
        { job: s.name, minutes, limitMinutes: stallLimitMs(s.intervalMs) / 60_000 },
        'job stalled: its run has not ended',
      );
      await this.alert(now, 'worker_job_stalled', { job: s.name }, { minutes });
    }
    for (const s of this.deps.watch.all()) {
      // Ruling 549: a daily job (purges, digest) after 2 failed days, not 5.
      const runs =
        s.intervalMs >= DAILY_MS
          ? DAILY_FAILING_RUNS
          : Math.max(5, Math.ceil((FAILING_MINUTES * 60_000) / s.intervalMs));
      if (s.failuresInRow < runs) continue;
      out.failing.push(s.name);
      await this.alert(now, 'worker_job_failing', { job: s.name }, { count: s.failuresInRow });
    }
    if (this.deps.notifyQueue) {
      const send = await this.deps.pool.query<{ channel: string; n: number; minutes: number }>(
        `SELECT channel, count(*)::int AS n,
                floor(extract(epoch FROM $1::timestamptz - min(next_at)) / 60)::int AS minutes
           FROM core.notify_message
          WHERE state = 'pending' AND next_at < $1::timestamptz - make_interval(mins => $2)
          GROUP BY channel ORDER BY channel`,
        [now, QUEUE_STUCK_MINUTES],
      );
      for (const r of send.rows) {
        out.queue.push({ stage: 'send', channel: r.channel, count: r.n, minutes: r.minutes });
        await this.alert(
          now,
          'notify_queue_stuck',
          { stage: 'send', channel: r.channel },
          { count: r.n, minutes: r.minutes },
        );
      }
      const fan = await this.deps.pool.query<{ n: number; minutes: number | null }>(
        `SELECT count(*)::int AS n,
                floor(extract(epoch FROM $1::timestamptz - min(created_at)) / 60)::int AS minutes
           FROM dealer.notification
          WHERE NOT fanned_out AND created_at < $1::timestamptz - make_interval(mins => $2)`,
        [now, QUEUE_STUCK_MINUTES],
      );
      const f = fan.rows[0];
      if (f !== undefined && f.n > 0) {
        out.queue.push({ stage: 'fan_out', count: f.n, minutes: f.minutes ?? 0 });
        await this.alert(
          now,
          'notify_queue_stuck',
          { stage: 'fan_out' },
          { count: f.n, minutes: f.minutes ?? 0 },
        );
      }
      if (out.queue.length > 0)
        this.deps.log.error({ job: 'worker_watch', queue: out.queue }, 'notification queue late');
    }
    return out;
  }

  /** At most once a day per code and key (job, or stage and channel); fixed words and counts. */
  private async alert(
    now: Date,
    code: string,
    key: Record<string, string>,
    extra: Record<string, number>,
  ): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2::text, $3::jsonb || $4::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND detail @> $3::jsonb
             AND at > $1::timestamptz - make_interval(hours => $5))`,
      [now, code, JSON.stringify(key), JSON.stringify(extra), ALERT_REPEAT_HOURS],
    );
  }
}
