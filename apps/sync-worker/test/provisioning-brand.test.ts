import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { applyEvent, type ApplyResult } from '../src/provisioning/apply.js';
import { BrandUpsert, ProvisioningEvent, type UserUpsert } from '../src/provisioning/contract.js';
import { ProvisioningJobs } from '../src/provisioning/jobs.js';
import { testMobile, useIsolatedDatabase } from './helpers/db.js';

// Owner 08-12-2026: brand logins (brand.upsert) on the provisioning receiver.
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined });
const HOUR = 3_600_000;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_prov_brand');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
});

afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  await admin.query(
    `TRUNCATE provisioning.event, provisioning.held_change, provisioning.quarantine,
              provisioning.person_seq, provisioning.admin_block, audit.alert, audit.event,
              auth.message_outbox, auth.trusted_device, auth.membership, auth.person, core.firm
              CASCADE`,
  );
});

let n = 0;
const tpe = () => `TPE-${String(++n).padStart(4, '0')}${randomUUID().slice(0, 4)}`;

async function apply(
  ev: ProvisioningEvent,
  o: { now?: Date; dailyNewUsers?: number } = {},
): Promise<ApplyResult> {
  const c = await sync.connect();
  try {
    return await applyEvent(c, randomUUID(), ev, o.now ?? new Date(), {
      keyId: 'k1',
      ...(o.dailyNewUsers !== undefined && { dailyNewUsers: o.dailyNewUsers }),
    });
  } finally {
    c.release();
  }
}

function brand(personRef: string, seq: number, over: Partial<BrandUpsert> = {}): BrandUpsert {
  return {
    type: 'brand.upsert',
    personRef,
    seq,
    displayName: 'Brand Person',
    mobile: testMobile(),
    email: null,
    status: 'active',
    brands: ['MIDEA'],
    validUntil: null,
    ...over,
  };
}

async function person(personRef: string) {
  const r = await admin.query<{
    id: string;
    kind: string;
    status: string;
    version: number;
    mobile: string;
    valid_until: string | null;
    display_name: string;
  }>(
    `SELECT id, kind, status, version, mobile, display_name,
            to_char(valid_until, 'YYYY-MM-DD') AS valid_until
       FROM auth.person WHERE ext_ref = $1`,
    [personRef],
  );
  return r.rows[0];
}
async function scope(personRef: string): Promise<string[]> {
  const r = await admin.query<{ brand_code: string }>(
    `SELECT s.brand_code FROM auth.brand_scope s JOIN auth.person p ON p.id = s.person_id
      WHERE p.ext_ref = $1 ORDER BY 1`,
    [personRef],
  );
  return r.rows.map((x) => x.brand_code);
}
const jobs = () =>
  new ProvisioningJobs({ pool: sync, log, mailer: new FakeMailer(), digestEmails: [] });

describe('brand.upsert contract', () => {
  it('is strict: TPE- refs only, 1-20 unique brands, a date or null, no memberships', () => {
    const ok = brand('TPE-0001', 1, { validUntil: '2026-12-31' });
    expect(ProvisioningEvent.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, personRef: 'PU-00001' },
      { ...ok, brands: [] },
      { ...ok, brands: ['A', 'A'] },
      { ...ok, brands: Array.from({ length: 21 }, (_, i) => `B${i}`) },
      { ...ok, validUntil: '31-12-2026' },
      { ...ok, email: '' },
      { ...ok, memberships: [] },
      { ...ok, mobile: '+915000000000' },
    ])
      expect(ProvisioningEvent.safeParse(bad).success).toBe(false);
  });
});

describe('applyEvent: brand logins', () => {
  it('a new brand login is applied: kind brand, its brands, its last day, no store', async () => {
    const r = tpe();
    const res = await apply(brand(r, 1, { brands: ['MIDEA', 'BOSCH'], validUntil: '2031-12-31' }));
    expect(res).toEqual({ outcome: 'applied' });
    const p = await person(r);
    expect(p).toMatchObject({ kind: 'brand', status: 'active', valid_until: '2031-12-31' });
    expect(await scope(r)).toEqual(['BOSCH', 'MIDEA']);
    const m = await admin.query('SELECT 1 FROM auth.membership WHERE person_id = $1', [p?.id]);
    expect(m.rowCount).toBe(0);
    const ev = await admin.query<{ reason: string }>(
      `SELECT reason FROM provisioning.event WHERE person_ref = $1`,
      [r],
    );
    expect(ev.rows[0]?.reason).toBe('new_user,brand_login');
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit.event WHERE detail->>'personRef' = $1`,
      [r],
    );
    expect(audit.rows.map((x) => x.action)).toEqual(['provisioning.brand_upsert']);
  });

  it('a store login and a brand login never take each other over (kind_mismatch)', async () => {
    const r = tpe();
    await apply(brand(r, 1));
    const asStore: UserUpsert = {
      type: 'user.upsert',
      personRef: r,
      seq: 2,
      displayName: 'X',
      mobile: (await person(r))?.mobile ?? '',
      email: null,
      status: 'active',
      memberships: [],
      secondApprovalForMoreThan3Firms: false,
    };
    expect(await apply(asStore)).toEqual({ outcome: 'rejected', reason: 'kind_mismatch' });
    const pu = 'TPE-store-made';
    await apply({ ...asStore, personRef: pu, seq: 1, mobile: testMobile() });
    expect((await person(pu))?.kind).toBe('store');
    expect(await apply(brand(pu, 2))).toEqual({ outcome: 'rejected', reason: 'kind_mismatch' });
  });

  it('the daily new-user cap counts store and brand logins together', async () => {
    await apply(brand(tpe(), 1), { dailyNewUsers: 2 });
    await apply(brand(tpe(), 1), { dailyNewUsers: 2 });
    const res = await apply(brand(tpe(), 1), { dailyNewUsers: 2 });
    expect(res).toEqual({ outcome: 'quarantined', reason: 'new_user_cap' });
  });

  it('a mobile already on another person is quarantined', async () => {
    const a = tpe();
    await apply(brand(a, 1));
    const mobile = (await person(a))?.mobile;
    expect(await apply(brand(tpe(), 1, { mobile }))).toEqual({
      outcome: 'quarantined',
      reason: 'mobile_in_use',
    });
  });

  it('brands and the last day apply at once and sign out; a name change does not', async () => {
    const r = tpe();
    const first = brand(r, 1);
    await apply(first);
    const v0 = (await person(r))?.version ?? 0;
    expect(await apply({ ...first, seq: 2, displayName: 'Renamed' })).toEqual({
      outcome: 'applied',
    });
    expect((await person(r))?.version).toBe(v0);
    await apply({ ...first, seq: 3, displayName: 'Renamed', brands: ['MIDEA', 'LG'] });
    expect(await scope(r)).toEqual(['LG', 'MIDEA']);
    expect((await person(r))?.version).toBe(v0 + 1);
    await apply({
      ...first,
      seq: 4,
      displayName: 'Renamed',
      brands: ['LG'],
      validUntil: '2030-01-01',
    });
    const p = await person(r);
    expect(p?.version).toBe(v0 + 2);
    expect(p?.valid_until).toBe('2030-01-01');
    expect(await scope(r)).toEqual(['LG']);
  });

  it('a block applies at once; an unblock is held 24 h and told to the person', async () => {
    const r = tpe();
    const first = brand(r, 1);
    const t0 = new Date();
    await apply(first, { now: t0 });
    await apply({ ...first, seq: 2, status: 'blocked' }, { now: t0 });
    expect((await person(r))?.status).toBe('blocked');
    expect(await apply({ ...first, seq: 3 }, { now: t0 })).toEqual({ outcome: 'held' });
    expect((await person(r))?.status).toBe('blocked');
    const notices = await admin.query<{ params: Record<string, unknown> }>(
      `SELECT params FROM auth.message_outbox WHERE kind = 'provisioning_notice'`,
    );
    expect(notices.rows.map((x) => x.params['change'])).toEqual(['unblock']);
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    expect((await person(r))?.status).toBe('active');
  });

  it('a contact change ends devices now and applies after 24 h', async () => {
    const r = tpe();
    const first = brand(r, 1);
    const t0 = new Date();
    await apply(first, { now: t0 });
    const p = await person(r);
    await sync.query(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
       VALUES ($1, $2, 'App', 'app')`,
      [p?.id, randomBytes(32)],
    );
    const next = testMobile();
    expect(await apply({ ...first, seq: 2, mobile: next }, { now: t0 })).toEqual({
      outcome: 'held',
    });
    const d = await admin.query('SELECT 1 FROM auth.trusted_device WHERE person_id = $1', [p?.id]);
    expect(d.rowCount).toBe(0);
    expect((await person(r))?.mobile).toBe(first.mobile);
    await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000));
    expect((await person(r))?.mobile).toBe(next);
  });

  it('a status list block lands on a brand login; logout_all works by its ref', async () => {
    const r = tpe();
    await apply(brand(r, 1));
    const v = (await person(r))?.version ?? 0;
    await apply({ type: 'user.logout_all', personRef: r, seq: 2 });
    expect((await person(r))?.version).toBe(v + 1);
    await apply({
      type: 'status.list',
      generatedAt: new Date().toISOString(),
      users: [{ personRef: r, seq: 2, status: 'blocked' }],
    });
    expect((await person(r))?.status).toBe('blocked');
  });

  it('stale seq is rejected', async () => {
    const r = tpe();
    await apply(brand(r, 5));
    expect(await apply(brand(r, 5))).toEqual({ outcome: 'rejected', reason: 'stale' });
  });
});
