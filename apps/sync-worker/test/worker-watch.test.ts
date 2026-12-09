import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { JobWatch } from '../src/schedule.js';
import { WorkerWatch } from '../src/worker-watch.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Push review 09-12 (finding 6): the worker raises an alert when a job loop stops, when a job
// keeps failing, and when the notification queue is late. Synthetic data, fixed clock.
const NOW = new Date('2026-12-09T06:00:00.000Z');
const MIN = 60_000;

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let seed: Seeder;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_watch');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  seed = new Seeder(sync);
});
afterAll(async () => {
  await seed.close();
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE core.notify_message, dealer.notification, audit.alert CASCADE');
});

const alerts = async () =>
  (
    await admin.query<{ code: string; detail: Record<string, unknown> }>(
      'SELECT code, detail FROM audit.alert ORDER BY id',
    )
  ).rows;

async function notice(firm: string, createdAt: Date, fanned: boolean): Promise<string> {
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date,
                                      created_at, fanned_out)
     VALUES ($1, 'invoice', $2, 'IN', '12345', '2026-12-09', $3, $4) RETURNING id`,
    [firm, `invoice:${Math.random().toString(36).slice(2, 10)}`, createdAt, fanned],
  );
  return r.rows[0]!.id;
}
async function pending(firm: string, person: string, nextAt: Date, channel = 'push') {
  const n = await notice(firm, nextAt, true);
  await sync.query(
    `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing,
                                      next_at, created_at)
     VALUES ($1, $2, $3, $4, false, $5, $5)`,
    [n, firm, person, channel, nextAt],
  );
}

describe('WorkerWatch', () => {
  it('a job whose run never ended raises worker_job_stalled once a day; a finished job does not', async () => {
    let t = NOW.getTime() - 20 * MIN;
    const jobs = new JobWatch(() => t);
    const stuck = jobs.register('notify_messages', 30_000);
    const fine = jobs.register('alerts', 10_000);
    jobs.started(stuck);
    jobs.started(fine);
    jobs.ended(fine, true);
    t = NOW.getTime();
    const w = new WorkerWatch({ pool: sync, log, watch: jobs, notifyQueue: false, now: () => NOW });
    expect((await w.runOnce()).stalled).toEqual(['notify_messages']);
    await w.runOnce();
    const a = await alerts();
    expect(a).toEqual([
      { code: 'worker_job_stalled', detail: { job: 'notify_messages', minutes: 20 } },
    ]);
    expect(lines.some((l) => l.includes('job stalled'))).toBe(true);
  });

  it('a job failing for 15 minutes raises worker_job_failing; fewer failures do not', async () => {
    const jobs = new JobWatch(() => NOW.getTime());
    const hb = jobs.register('push_heartbeat', 60_000);
    const w = new WorkerWatch({ pool: sync, log, watch: jobs, notifyQueue: false, now: () => NOW });
    for (let i = 0; i < 14; i++) jobs.ended(hb, false);
    expect((await w.runOnce()).failing).toEqual([]);
    jobs.ended(hb, false);
    expect((await w.runOnce()).failing).toEqual(['push_heartbeat']);
    expect(await alerts()).toEqual([
      { code: 'worker_job_failing', detail: { job: 'push_heartbeat', count: 15 } },
    ]);
  });

  it('a message due more than 15 minutes ago, or a notice never fanned out, raises notify_queue_stuck', async () => {
    const firm = await seed.firm();
    const p = await seed.person({});
    await seed.membership(p.id, firm, 'owner');
    // due 14 minutes ago (a normal wait), and a notice just made: nothing yet
    await pending(firm, p.id, new Date(NOW.getTime() - 14 * MIN));
    await notice(firm, new Date(NOW.getTime() - 2 * MIN), false);
    const w = new WorkerWatch({
      pool: sync,
      log,
      watch: new JobWatch(),
      notifyQueue: true,
      now: () => NOW,
    });
    expect((await w.runOnce()).queue).toEqual([]);
    // now one due 40 minutes ago (held behind a stopped queue) and a notice 30 minutes unfanned
    await pending(firm, p.id, new Date(NOW.getTime() - 40 * MIN));
    await notice(firm, new Date(NOW.getTime() - 30 * MIN), false);
    const r = await w.runOnce();
    expect(r.queue).toEqual([
      { stage: 'send', channel: 'push', count: 1, minutes: 40 },
      { stage: 'fan_out', count: 1, minutes: 30 },
    ]);
    await w.runOnce(); // once a day each
    expect(await alerts()).toEqual([
      {
        code: 'notify_queue_stuck',
        detail: { stage: 'send', channel: 'push', count: 1, minutes: 40 },
      },
      { code: 'notify_queue_stuck', detail: { stage: 'fan_out', count: 1, minutes: 30 } },
    ]);
  });

  it('a held message (quiet hours move next_at ahead) is not late; with the queue off nothing is read', async () => {
    const firm = await seed.firm();
    const p = await seed.person({});
    await seed.membership(p.id, firm, 'owner');
    await pending(firm, p.id, new Date(NOW.getTime() + 8 * 60 * MIN));
    await notice(firm, new Date(NOW.getTime() - 60 * MIN), false);
    const on = new WorkerWatch({
      pool: sync,
      log,
      watch: new JobWatch(),
      notifyQueue: true,
      now: () => NOW,
    });
    expect((await on.runOnce()).queue).toEqual([{ stage: 'fan_out', count: 1, minutes: 60 }]);
    await admin.query('TRUNCATE audit.alert');
    const off = new WorkerWatch({
      pool: sync,
      log,
      watch: new JobWatch(),
      notifyQueue: false,
      now: () => NOW,
    });
    expect((await off.runOnce()).queue).toEqual([]);
    expect(await alerts()).toEqual([]);
  });
});
