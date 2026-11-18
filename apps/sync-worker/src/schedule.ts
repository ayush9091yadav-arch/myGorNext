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

/** Runs `job` every day at `hour:minute` IST. A failure is logged; the next day runs anyway. */
export function dailyAtIst(
  name: string,
  hour: number,
  minute: number,
  job: () => Promise<unknown>,
  log: Logger,
): Stoppable {
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    timer = setTimeout(
      () => {
        job()
          .then(() => log.info({ job: name }, 'daily job done'))
          .catch((err: unknown) =>
            log.warn(
              { job: name, reason: err instanceof Error ? err.constructor.name : 'unknown' },
              'daily job failed',
            ),
          )
          .finally(arm);
      },
      msUntilIst(hour, minute, Date.now()),
    );
  };
  arm();
  return { stop: () => clearTimeout(timer) };
}

/** Runs `job` every `ms`, never two at once. A failure is logged and the next tick runs. */
export function every(
  name: string,
  ms: number,
  job: () => Promise<unknown>,
  log: Logger,
): Stoppable & { idle(): Promise<void> } {
  let running: Promise<void> | null = null;
  const tick = () => {
    if (running) return;
    running = job()
      .then(() => undefined)
      .catch((err: unknown) => {
        log.warn(
          { job: name, reason: err instanceof Error ? err.constructor.name : 'unknown' },
          'job failed',
        );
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
