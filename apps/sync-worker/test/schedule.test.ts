import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { JobWatch, every, failureCause, msUntilIst, stallLimitMs } from '../src/schedule.js';

const MIN = 60_000;

describe('msUntilIst', () => {
  it('purge runs at 03:00 IST, which is 21:30 UTC the day before', () => {
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:00:00Z'))).toBe(30 * MIN);
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:30:00Z'))).toBe(24 * 60 * MIN);
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:31:00Z'))).toBe(24 * 60 * MIN - MIN);
  });

  it('08:00 IST from 12:00 IST is 20 hours away', () => {
    expect(msUntilIst(8, 0, Date.parse('2026-11-18T06:30:00Z'))).toBe(20 * 60 * MIN);
  });
});

// Push review 09-12 (finding 6): a failed job logs a readable cause, never a secret.
describe('failureCause', () => {
  it('a Postgres error gives its code in words and the table, never the detail or a value', () => {
    const e = Object.assign(new Error('duplicate key value violates unique constraint "x"'), {
      code: '23505',
      table: 'notify_message',
      constraint: 'notify_message_pkey',
      detail: 'Key (mobile)=(+919876543210) already exists.',
    });
    const c = failureCause(e);
    expect(c).toEqual({
      reason: 'Error',
      cause: 'duplicate key',
      errno: '23505',
      table: 'notify_message',
      constraint: 'notify_message_pkey',
    });
    expect(JSON.stringify(c)).not.toContain('9876543210');
  });

  it('a network error gives its system code in words', () => {
    const e = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {
      code: 'ECONNREFUSED',
    });
    expect(failureCause(e)).toMatchObject({ cause: 'connection refused', errno: 'ECONNREFUSED' });
  });

  it("a library's own words stay; quoted text, URLs, e-mails, numbers and tokens go", () => {
    expect(failureCause(new Error('Connection terminated unexpectedly')).cause).toBe(
      'Connection terminated unexpectedly',
    );
    const c = failureCause(
      new TypeError(
        'bad "+919876543210" at postgres://u:hunter2@db:5432/x for a@b.in with ya29.c0AfH6SMBxxxxxxxxxxxxxxxxxxxxxxx and 98765',
      ),
    );
    expect(c.reason).toBe('TypeError');
    for (const s of ['9876543210', 'hunter2', 'a@b.in', 'ya29', '98765'])
      expect(c.cause).not.toContain(s);
    expect(c.cause.length).toBeLessThanOrEqual(160);
  });

  it('an unusual code is kept only when it looks like one; a non-Error is named', () => {
    const e = Object.assign(new Error('x'), { code: 'token=abc def' });
    expect(failureCause(e).errno).toBeUndefined();
    expect(failureCause('boom')).toEqual({
      reason: 'unknown',
      cause: 'a non-error value was thrown',
    });
  });

  it('logged through the worker logger, the cause survives and nothing is redacted away', async () => {
    const lines: string[] = [];
    const log = createLogger({ write: (s: string) => void lines.push(s) });
    const e = Object.assign(new Error('terminating connection due to administrator command'), {
      code: '57P01',
    });
    const job = every('t_job', 5, () => Promise.reject(e), log, new JobWatch());
    await new Promise((r) => setTimeout(r, 30));
    job.stop();
    await job.idle();
    const line = JSON.parse(lines.find((l) => l.includes('job failed')) ?? '{}') as Record<
      string,
      unknown
    >;
    expect(line).toMatchObject({
      job: 't_job',
      reason: 'Error',
      cause: 'database shut down (restart)',
      errno: '57P01',
    });
  });
});

describe('JobWatch', () => {
  it('a run past its limit is stalled; a finished one is not; failures in a row are counted', async () => {
    let t = 0;
    const w = new JobWatch(() => t);
    const a = w.register('fast', 30_000);
    const b = w.register('slow', 15 * MIN);
    w.started(a);
    w.started(b);
    t = 15 * MIN; // exactly the limit of a 30-second job: not yet
    expect(w.stalled().map((s) => s.name)).toEqual([]);
    t = 15 * MIN + 1;
    expect(w.stalled().map((s) => s.name)).toEqual(['fast']);
    w.ended(a, false);
    w.ended(b, false);
    expect(w.stalled()).toEqual([]);
    expect(a.failuresInRow).toBe(1);
    w.started(a);
    w.ended(a, true);
    expect(a.failuresInRow).toBe(0);
    expect(stallLimitMs(15 * MIN)).toBe(45 * MIN);
    expect(stallLimitMs(6 * 60 * MIN)).toBe(120 * MIN);
  });

  it('every() reports to the watch: a run that never ends shows as running', async () => {
    const w = new JobWatch();
    const log = createLogger({ write: () => undefined });
    const job = every('hang', 5, () => new Promise(() => undefined), log, w);
    await new Promise((r) => setTimeout(r, 20));
    job.stop();
    const s = w.all().find((x) => x.name === 'hang');
    expect(s?.runningSince).not.toBeNull();
    expect(s?.lastEnd).toBeNull();
  });
});
