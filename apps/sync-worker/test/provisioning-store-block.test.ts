import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { runAdmin } from '../src/cli/admin.js';
import { applyEvent, type ApplyResult } from '../src/provisioning/apply.js';
import {
  ProvisioningEvent,
  type FirmBlock,
  type FirmUnblock,
} from '../src/provisioning/contract.js';
import { ProvisioningJobs } from '../src/provisioning/jobs.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Block-gaps (08-12-2026): "Block store for everyone" / "Unblock store" events.
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined });
const HOUR = 3_600_000;

beforeAll(async () => {
  const db = await useIsolatedDatabase('bg_store');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query(
    `TRUNCATE provisioning.event, provisioning.held_change, provisioning.quarantine, provisioning.firm_state,
              audit.alert, audit.event, auth.message_outbox, auth.trusted_device, auth.membership,
              auth.person, core.firm CASCADE`,
  );
});

async function apply(
  ev: ProvisioningEvent,
  o: { now?: Date; holdHours?: number } = {},
): Promise<ApplyResult> {
  const c = await sync.connect();
  try {
    return await applyEvent(c, randomUUID(), ev, o.now ?? new Date(), {
      keyId: 'k1',
      ...(o.holdHours !== undefined && { holdHours: o.holdHours }),
    });
  } finally {
    c.release();
  }
}
const block = (cardCode: string, seq: number): FirmBlock => ({
  type: 'firm.block',
  cardCode,
  seq,
  blockedBy: 'credit.head@example.com',
  reason: 'Fraud suspected',
});
const unblock = (cardCode: string, seq: number): FirmUnblock => ({
  type: 'firm.unblock',
  cardCode,
  seq,
  unblockedBy: 'credit.head@example.com',
  reason: 'Cleared',
});
const jobs = () =>
  new ProvisioningJobs({ pool: sync, log, mailer: new FakeMailer(), digestEmails: [] });

async function store() {
  const cardCode = `C-${randomUUID().slice(0, 8)}`;
  await seed.firm({ cardCode, active: true, group: 'g1' });
  const firmId = (
    await admin.query<{ id: string }>('SELECT id FROM core.firm WHERE card_code=$1', [cardCode])
  ).rows[0]!.id;
  const ownerId = (await seed.person({ status: 'active' })).id;
  const viewerId = (await seed.person({ status: 'active' })).id;
  await seed.membership(ownerId, firmId, 'owner', 'active');
  await seed.membership(viewerId, firmId, 'viewer', 'active');
  return { cardCode, firmId, ownerId, viewerId };
}
const active = async (code: string) =>
  (
    await admin.query<{ active: boolean }>('SELECT active FROM core.firm WHERE card_code=$1', [
      code,
    ])
  ).rows[0]?.active;
const audits = async (action: string) =>
  (await admin.query('SELECT detail FROM audit.event WHERE action=$1', [action])).rows;

describe('firm.block / firm.unblock', () => {
  it('the events are strict and carry a reason', () => {
    expect(ProvisioningEvent.safeParse(block('C-1', 1)).success).toBe(true);
    expect(ProvisioningEvent.safeParse({ ...block('C-1', 1), extra: 1 }).success).toBe(false);
    expect(ProvisioningEvent.safeParse({ ...block('C-1', 1), reason: '' }).success).toBe(false);
    expect(ProvisioningEvent.safeParse(unblock('C-1', 2)).success).toBe(true);
  });

  it('block switches the store off, notifies the API (everyone gets 401), audits and tells the Owners', async () => {
    const s = await store();
    // The API listens on person_changed: both people of the store must be announced.
    const listener = new pg.Client({
      connectionString: (sync as unknown as { options: { connectionString: string } }).options
        .connectionString,
    });
    await listener.connect();
    const heard = new Set<string>();
    listener.on('notification', (m) => m.payload && heard.add(m.payload));
    await listener.query('LISTEN person_changed');
    const res = await apply(block(s.cardCode, 1));
    expect(res).toEqual({ outcome: 'applied' });
    await new Promise((r) => setTimeout(r, 200));
    await listener.end();
    expect(await active(s.cardCode)).toBe(false);
    expect(heard).toEqual(new Set([s.ownerId, s.viewerId]));
    const a = await audits('provisioning.firm_block');
    expect(a).toHaveLength(1);
    expect(a[0]?.detail).toMatchObject({
      cardCode: s.cardCode,
      blockedBy: 'credit.head@example.com',
      reason: 'Fraud suspected',
      switchedOff: true,
    });
    const msgs = (await admin.query('SELECT person_id, params FROM auth.message_outbox')).rows;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.params).toMatchObject({
      change: 'store_blocked',
      notifyPersonIds: [s.ownerId],
      toPerson: false,
    });
    const st = (
      await admin.query('SELECT blocked, seq FROM provisioning.firm_state WHERE card_code=$1', [
        s.cardCode,
      ])
    ).rows[0];
    expect(st).toMatchObject({ blocked: true, seq: '1' });
  });

  it('an older or repeated seq is stale; an unknown store is recorded and stays off', async () => {
    const s = await store();
    expect((await apply(block(s.cardCode, 5))).outcome).toBe('applied');
    expect(await apply(block(s.cardCode, 5))).toEqual({ outcome: 'rejected', reason: 'stale' });
    const ghost = `C-${randomUUID().slice(0, 8)}`;
    expect((await apply(block(ghost, 1))).outcome).toBe('applied');
    expect(
      (await admin.query('SELECT 1 FROM core.firm WHERE card_code=$1', [ghost])).rowCount,
    ).toBe(0);
    expect(
      (await admin.query('SELECT blocked FROM provisioning.firm_state WHERE card_code=$1', [ghost]))
        .rows[0]?.blocked,
    ).toBe(true);
  });

  it('unblock is held 24 h, then the job switches the store on and tells the Owners; never before', async () => {
    const s = await store();
    const t0 = new Date();
    await apply(block(s.cardCode, 1), { now: t0 });
    const res = await apply(unblock(s.cardCode, 2), { now: t0 });
    expect(res.outcome).toBe('held');
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 23 * HOUR))).toBe(0);
    expect(await active(s.cardCode)).toBe(false);
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    expect(await active(s.cardCode)).toBe(true);
    expect(await audits('provisioning.firm_unblocked')).toHaveLength(1);
    const changes = (
      await admin.query("SELECT params->>'change' AS c FROM auth.message_outbox ORDER BY id")
    ).rows.map((r) => r.c);
    expect(changes).toEqual(['store_blocked', 'store_unblock_held', 'store_unblocked']);
    // applied once only
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 48 * HOUR))).toBe(0);
  });

  it('a block cancels a pending unblock', async () => {
    const s = await store();
    const t0 = new Date();
    await apply(block(s.cardCode, 1), { now: t0 });
    await apply(unblock(s.cardCode, 2), { now: t0 });
    await apply(block(s.cardCode, 3), { now: t0 });
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 30 * HOUR))).toBe(0);
    expect(await active(s.cardCode)).toBe(false);
  });

  it('a store switched off by the admin CLI cannot be switched on by Sales Connect', async () => {
    const s = await store();
    const code = await runAdmin(['firm:deactivate', s.cardCode], {
      db: sync,
      sap: { query: () => Promise.reject(new Error('no SAP here')) },
      log,
      now: () => new Date(),
      stderr: () => undefined,
    });
    expect(code).toBe(0);
    expect(await apply(unblock(s.cardCode, 1))).toEqual({
      outcome: 'rejected',
      reason: 'not_blocked_here',
    });
    expect(await active(s.cardCode)).toBe(false);
  });

  it('a user event for a blocked store is quarantined (never reactivated automatically)', async () => {
    const s = await store();
    await apply(block(s.cardCode, 1));
    const res = await apply({
      type: 'user.upsert',
      personRef: 'PU-BG-1',
      seq: 1,
      displayName: 'New One',
      mobile: '+919000000099',
      email: null,
      status: 'active',
      memberships: [{ cardCode: s.cardCode, role: 'owner', status: 'active' }],
      secondApprovalForMoreThan3Firms: false,
    });
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
  });

  it('hold 0 answers applied and the job switches the store on', async () => {
    const s = await store();
    const t0 = new Date();
    await apply(block(s.cardCode, 1), { now: t0 });
    expect((await apply(unblock(s.cardCode, 2), { now: t0, holdHours: 0 })).outcome).toBe(
      'applied',
    );
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 1000))).toBe(1);
    expect(await active(s.cardCode)).toBe(true);
  });
});
