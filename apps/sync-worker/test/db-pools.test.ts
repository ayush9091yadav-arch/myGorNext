import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbPools, JOB_POOL_MAX, URGENT_POOL_MAX } from '../src/db-pools.js';
import { createLogger } from '../src/logger.js';
import { OtpDispatcher } from '../src/notify/otp-dispatcher.js';
import { FakeWhatsAppSender } from '../src/notify/whatsapp.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Resilience M1: login codes use their own pool, so a worker whose job pool is fully held (long
// sync or push job) still sends them.
let auth: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let pools: ReturnType<typeof createDbPools>;
let seedPool: pg.Pool;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_pools');
  release = db.release;
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 1 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seedPool = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  seed = new Seeder(seedPool);
  pools = createDbPools(db.urls.SYNC, () => undefined);
});
afterAll(async () => {
  await Promise.all([pools.jobs.end(), pools.urgent.end()]);
  await seed.close();
  await Promise.all([auth.end(), admin.end(), seedPool.end()]);
  await release();
});

describe('worker database pools', () => {
  it('the job pool is 6 (Ruling 549), the urgent pool 2 and they are separate pools', () => {
    expect(JOB_POOL_MAX).toBe(6);
    expect(URGENT_POOL_MAX).toBe(2);
    expect(pools.jobs).not.toBe(pools.urgent);
    expect((pools.urgent as unknown as { options: { max: number } }).options.max).toBe(2);
  });

  it('with every job-pool connection held, a login code is still dispatched', async () => {
    const firm = await seed.firm();
    const p = await seed.person();
    await seed.membership(p.id, firm, 'owner');
    await auth.query('SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)', [
      p.mobile,
      'ip-pool-1',
      'net-pool-1',
      createHash('sha256').update(randomBytes(32)).digest(),
    ]);
    const held = await Promise.all(
      Array.from({ length: JOB_POOL_MAX }, () => pools.jobs.connect()),
    );
    // The job pool is dry: a job now waits (up to JOB_POOL_WAIT_MS, Ruling 549).
    const waiting = pools.jobs.connect();
    try {
      const first = await Promise.race([
        waiting.then(() => 'got'),
        new Promise((r) => setTimeout(() => r('waiting'), 500)),
      ]);
      expect(first).toBe('waiting');
      const fake = new FakeWhatsAppSender();
      const d = new OtpDispatcher({
        pool: pools.urgent,
        sender: fake,
        log: createLogger({ write: () => undefined }, 'debug'),
      });
      expect(await d.runOnce()).toBe(1);
      expect(fake.messages).toHaveLength(1);
    } finally {
      for (const c of held) c.release();
      (await waiting).release();
    }
  });
});
