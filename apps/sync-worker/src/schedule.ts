import type { Logger } from 'pino';

const IST_OFFSET_MS = 330 * 60_000; // India has no daylight saving
const DAY_MS = 86_400_000;

/** Milliseconds from `nowMs` to the next `hour:minute` IST (a full day when it is that time now). */
export function msUntilIst(hour: number, minute: number, nowMs: number): number {
  const ist = nowMs + IST_OFFSET_MS;
  const target = Math.floor(ist / DAY_MS) * DAY_MS + (hour * 60 + minute) * 60_000;
  const next = target > ist ? target : target + DAY_MS;
  return next - ist;
}

export interface Stoppable {
  stop(): void;
}

// ---------------------------------------------------------------- readable failure causes

/** Postgres SQLSTATE codes seen in a job failure, in words. */
const PG_CODES: Readonly<Record<string, string>> = {
  '08000': 'database connection error',
  '08003': 'database connection does not exist',
  '08006': 'database connection failure',
  '23502': 'a required value is missing',
  '23503': 'a referenced row is missing',
  '23505': 'duplicate key',
  '23514': 'check constraint refused the row',
  '22P02': 'invalid input syntax',
  '22001': 'value too long',
  '40001': 'serialization failure, retried next run',
  '40P01': 'deadlock, retried next run',
  '42P01': 'table missing (migration not run?)',
  '42703': 'column missing (migration not run?)',
  '42501': 'permission denied (grants)',
  '53300': 'too many database connections',
  '55P03': 'lock not available',
  '57014': 'statement timeout or cancelled',
  '57P01': 'database shut down (restart)',
  '57P02': 'database crash shutdown',
  '57P03': 'database is starting up',
};
/** Node system error codes, in words. */
const SYS_CODES: Readonly<Record<string, string>> = {
  ECONNREFUSED: 'connection refused',
  ECONNRESET: 'connection reset',
  ETIMEDOUT: 'connection timed out',
  ENOTFOUND: 'host not found (DNS)',
  EAI_AGAIN: 'DNS lookup failed, try again',
  EHOSTUNREACH: 'host unreachable',
  ENETUNREACH: 'network unreachable',
  EPIPE: 'connection closed while writing',
  ECONNABORTED: 'connection aborted',
};

const CAUSE_MAX = 160;

/**
 * An error message with every value that could be personal data or a secret taken out: quoted
 * text, URLs (they may carry a password), e-mail addresses, digit runs of 4 or more (mobiles,
 * amounts, ids), and long token-like words. What stays are the library's own words, e.g.
 * "Connection terminated unexpectedly" or "timeout exceeded when trying to connect".
 */
export function scrubMessage(msg: string): string {
  return (
    msg
      .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
      .replace(/\S+@\S+/g, '<email>')
      .replace(/[A-Za-z0-9_+/=.:-]{24,}/g, '<redacted>')
      .replace(/\d{4,}/g, '<n>')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, CAUSE_MAX)
  );
}

/**
 * Push review 09-12 (finding 6): what a failed job logs, readable and never a secret. `reason` is
 * the error class (as before, so existing greps keep working); `cause` says what went wrong in
 * fixed words for a known Postgres or network code, else the scrubbed message; `errno` is the
 * SQLSTATE or system code (not named `code`: the logger redacts every key ending in "code"); `table` / `constraint` name the Postgres object (schema names, never
 * values). A Postgres error's detail, hint, where and query are never read (they quote values).
 */
export function failureCause(err: unknown): {
  reason: string;
  cause: string;
  errno?: string;
  table?: string;
  constraint?: string;
} {
  if (!(err instanceof Error)) return { reason: 'unknown', cause: 'a non-error value was thrown' };
  const e = err as Error & {
    code?: unknown;
    syscall?: unknown;
    table?: unknown;
    constraint?: unknown;
    cause?: unknown;
  };
  const reason = err.constructor.name;
  const code = typeof e.code === 'string' && /^[A-Z0-9_]{2,32}$/.test(e.code) ? e.code : undefined;
  const ident = (v: unknown) =>
    typeof v === 'string' && /^[a-z_][a-z0-9_]{0,62}$/.test(v) ? v : undefined;
  const table = ident(e.table);
  const constraint = ident(e.constraint);
  let cause =
    (code !== undefined ? (PG_CODES[code] ?? SYS_CODES[code]) : undefined) ??
    scrubMessage(err.message);
  if (cause === '' && e.cause instanceof Error) cause = failureCause(e.cause).cause;
  if (cause === '') cause = 'no message';
  return {
    reason,
    cause,
    ...(code !== undefined && { errno: code }),
    ...(table !== undefined && { table }),
    ...(constraint !== undefined && { constraint }),
  };
}

// ---------------------------------------------------------------- job watch

/** What the watch knows about one scheduled job. */
export interface JobState {
  name: string;
  intervalMs: number;
  /** When the run in progress started; null while idle. */
  runningSince: number | null;
  /** When the last run ended (ok or failed); null before the first. */
  lastEnd: number | null;
  /** Failures in a row (0 after a good run). */
  failuresInRow: number;
}

/**
 * Push review 09-12 (finding 6): every `every()` job reports here, so the worker can tell (and
 * raise an alert, and fail its health check) when a loop has stopped: a run that never ends
 * holds the job, because `every` never starts a second run beside it.
 */
export class JobWatch {
  private readonly jobs = new Map<string, JobState>();

  constructor(private readonly clock: () => number = Date.now) {}

  register(name: string, intervalMs: number): JobState {
    const s: JobState = {
      name,
      intervalMs,
      runningSince: null,
      lastEnd: null,
      failuresInRow: 0,
    };
    this.jobs.set(name, s);
    return s;
  }

  started(s: JobState): void {
    s.runningSince = this.clock();
  }

  ended(s: JobState, ok: boolean): void {
    s.runningSince = null;
    s.lastEnd = this.clock();
    s.failuresInRow = ok ? 0 : s.failuresInRow + 1;
  }

  /** A run is stalled when it has lasted longer than the job's limit (see stallLimitMs). */
  stalled(now = this.clock()): JobState[] {
    return [...this.jobs.values()].filter(
      (s) => s.runningSince !== null && now - s.runningSince > stallLimitMs(s.intervalMs),
    );
  }

  all(): JobState[] {
    return [...this.jobs.values()];
  }
}

/**
 * How long one run may take before it counts as stuck: 3 intervals, at least 15 minutes and at
 * most 2 hours (a 30-second job: 15 minutes; the 15-minute account sync: 45 minutes; a 6-hour
 * job: 2 hours).
 */
export const stallLimitMs = (intervalMs: number): number =>
  Math.min(2 * 3_600_000, Math.max(15 * 60_000, 3 * intervalMs));

/** The process-wide watch the worker's jobs report to (main.ts reads it). */
export const jobWatch = new JobWatch();

/**
 * Runs `job` every day at `hour:minute` IST. A failure is logged; the next day runs anyway.
 * Ruling 549 (worker review finding 12): the job reports to the watch like an `every` job, with
 * a one-day interval: a run that has not ended after 2 hours is stalled, and 2 failed days in a
 * row raise `worker_job_failing` (WorkerWatch).
 */
export function dailyAtIst(
  name: string,
  hour: number,
  minute: number,
  job: () => Promise<unknown>,
  log: Logger,
  watch: JobWatch = jobWatch,
): Stoppable {
  let timer: NodeJS.Timeout | undefined;
  const state = watch.register(name, DAY_MS);
  const arm = () => {
    timer = setTimeout(
      () => {
        watch.started(state);
        job()
          .then(() => {
            watch.ended(state, true);
            log.info({ job: name }, 'daily job done');
          })
          .catch((err: unknown) => {
            watch.ended(state, false);
            log.warn({ job: name, ...failureCause(err) }, 'daily job failed');
          })
          .finally(arm);
      },
      msUntilIst(hour, minute, Date.now()),
    );
  };
  arm();
  return { stop: () => clearTimeout(timer) };
}

/**
 * Ruling 549 (worker review finding 2): one job made of several steps (the catalogue run, then
 * the bestseller rerank, offers, letters and pickup). Every step runs whatever the others did;
 * each failure is logged under the step's own name; then, if any step failed, the run fails
 * (StepsFailed names the steps), so `every` counts it and the job watch can raise
 * `worker_job_failing`. Resolves with the first step's result.
 */
export class StepsFailed extends Error {
  constructor(readonly steps: string[]) {
    super(`steps failed: ${steps.join(', ')}`);
  }
}

export async function runSteps(
  steps: readonly { name: string; run: () => Promise<unknown> }[],
  log: Logger,
): Promise<unknown> {
  const failed: string[] = [];
  let first: unknown = null;
  for (const [i, s] of steps.entries()) {
    try {
      const out = await s.run();
      if (i === 0) first = out;
    } catch (err) {
      failed.push(s.name);
      log.warn({ job: s.name, ...failureCause(err) }, 'job failed');
    }
  }
  if (failed.length > 0) throw new StepsFailed(failed);
  return first;
}

/** Runs `job` every `ms`, never two at once. A failure is logged and the next tick runs. */
export function every(
  name: string,
  ms: number,
  job: () => Promise<unknown>,
  log: Logger,
  watch: JobWatch = jobWatch,
): Stoppable & { idle(): Promise<void> } {
  let running: Promise<void> | null = null;
  const state = watch.register(name, ms);
  const tick = () => {
    if (running) return;
    watch.started(state);
    running = job()
      .then(() => watch.ended(state, true))
      .catch((err: unknown) => {
        watch.ended(state, false);
        log.warn({ job: name, ...failureCause(err) }, 'job failed');
      })
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, ms);
  return {
    stop: () => clearInterval(timer),
    idle: async () => {
      await running;
    },
  };
}
