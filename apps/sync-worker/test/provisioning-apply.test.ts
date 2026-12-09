import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { runAdmin } from '../src/cli/admin.js';
import { applyEvent, type ApplyResult } from '../src/provisioning/apply.js';
import type { ProvisioningEvent, UserUpsert } from '../src/provisioning/contract.js';
import { ProvisioningJobs } from '../src/provisioning/jobs.js';
import type { FirmSap } from '../src/firm/sap-firm.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

let sync: pg.Pool;
let auth: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined });
const HOUR = 3_600_000;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_prov');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 1 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
});

afterAll(async () => {
  await Promise.all([sync.end(), admin.end(), auth.end()]);
  await release();
});

beforeEach(async () => {
  // This file owns its database: caps and alerts are global, so start every test empty.
  await admin.query(
    `TRUNCATE provisioning.event, provisioning.held_change, provisioning.quarantine, audit.alert,
              audit.event, auth.message_outbox, auth.trusted_device, auth.membership,
              auth.person, core.firm CASCADE`,
  );
});

let refN = 0;
const ref = () => `PU-${String(++refN).padStart(5, '0')}-${randomUUID().slice(0, 4)}`;

async function apply(
  ev: ProvisioningEvent,
  o: { eventId?: string; now?: Date; sap?: FirmSap; holdHours?: number } = {},
): Promise<ApplyResult> {
  const c = await sync.connect();
  try {
    return await applyEvent(c, o.eventId ?? randomUUID(), ev, o.now ?? new Date(), {
      keyId: 'k1',
      ...(o.holdHours !== undefined && { holdHours: o.holdHours }),
      ...(o.sap !== undefined && { sap: o.sap }),
    });
  } finally {
    c.release();
  }
}

/** An active firm with a fresh card code (group g1 unless given). */
async function firm(o: { active?: boolean; group?: string } = {}): Promise<string> {
  const cardCode = `C-${randomUUID().slice(0, 8)}`;
  await seed.firm({ cardCode, active: o.active ?? true, group: o.group ?? 'g1' });
  return cardCode;
}

function upsert(personRef: string, seq: number, over: Partial<UserUpsert> = {}): UserUpsert {
  return {
    type: 'user.upsert',
    personRef,
    seq,
    displayName: 'Test Person',
    mobile: testMobile(),
    email: null,
    status: 'active',
    memberships: [],
    secondApprovalForMoreThan3Firms: false,
    ...over,
  };
}

interface PersonRow {
  id: string;
  mobile: string;
  email: string | null;
  status: string;
  version: number;
  provision_seq: string;
  display_name: string;
}
async function person(personRef: string): Promise<PersonRow | undefined> {
  const r = await admin.query<PersonRow>('SELECT * FROM auth.person WHERE ext_ref = $1', [
    personRef,
  ]);
  return r.rows[0];
}
async function seqOf(personRef: string): Promise<number | undefined> {
  const r = await admin.query<{ seq: string }>(
    'SELECT seq FROM provisioning.person_seq WHERE person_ref = $1',
    [personRef],
  );
  return r.rows[0] === undefined ? undefined : Number(r.rows[0].seq);
}
async function addDevice(personId: string | undefined): Promise<void> {
  await sync.query(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
     VALUES ($1, $2, 'Chrome on Windows', 'chrome')`,
    [personId, randomBytes(32)],
  );
}
async function deviceCount(personId: string | undefined): Promise<number> {
  const r = await admin.query('SELECT 1 FROM auth.trusted_device WHERE person_id = $1', [personId]);
  return r.rowCount ?? 0;
}
async function memberships(personRef: string) {
  const r = await admin.query<{ card_code: string; role: string; status: string }>(
    `SELECT f.card_code, m.role, m.status FROM auth.membership m
       JOIN auth.person p ON p.id = m.person_id JOIN core.firm f ON f.id = m.firm_id
      WHERE p.ext_ref = $1 ORDER BY f.card_code`,
    [personRef],
  );
  return r.rows;
}
async function alerts() {
  const r = await admin.query<{ severity: number; code: string; detail: Record<string, unknown> }>(
    'SELECT severity, code, detail FROM audit.alert ORDER BY id',
  );
  return r.rows;
}
async function outbox() {
  const r = await admin.query<{ kind: string; person_id: string; params: Record<string, unknown> }>(
    'SELECT kind, person_id, params FROM auth.message_outbox ORDER BY id',
  );
  return r.rows;
}
async function quarantines() {
  const r = await admin.query<{ reason: string; event_id: string }>(
    'SELECT reason, event_id FROM provisioning.quarantine ORDER BY id',
  );
  return r.rows;
}
async function owner(cardCode: string): Promise<{ ref: string; mobile: string }> {
  const r = ref();
  const mobile = testMobile();
  expect(
    (
      await apply(
        upsert(r, 1, { mobile, memberships: [{ cardCode, role: 'owner', status: 'active' }] }),
      )
    ).outcome,
  ).toBe('applied');
  return { ref: r, mobile };
}
const jobs = (mailer = new FakeMailer(), digestEmails: string[] = []) =>
  new ProvisioningJobs({ pool: sync, log, mailer, digestEmails });

describe('applyEvent: new users', () => {
  it('new user applied and firm Owner notified', async () => {
    const f = await firm();
    const o = await owner(f);
    const r = ref();
    const mobile = testMobile();
    const res = await apply(
      upsert(r, 1, {
        mobile,
        email: 'new@example.com',
        displayName: 'New Person',
        memberships: [{ cardCode: f, role: 'viewer', status: 'active' }],
      }),
    );
    expect(res.outcome).toBe('applied');
    const p = await person(r);
    expect(p).toMatchObject({
      mobile,
      email: 'new@example.com',
      status: 'active',
      version: 1,
      display_name: 'New Person',
    });
    // Ruling 49: the seq lives in provisioning.person_seq, not on auth.person.
    expect(await seqOf(r)).toBe(1);
    expect(p?.provision_seq).toBe('0');
    expect(await memberships(r)).toEqual([{ card_code: f, role: 'viewer', status: 'active' }]);
    const firmId = (
      await admin.query<{ id: string }>('SELECT id FROM core.firm WHERE card_code = $1', [f])
    ).rows[0]?.id;
    const notice = (await outbox()).filter((m) => m.person_id === p?.id);
    expect(notice).toEqual([
      {
        kind: 'provisioning_notice',
        person_id: p?.id,
        params: { change: 'user_added', firmIds: [firmId], toPerson: false, effectiveAt: null },
      },
    ]);
    expect(o.ref).toBeTruthy();
    const ev = await admin.query<{
      outcome: string;
      type: string;
      person_ref: string;
      key_id: string;
    }>('SELECT outcome, type, person_ref, key_id FROM provisioning.event WHERE person_ref = $1', [
      r,
    ]);
    expect(ev.rows).toEqual([
      { outcome: 'applied', type: 'user.upsert', person_ref: r, key_id: 'k1' },
    ]);
    // Ids only in the audit trail.
    const audit = await admin.query<{ action: string; detail: Record<string, unknown> }>(
      `SELECT action, detail FROM audit.event WHERE detail->>'personRef' = $1`,
      [r],
    );
    expect(audit.rows[0]?.action).toBe('provisioning.user_upsert');
    expect(JSON.stringify(audit.rows)).not.toContain(mobile.slice(-10));
  });

  it('first Owner on a firm with no users applies at once (Ruling 43); a second Owner is held', async () => {
    const f = await firm();
    const first = await owner(f);
    expect(await memberships(first.ref)).toEqual([
      { card_code: f, role: 'owner', status: 'active' },
    ]);
    const r = ref();
    const res = await apply(
      upsert(r, 1, { memberships: [{ cardCode: f, role: 'owner', status: 'active' }] }),
    );
    expect(res.outcome).toBe('held');
    expect(await memberships(r)).toEqual([]);
    const now = new Date();
    expect(await jobs().applyDueChanges(new Date(now.getTime() + 23 * HOUR))).toBe(0);
    expect(await jobs().applyDueChanges(new Date(now.getTime() + 24 * HOUR + 60_000))).toBe(1);
    expect(await memberships(r)).toEqual([{ card_code: f, role: 'owner', status: 'active' }]);
  });

  it('PROVISIONING_HOLD_HOURS=0 (owner 05-12-2026): a second Owner is applied and written by the next job run', async () => {
    const f = await firm();
    await owner(f);
    const r = ref();
    const now = new Date();
    const res = await apply(
      upsert(r, 1, { memberships: [{ cardCode: f, role: 'owner', status: 'active' }] }),
      { now, holdHours: 0 },
    );
    expect(res.outcome).toBe('applied');
    expect(await jobs().applyDueChanges(new Date(now.getTime() + 1000))).toBe(1);
    expect(await memberships(r)).toEqual([{ card_code: f, role: 'owner', status: 'active' }]);
  });

  it('blocking the Owners first cannot make a new Owner apply at once (takeover is held and told)', async () => {
    const f = await firm();
    const o = await owner(f);
    const oId = (await person(o.ref))?.id;
    // Step 1: the only Owner is blocked (at once, as blocks are).
    expect(
      (
        await apply(
          upsert(o.ref, 2, {
            mobile: o.mobile,
            status: 'blocked',
            memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
          }),
        )
      ).outcome,
    ).toBe('applied');
    // Step 2: a new Owner for the now user-less firm: held, not applied.
    const r = ref();
    const t0 = new Date();
    const res = await apply(
      upsert(r, 1, { memberships: [{ cardCode: f, role: 'owner', status: 'active' }] }),
      { now: t0 },
    );
    expect(res.outcome).toBe('held');
    expect(await memberships(r)).toEqual([]);
    // The blocked Owner is told, by name of person id, although no active Owner is left.
    const firmId = (
      await admin.query<{ id: string }>('SELECT id FROM core.firm WHERE card_code = $1', [f])
    ).rows[0]?.id;
    const notice = (await outbox()).find((m) => m.params['change'] === 'owner_change');
    expect(notice?.params).toMatchObject({
      firmIds: [firmId],
      notifyPersonIds: [oId],
      effectiveAt: new Date(t0.getTime() + 24 * HOUR).toISOString(),
    });
  });

  it('a membership-level block of the Owner is told too, and a firm that ever had a user holds', async () => {
    const f = await firm();
    const o = await owner(f);
    const oId = (await person(o.ref))?.id;
    await apply(
      upsert(o.ref, 2, {
        mobile: o.mobile,
        memberships: [{ cardCode: f, role: 'owner', status: 'blocked' }],
      }),
    );
    // An existing person (on another, new firm) becoming Owner of f.
    const g = await firm();
    const r = ref();
    const mobile = testMobile();
    await apply(
      upsert(r, 1, { mobile, memberships: [{ cardCode: g, role: 'owner', status: 'active' }] }),
    );
    const res = await apply(
      upsert(r, 2, {
        mobile,
        memberships: [
          { cardCode: g, role: 'owner', status: 'active' },
          { cardCode: f, role: 'owner', status: 'active' },
        ],
      }),
    );
    expect(res.outcome).toBe('held');
    const notice = (await outbox()).find((m) => m.params['change'] === 'owner_change');
    expect(notice?.params['notifyPersonIds']).toEqual([oId]);
  });

  it('demoting the Owner first is logged and told; the next Owner is held and the demoted Owner told', async () => {
    const f = await firm();
    const o = await owner(f);
    const oId = (await person(o.ref))?.id;
    const firmId = (
      await admin.query<{ id: string }>('SELECT id FROM core.firm WHERE card_code = $1', [f])
    ).rows[0]?.id;
    // Step 1: the Owner is demoted to viewer (applies at once, as other role changes do).
    expect(
      (
        await apply(
          upsert(o.ref, 2, {
            mobile: o.mobile,
            memberships: [{ cardCode: f, role: 'viewer', status: 'active' }],
          }),
        )
      ).outcome,
    ).toBe('applied');
    expect(await memberships(o.ref)).toEqual([{ card_code: f, role: 'viewer', status: 'active' }]);
    const log = await admin.query<{ person_id: string; role: string; reason: string }>(
      'SELECT person_id, role, reason FROM provisioning.membership_block',
    );
    expect(log.rows).toEqual([{ person_id: oId, role: 'owner', reason: 'demote' }]);
    // The demoted Owner is told at once.
    expect((await outbox()).map((m) => [m.person_id, m.params])).toContainEqual([
      oId,
      { change: 'owner_removed', firmIds: [firmId], toPerson: true, effectiveAt: null },
    ]);
    // Step 2: a new Owner is held 24 h, and the demoted Owner is told.
    const r = ref();
    const t0 = new Date();
    const res = await apply(
      upsert(r, 1, { memberships: [{ cardCode: f, role: 'owner', status: 'active' }] }),
      { now: t0 },
    );
    expect(res.outcome).toBe('held');
    expect(await memberships(r)).toEqual([]);
    const notice = (await outbox()).find((m) => m.params['change'] === 'owner_change');
    expect(notice?.params).toMatchObject({
      firmIds: [firmId],
      notifyPersonIds: [oId],
      effectiveAt: new Date(t0.getTime() + 24 * HOUR).toISOString(),
    });
  });

  it('11th new user in a day is quarantined with an alert', async () => {
    const f = await firm();
    for (let i = 0; i < 10; i++)
      expect(
        (
          await apply(
            upsert(ref(), 1, { memberships: [{ cardCode: f, role: 'viewer', status: 'active' }] }),
          )
        ).outcome,
      ).toBe('applied');
    const r = ref();
    const eventId = randomUUID();
    const res = await apply(
      upsert(r, 1, { memberships: [{ cardCode: f, role: 'viewer', status: 'active' }] }),
      {
        eventId,
      },
    );
    expect(res).toEqual({ outcome: 'quarantined', reason: 'new_user_cap' });
    expect(await person(r)).toBeUndefined();
    expect(await quarantines()).toEqual([{ reason: 'new_user_cap', event_id: eventId }]);
    expect(await alerts()).toEqual([
      {
        severity: 2,
        code: 'provisioning_quarantined',
        detail: { eventId, personRef: r, reason: 'new_user_cap' },
      },
    ]);
    // A day later the resend (a new event, higher seq) applies: quarantine never consumed the seq.
    const later = new Date(Date.now() + 24 * HOUR + 60_000);
    expect(
      (
        await apply(
          upsert(r, 2, { memberships: [{ cardCode: f, role: 'viewer', status: 'active' }] }),
          { now: later },
        )
      ).outcome,
    ).toBe('applied');
  });

  it('mobile already on another person is quarantined', async () => {
    const f = await firm();
    const o = await owner(f);
    const r = ref();
    const res = await apply(
      upsert(r, 1, {
        mobile: o.mobile,
        memberships: [{ cardCode: f, role: 'viewer', status: 'active' }],
      }),
    );
    expect(res).toEqual({ outcome: 'quarantined', reason: 'mobile_in_use' });
    expect(await person(r)).toBeUndefined();
  });
});

describe('applyEvent: firm checks', () => {
  it('firm not activated is quarantined', async () => {
    const off = await firm({ active: false });
    const res = await apply(
      upsert(ref(), 1, { memberships: [{ cardCode: off, role: 'owner', status: 'active' }] }),
    );
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
    const unknown = await apply(
      upsert(ref(), 1, {
        memberships: [{ cardCode: 'C-NOT-THERE', role: 'owner', status: 'active' }],
      }),
    );
    expect(unknown).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
    // Groups 109/110 are internal and never partner firms, even if marked active.
    const internal = await firm({ group: '109' });
    expect(
      await apply(
        upsert(ref(), 1, {
          memberships: [{ cardCode: internal, role: 'owner', status: 'active' }],
        }),
      ),
    ).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
  });

  it('firms of different groups are quarantined', async () => {
    const a = await firm({ group: 'g1' });
    const b = await firm({ group: 'g2' });
    const res = await apply(
      upsert(ref(), 1, {
        memberships: [
          { cardCode: a, role: 'owner', status: 'active' },
          { cardCode: b, role: 'owner', status: 'active' },
        ],
      }),
    );
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_groups_differ' });
  });

  it('fourth firm needs second approval', async () => {
    const cards = [await firm(), await firm(), await firm(), await firm()];
    const ms = cards.map((cardCode) => ({
      cardCode,
      role: 'owner' as const,
      status: 'active' as const,
    }));
    expect(await apply(upsert(ref(), 1, { memberships: ms }))).toEqual({
      outcome: 'quarantined',
      reason: 'second_approval_required',
    });
    const r = ref();
    expect(
      (await apply(upsert(r, 1, { memberships: ms, secondApprovalForMoreThan3Firms: true })))
        .outcome,
    ).toBe('applied');
    expect(await memberships(r)).toHaveLength(4);
  });
});

/** A fake SAP: card code -> [name, group]; `fail` makes every query throw. */
function fakeSap(bps: Record<string, [string, number]>, fail = false): FirmSap & { n: number } {
  const f = {
    n: 0,
    async query<T>(_t: string, params?: Record<string, unknown>): Promise<T[]> {
      f.n++;
      if (fail) throw new Error('SAP down');
      const bp = bps[String(params?.c)];
      return (
        bp === undefined ? [] : [{ CardCode: params?.c, CardName: bp[0], GroupCode: bp[1] }]
      ) as T[];
    },
  };
  return f;
}

describe('applyEvent: stores activate on the first approved login (owner 04-12-2026)', () => {
  const owner = (cardCode: string) => ({
    cardCode,
    role: 'owner' as const,
    status: 'active' as const,
  });
  const firmRow = async (c: string) =>
    (await admin.query('SELECT group_key, active, name FROM core.firm WHERE card_code = $1', [c]))
      .rows[0] as { group_key: string; active: boolean; name: string } | undefined;

  it('an unknown store present in SAP is activated, the person applied, an audit row written', async () => {
    const sap = fakeSap({ B100: ['Bright Traders', 105] });
    const pr = ref();
    const res = await apply(upsert(pr, 1, { memberships: [owner('B100')] }), { sap });
    expect(res).toEqual({ outcome: 'applied' });
    expect(await firmRow('B100')).toEqual({
      group_key: 'B100',
      active: true,
      name: 'Bright Traders',
    });
    const a = await admin.query(
      "SELECT detail FROM audit.event WHERE action = 'provisioning.firm_auto_activate'",
    );
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0].detail).toMatchObject({
      cardCode: 'B100',
      groupKey: 'B100',
      sapGroup: 105,
      personRef: pr,
    });
    expect(a.rows[0].detail.firmId).toBeTruthy();
    expect(a.rows[0].detail.eventId).toBeTruthy();
  });

  it('two new stores of one person share a group: the lowest CardCode', async () => {
    const sap = fakeSap({ B200: ['Two', 105], A200: ['One', 105] });
    const res = await apply(upsert(ref(), 1, { memberships: [owner('B200'), owner('A200')] }), {
      sap,
    });
    expect(res).toEqual({ outcome: 'applied' });
    expect((await firmRow('A200'))?.group_key).toBe('A200');
    expect((await firmRow('B200'))?.group_key).toBe('A200');
  });

  it("a new store joins the group of the person's existing store", async () => {
    const old = await firm({ group: 'GRP-OLD' });
    const sap = fakeSap({ A300: ['New', 105] });
    const res = await apply(upsert(ref(), 1, { memberships: [owner(old), owner('A300')] }), {
      sap,
    });
    expect(res).toEqual({ outcome: 'applied' });
    expect((await firmRow('A300'))?.group_key).toBe('GRP-OLD');
    expect((await firmRow(old))?.group_key).toBe('GRP-OLD');
  });

  it('a store switched off on purpose is never reactivated', async () => {
    const off = await firm({ active: false });
    const sap = fakeSap({ [off]: ['Off', 105] });
    const res = await apply(upsert(ref(), 1, { memberships: [owner(off)] }), { sap });
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
    expect((await firmRow(off))?.active).toBe(false);
    expect(sap.n).toBe(0);
  });

  it('an internal SAP group is quarantined and nothing is created', async () => {
    const sap = fakeSap({ I400: ['Own account', 110] });
    const res = await apply(upsert(ref(), 1, { memberships: [owner('I400')] }), { sap });
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
    expect(await firmRow('I400')).toBeUndefined();
  });

  it('a store SAP does not know is quarantined firm_unknown_in_sap', async () => {
    const res = await apply(upsert(ref(), 1, { memberships: [owner('Z999')] }), {
      sap: fakeSap({}),
    });
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_unknown_in_sap' });
    expect(await firmRow('Z999')).toBeUndefined();
  });

  it('a SAP failure throws (receiver answers 500, Sales Connect retries) and leaves nothing behind', async () => {
    const eventId = randomUUID();
    const ev = upsert(ref(), 1, { memberships: [owner('B500')] });
    await expect(apply(ev, { eventId, sap: fakeSap({}, true) })).rejects.toThrow('SAP down');
    expect(await firmRow('B500')).toBeUndefined();
    const seen = await admin.query('SELECT 1 FROM provisioning.event WHERE event_id = $1', [
      eventId,
    ]);
    expect(seen.rowCount).toBe(0);
    // The retry with the same event id applies once SAP is back.
    expect(await apply(ev, { eventId, sap: fakeSap({ B500: ['Back', 105] }) })).toEqual({
      outcome: 'applied',
    });
  });

  it('without a SAP client an unknown store is still firm_not_activated', async () => {
    const res = await apply(upsert(ref(), 1, { memberships: [owner('B600')] }));
    expect(res).toEqual({ outcome: 'quarantined', reason: 'firm_not_activated' });
  });
});

describe('applyEvent: order and replay', () => {
  it('replayed event id is duplicate', async () => {
    const f = await firm();
    const eventId = randomUUID();
    const ev = upsert(ref(), 1, {
      memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
    });
    expect((await apply(ev, { eventId })).outcome).toBe('applied');
    expect(await apply(ev, { eventId })).toEqual({ outcome: 'duplicate' });
    expect(await apply({ ...ev, seq: 2 }, { eventId })).toEqual({ outcome: 'duplicate' });
    const n = await admin.query('SELECT 1 FROM provisioning.event');
    expect(n.rowCount).toBe(1);
  });

  it('older seq is rejected so an old unblock cannot follow a block', async () => {
    const f = await firm();
    const o = await owner(f);
    const ms = [{ cardCode: f, role: 'owner' as const, status: 'active' as const }];
    expect(
      (await apply(upsert(o.ref, 3, { mobile: o.mobile, status: 'blocked', memberships: ms })))
        .outcome,
    ).toBe('applied');
    // A delayed "active" from seq 2 arrives after the block of seq 3.
    expect(await apply(upsert(o.ref, 2, { mobile: o.mobile, memberships: ms }))).toEqual({
      outcome: 'rejected',
      reason: 'stale',
    });
    expect(await apply(upsert(o.ref, 3, { mobile: o.mobile, memberships: ms }))).toEqual({
      outcome: 'rejected',
      reason: 'stale',
    });
    expect((await person(o.ref))?.status).toBe('blocked');
  });
});

describe('applyEvent: blocks, holds and version', () => {
  it('block applies at once and bumps version', async () => {
    const f = await firm();
    const o = await owner(f);
    const before = await person(o.ref);
    expect(
      (
        await apply(
          upsert(o.ref, 2, {
            mobile: o.mobile,
            status: 'blocked',
            memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
          }),
        )
      ).outcome,
    ).toBe('applied');
    const after = await person(o.ref);
    expect(after?.status).toBe('blocked');
    expect(after?.version).toBe((before?.version ?? 0) + 1);
    // A membership block also applies at once.
    const g = await firm();
    const v = await owner(g);
    const vb = await person(v.ref);
    await apply(
      upsert(v.ref, 2, {
        mobile: v.mobile,
        memberships: [{ cardCode: g, role: 'owner', status: 'blocked' }],
      }),
    );
    expect(await memberships(v.ref)).toEqual([{ card_code: g, role: 'owner', status: 'blocked' }]);
    expect((await person(v.ref))?.version).toBe((vb?.version ?? 0) + 1);
  });

  it('unblock is held 24h then applied', async () => {
    const f = await firm();
    const o = await owner(f);
    const ms = [{ cardCode: f, role: 'owner' as const, status: 'active' as const }];
    const t0 = new Date();
    await apply(upsert(o.ref, 2, { mobile: o.mobile, status: 'blocked', memberships: ms }), {
      now: t0,
    });
    const res = await apply(upsert(o.ref, 3, { mobile: o.mobile, memberships: ms }), { now: t0 });
    expect(res.outcome).toBe('held');
    expect((await person(o.ref))?.status).toBe('blocked');
    const notices = (await outbox()).filter((m) => m.params['change'] === 'unblock');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.params['toPerson']).toBe(true);
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR - 60_000))).toBe(0);
    const v = (await person(o.ref))?.version ?? 0;
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    const p = await person(o.ref);
    expect(p?.status).toBe('active');
    expect(p?.version).toBe(v + 1);
  });

  it('an admin block (kill switch 4) survives Sales Connect: no unblock, rest applied, alert', async () => {
    const f = await firm();
    const g = await firm();
    const o = await owner(f);
    const cli = (argv: string[]) =>
      runAdmin(argv, {
        db: sync,
        sap: { query: () => Promise.reject(new Error('no SAP here')) },
        log,
        now: () => new Date(),
        stderr: () => undefined,
      });
    expect(await cli(['person:block', o.ref])).toBe(0);
    const v = (await person(o.ref))?.version ?? 0;
    // Sales Connect does not know: its next upsert says active, renames, adds a firm.
    const res = await apply(
      upsert(o.ref, 2, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [
          { cardCode: f, role: 'owner', status: 'active' },
          { cardCode: g, role: 'viewer', status: 'active' },
        ],
      }),
    );
    expect(res).toEqual({ outcome: 'applied' });
    const p = await person(o.ref);
    // A store added is more access, not less: no version bump (Ruling 49 amended 09-12); the
    // person stays blocked, so no session lives anyway.
    expect(p).toMatchObject({ status: 'blocked', display_name: 'Renamed', version: v });
    expect(await memberships(o.ref)).toHaveLength(2);
    const holds = await admin.query(
      `SELECT 1 FROM provisioning.held_change WHERE person_ref = $1 AND change->>'kind' = 'unblock'
          AND cancelled_at IS NULL AND applied_at IS NULL`,
      [o.ref],
    );
    expect(holds.rowCount).toBe(0);
    expect((await outbox()).filter((m) => m.params['change'] === 'unblock')).toEqual([]);
    expect((await alerts()).map((a) => [a.code, a.detail['reason']])).toContainEqual([
      'provisioning_admin_block_kept',
      'admin_block_kept',
    ]);
    const audit = await admin.query<{ detail: { changes: string[] } }>(
      `SELECT detail FROM audit.event WHERE action = 'provisioning.user_upsert'
          AND detail->>'personRef' = $1 ORDER BY id DESC LIMIT 1`,
      [o.ref],
    );
    expect(audit.rows[0]?.detail.changes).toContain('admin_block_kept');
    // An unblock hold that is somehow pending never applies while the admin block stands.
    await sync.query(
      `INSERT INTO provisioning.held_change (person_ref, change, apply_after)
       VALUES ($1, '{"kind":"unblock"}', now())`,
      [o.ref],
    );
    expect(await jobs().applyDueChanges(new Date(Date.now() + 60_000))).toBe(0);
    expect((await person(o.ref))?.status).toBe('blocked');

    // person:unblock lifts only the admin block: the person stays blocked until Sales Connect
    // says active, which then takes the normal 24 h unblock path.
    expect(await cli(['person:unblock', o.ref])).toBe(0);
    expect((await person(o.ref))?.status).toBe('blocked');
    const t0 = new Date();
    const again = await apply(
      upsert(o.ref, 3, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [
          { cardCode: f, role: 'owner', status: 'active' },
          { cardCode: g, role: 'viewer', status: 'active' },
        ],
      }),
      { now: t0 },
    );
    expect(again.outcome).toBe('held');
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    expect((await person(o.ref))?.status).toBe('active');
  });

  it('a later block cancels a pending unblock', async () => {
    const f = await firm();
    const o = await owner(f);
    const ms = [{ cardCode: f, role: 'owner' as const, status: 'active' as const }];
    const t0 = new Date();
    await apply(upsert(o.ref, 2, { mobile: o.mobile, status: 'blocked', memberships: ms }), {
      now: t0,
    });
    expect(
      (await apply(upsert(o.ref, 3, { mobile: o.mobile, memberships: ms }), { now: t0 })).outcome,
    ).toBe('held');
    await apply(upsert(o.ref, 4, { mobile: o.mobile, status: 'blocked', memberships: ms }), {
      now: t0,
    });
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 25 * HOUR))).toBe(0);
    expect((await person(o.ref))?.status).toBe('blocked');
  });

  it('mobile change kills sessions and devices now, applies after 24h, notifies old number', async () => {
    const f = await firm();
    const o = await owner(f);
    const p0 = await person(o.ref);
    await sync.query(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family) VALUES ($1, $2, 'Chrome on Windows', 'chrome')`,
      [p0?.id, randomBytes(32)],
    );
    const newMobile = testMobile();
    const t0 = new Date();
    const res = await apply(
      upsert(o.ref, 2, {
        mobile: newMobile,
        email: 'changed@example.com',
        memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
      }),
      { now: t0 },
    );
    expect(res.outcome).toBe('held');
    const p1 = await person(o.ref);
    // Now: every device gone and the version raised (all sessions die); contact unchanged.
    expect(p1?.version).toBe((p0?.version ?? 0) + 1);
    expect(p1?.mobile).toBe(o.mobile);
    const devices = await admin.query('SELECT 1 FROM auth.trusted_device WHERE person_id = $1', [
      p0?.id,
    ]);
    expect(devices.rowCount).toBe(0);
    // Notice to the old contacts (the person's current mobile and email).
    const notices = (await outbox()).filter((m) => m.params['change'] === 'contact_change');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.params).toMatchObject({ toPerson: true, firmIds: [] });
    expect(notices[0]?.params['effectiveAt']).toBe(
      new Date(t0.getTime() + 24 * HOUR).toISOString(),
    );
    // After 24 h: the new contact applies, with another version bump.
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    const p2 = await person(o.ref);
    expect(p2?.mobile).toBe(newMobile);
    expect(p2?.email).toBe('changed@example.com');
    expect(p2?.version).toBe((p1?.version ?? 0) + 1);
  });

  it('security I1: a code sent to the old number during the hold dies when applyDueChanges moves it', async () => {
    const f = await firm();
    const o = await owner(f);
    const t0 = new Date();
    expect(
      (
        await apply(
          upsert(o.ref, 2, {
            mobile: testMobile(),
            memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
          }),
          { now: t0 },
        )
      ).outcome,
    ).toBe('held');
    // During the hold the old number still logs in: a live code is issued to it.
    const binding = randomBytes(32);
    const req = await auth.query<{ outcome: string }>(
      'SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)',
      [o.mobile, `ip-${randomUUID()}`, `net-${randomUUID()}`, binding],
    );
    expect(req.rows[0]?.outcome).toBe('accepted');
    const claimed = await sync.query<{ challenge_id: string; mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(100)',
    );
    const mine = claimed.rows.find((c) => c.mobile === o.mobile);
    expect(mine).toBeDefined();
    const code = '246813';
    await sync.query('SELECT auth.set_otp_code($1, $2)', [mine?.challenge_id, code]);

    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);

    const v = await auth.query<{ outcome: string; person_id: string | null }>(
      'SELECT outcome, person_id FROM auth.verify_otp($1, $2, $3, NULL)',
      [o.mobile, binding, code],
    );
    expect(v.rows[0]).toEqual({ outcome: 'expired', person_id: null });
    const ch = await admin.query<{ status: string }>(
      'SELECT status FROM otp.challenge WHERE id = $1',
      [mine?.challenge_id],
    );
    expect(ch.rows[0]?.status).toBe('void');
  });

  it('4th contact change is quarantined', async () => {
    const f = await firm();
    const ms = [{ cardCode: f, role: 'viewer' as const, status: 'active' as const }];
    const refs: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = ref();
      refs.push(r);
      await apply(upsert(r, 1, { memberships: ms }));
    }
    for (let i = 0; i < 3; i++)
      expect((await apply(upsert(refs[i] ?? '', 2, { memberships: ms }))).outcome).toBe('held');
    const r4 = refs[3] ?? '';
    const before = await person(r4);
    expect(await apply(upsert(r4, 2, { memberships: ms }))).toEqual({
      outcome: 'quarantined',
      reason: 'contact_change_cap',
    });
    // Nothing happened to the 4th person: no device wipe, no version bump.
    expect((await person(r4))?.version).toBe(before?.version);
  });

  it('every security-relevant change raises person.version; a name change or a store added does not (Ruling 49 amended 09-12)', async () => {
    const f = await firm();
    const g = await firm();
    const o = await owner(f);
    const p0 = await person(o.ref);
    await addDevice(p0?.id);
    const v0 = p0?.version ?? 0;
    // A name change: applied, no sign-out.
    expect(
      (
        await apply(
          upsert(o.ref, 2, {
            mobile: o.mobile,
            displayName: 'Renamed',
            memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
          }),
        )
      ).outcome,
    ).toBe('applied');
    expect(await person(o.ref)).toMatchObject({ display_name: 'Renamed', version: v0 });
    // A second store, which has never had a user (its first Owner applies at once): more access,
    // no sign-out (push review 09-12: was a bump that looked like a random log-out).
    expect(
      (
        await apply(
          upsert(o.ref, 3, {
            mobile: o.mobile,
            displayName: 'Renamed',
            memberships: [
              { cardCode: f, role: 'owner', status: 'active' },
              { cardCode: g, role: 'owner', status: 'active' },
            ],
          }),
        )
      ).outcome,
    ).toBe('applied');
    expect((await person(o.ref))?.version).toBe(v0);
    expect(await deviceCount(p0?.id)).toBe(1);
    const versions = [v0];
    const steps: UserUpsert[] = [
      // role change other than to Owner
      upsert(o.ref, 4, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [
          { cardCode: f, role: 'owner', status: 'active' },
          { cardCode: g, role: 'viewer', status: 'active' },
        ],
      }),
      // removed from a store (missing from the full state)
      upsert(o.ref, 5, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
      }),
    ];
    for (const ev of steps) {
      expect((await apply(ev)).outcome).toBe('applied');
      versions.push((await person(o.ref))?.version ?? 0);
    }
    expect((await apply({ type: 'user.logout_all', personRef: o.ref, seq: 6 })).outcome).toBe(
      'applied',
    );
    versions.push((await person(o.ref))?.version ?? 0);
    for (let i = 1; i < versions.length; i++) expect(versions[i]).toBe((versions[i - 1] ?? 0) + 1);
    expect(await seqOf(o.ref)).toBe(6);
    expect(await memberships(o.ref)).toEqual(
      [
        { card_code: f, role: 'owner', status: 'active' },
        { card_code: g, role: 'viewer', status: 'blocked' },
      ].sort((a, b) => a.card_code.localeCompare(b.card_code)),
    );
    // The Task 2 trigger still refuses an access change without a version bump.
    await expect(
      sync.query(`UPDATE auth.person SET status = 'blocked' WHERE ext_ref = $1`, [o.ref]),
    ).rejects.toThrow(/version must increase/);
    await expect(
      sync.query(`UPDATE auth.person SET mobile = $2 WHERE ext_ref = $1`, [o.ref, testMobile()]),
    ).rejects.toThrow(/version must increase/);
  });

  it('an e-mail change alone is held with notice but keeps sessions and devices, also when it applies (Ruling 49 amended 09-12)', async () => {
    const f = await firm();
    const o = await owner(f);
    const p0 = await person(o.ref);
    await addDevice(p0?.id);
    const t0 = new Date();
    const res = await apply(
      upsert(o.ref, 2, {
        mobile: o.mobile,
        email: 'new-address@example.com',
        memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
      }),
      { now: t0 },
    );
    expect(res.outcome).toBe('held');
    expect((await outbox()).filter((m) => m.params['change'] === 'contact_change')).toHaveLength(1);
    expect((await person(o.ref))?.version).toBe(p0?.version);
    expect(await deviceCount(p0?.id)).toBe(1);
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    const p1 = await person(o.ref);
    expect(p1).toMatchObject({ email: 'new-address@example.com', mobile: o.mobile });
    expect(p1?.version).toBe(p0?.version);
    expect(await deviceCount(p0?.id)).toBe(1);
  });

  it('a held Owner role on a store the person was not in applies without a sign-out (Ruling 49 amended 09-12)', async () => {
    const f = await firm();
    await owner(f); // f already has a user: a new Owner there is held
    const g = await firm();
    const r = ref();
    const mobile = testMobile();
    await apply(
      upsert(r, 1, { mobile, memberships: [{ cardCode: g, role: 'owner', status: 'active' }] }),
    );
    const v0 = (await person(r))?.version ?? 0;
    const t0 = new Date();
    expect(
      (
        await apply(
          upsert(r, 2, {
            mobile,
            memberships: [
              { cardCode: g, role: 'owner', status: 'active' },
              { cardCode: f, role: 'owner', status: 'active' },
            ],
          }),
          { now: t0 },
        )
      ).outcome,
    ).toBe('held');
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    expect((await person(r))?.version).toBe(v0);
    expect((await memberships(r)).map((m) => m.card_code).sort()).toEqual([f, g].sort());
  });

  it('an identical resend is applied and keeps sessions (Ruling 49)', async () => {
    const f = await firm();
    const o = await owner(f);
    const p0 = await person(o.ref);
    await addDevice(p0?.id);
    const same = upsert(o.ref, 2, {
      mobile: o.mobile,
      memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
    });
    expect(await apply(same)).toEqual({ outcome: 'applied' });
    expect((await person(o.ref))?.version).toBe(p0?.version);
    expect(await deviceCount(p0?.id)).toBe(1);
    // The seq still moved: the same event again is stale.
    expect(await seqOf(o.ref)).toBe(2);
    expect(await apply(same)).toEqual({ outcome: 'rejected', reason: 'stale' });
  });

  it('a held Owner change keeps sessions until it applies (Ruling 49)', async () => {
    const f = await firm();
    await owner(f);
    const r = ref();
    const mobile = testMobile();
    await apply(
      upsert(r, 1, { mobile, memberships: [{ cardCode: f, role: 'viewer', status: 'active' }] }),
    );
    const v0 = (await person(r))?.version ?? 0;
    const t0 = new Date();
    expect(
      (
        await apply(
          upsert(r, 2, { mobile, memberships: [{ cardCode: f, role: 'owner', status: 'active' }] }),
          { now: t0 },
        )
      ).outcome,
    ).toBe('held');
    expect((await person(r))?.version).toBe(v0);
    expect(await memberships(r)).toEqual([{ card_code: f, role: 'viewer', status: 'active' }]);
    expect(await jobs().applyDueChanges(new Date(t0.getTime() + 24 * HOUR + 1000))).toBe(1);
    expect((await person(r))?.version).toBe(v0 + 1);
    expect(await memberships(r)).toEqual([{ card_code: f, role: 'owner', status: 'active' }]);
  });

  it('more than 10 blocks in an hour raise one severity-1 alert', async () => {
    const f = await firm();
    const people: { ref: string; mobile: string }[] = [];
    for (let i = 0; i < 12; i++) {
      const r = ref();
      const mobile = testMobile();
      // Spread over days so the new-user cap (10 per 24 h) is not what this test meets.
      await apply(
        upsert(r, 1, { mobile, memberships: [{ cardCode: f, role: 'viewer', status: 'active' }] }),
        {
          now: new Date(Date.now() - 25 * HOUR - i * 3 * HOUR),
        },
      );
      people.push({ ref: r, mobile });
    }
    for (const p of people)
      await apply(
        upsert(p.ref, 2, {
          mobile: p.mobile,
          status: 'blocked',
          memberships: [{ cardCode: f, role: 'viewer', status: 'active' }],
        }),
      );
    const mass = (await alerts()).filter((a) => a.code === 'provisioning_mass_block');
    expect(mass).toHaveLength(1);
    expect(mass[0]?.severity).toBe(1);
  });

  it('logout_all for an unknown person is rejected', async () => {
    expect(await apply({ type: 'user.logout_all', personRef: 'PU-NOBODY', seq: 1 })).toEqual({
      outcome: 'rejected',
      reason: 'unknown_person',
    });
  });
});

describe('applyEvent: unlock myGroNext login (Ruling 391)', () => {
  /** A live new-device lock, a trusted-lane lock, burns and lock history on the number. */
  async function lockNumber(mobile: string): Promise<void> {
    await admin.query(
      `INSERT INTO otp.number_lock (mobile, trusted, locked_until)
       VALUES ($1, false, now() + interval '1 hour'), ($1, true, now() + interval '15 minutes')`,
      [mobile],
    );
    await admin.query(
      `INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
       SELECT gen_random_uuid(), now(), $1, false FROM generate_series(1, 3)`,
      [mobile],
    );
    await admin.query(
      `INSERT INTO otp.lock_log (at, mobile, trusted, seconds) VALUES (now(), $1, false, 900)`,
      [mobile],
    );
  }
  const otpRows = async (mobile: string) => {
    const r = await admin.query<{ n: string }>(
      `SELECT (SELECT count(*) FROM otp.number_lock WHERE mobile = $1)
            + (SELECT count(*) FROM otp.burnt_code WHERE mobile = $1)
            + (SELECT count(*) FROM otp.lock_log WHERE mobile = $1) AS n`,
      [mobile],
    );
    return Number(r.rows[0]?.n);
  };

  it('lifts both lanes, keeps sessions and devices, and audits who, when and the number', async () => {
    const f = await firm();
    const o = await owner(f);
    const p = await person(o.ref);
    await addDevice(p?.id);
    await lockNumber(o.mobile);
    const at = new Date();
    const r = await apply(
      { type: 'user.unlock_login', personRef: o.ref, seq: 2, unlockedBy: 'bo.sda@gronext.in' },
      { now: at, eventId: '00000000-0000-4000-8000-0000000003a1' },
    );
    expect(r).toEqual({ outcome: 'applied' });
    expect(await otpRows(o.mobile)).toBe(0);
    // Not a sign-out: the version and the trusted device stay.
    expect((await person(o.ref))?.version).toBe(p?.version);
    expect(await deviceCount(p?.id)).toBe(1);
    expect(await seqOf(o.ref)).toBe(2);

    const audit = await admin.query<{ at: Date; detail: Record<string, unknown> }>(
      `SELECT at, detail FROM audit.event WHERE action = 'provisioning.unlock_login'`,
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]?.at.getTime()).toBe(at.getTime());
    expect(audit.rows[0]?.detail).toEqual({
      eventId: '00000000-0000-4000-8000-0000000003a1',
      personRef: o.ref,
      personId: p?.id,
      mobileLast4: o.mobile.slice(-4),
      unlockedBy: 'bo.sda@gronext.in',
      wasLocked: true,
      burnt: 3,
    });
    // The whole number is never in the audit.
    expect(JSON.stringify(audit.rows[0]?.detail)).not.toContain(o.mobile.slice(-10));
    const ev = await admin.query<{ type: string; outcome: string; reason: string }>(
      `SELECT type, outcome, reason FROM provisioning.event WHERE person_ref = $1 AND type = 'user.unlock_login'`,
      [o.ref],
    );
    expect(ev.rows).toEqual([
      { type: 'user.unlock_login', outcome: 'applied', reason: 'unlock_login' },
    ]);

    // A number that is not locked: applied, recorded as such, still audited.
    expect(
      await apply({ type: 'user.unlock_login', personRef: o.ref, seq: 3, unlockedBy: 'bo.sda' }),
    ).toEqual({ outcome: 'applied' });
    const again = await admin.query<{ reason: string }>(
      `SELECT reason FROM provisioning.event WHERE person_ref = $1 AND type = 'user.unlock_login'
        ORDER BY received_at DESC, reason LIMIT 1`,
      [o.ref],
    );
    expect(again.rows[0]?.reason).toBe('unlock_login:not_locked');
  });

  it('stale, unknown or malformed unlocks change nothing', async () => {
    const f = await firm();
    const o = await owner(f);
    await lockNumber(o.mobile);
    expect(
      await apply({ type: 'user.unlock_login', personRef: o.ref, seq: 1, unlockedBy: 'x' }),
    ).toEqual({ outcome: 'rejected', reason: 'stale' });
    expect(
      await apply({ type: 'user.unlock_login', personRef: 'PU-NOBODY', seq: 9, unlockedBy: 'x' }),
    ).toEqual({ outcome: 'rejected', reason: 'unknown_person' });
    expect(await otpRows(o.mobile)).toBe(6);
    const { ProvisioningEvent } = await import('../src/provisioning/contract.js');
    for (const bad of [
      { type: 'user.unlock_login', personRef: o.ref, seq: 2 },
      { type: 'user.unlock_login', personRef: o.ref, seq: 2, unlockedBy: ' ' },
      { type: 'user.unlock_login', personRef: o.ref, seq: 2, unlockedBy: 'a', mobile: '+91' },
    ])
      expect(ProvisioningEvent.safeParse(bad).success).toBe(false);
  });

  it('only portal_sync may run the unlock; the API roles cannot', async () => {
    for (const role of ['portal_api', 'portal_auth', 'portal_sync']) {
      const can = await admin.query<{ ok: boolean }>(
        `SELECT has_function_privilege($1, 'auth.unlock_number(text)', 'EXECUTE') AS ok`,
        [role],
      );
      expect(can.rows[0]?.ok, role).toBe(role === 'portal_sync');
    }
  });
});

describe('applyEvent: status list', () => {
  it('status list blocks but never unblocks', async () => {
    const f = await firm();
    const a = await owner(f);
    const g = await firm();
    const b = await owner(g);
    await apply(
      upsert(b.ref, 2, {
        mobile: b.mobile,
        status: 'blocked',
        memberships: [{ cardCode: g, role: 'owner', status: 'active' }],
      }),
    );
    const va = (await person(a.ref))?.version ?? 0;
    const res = await apply({
      type: 'status.list',
      generatedAt: new Date().toISOString(),
      users: [
        { personRef: a.ref, seq: 1, status: 'blocked' },
        { personRef: b.ref, seq: 9, status: 'active' },
        { personRef: 'PU-UNKNOWN', seq: 1, status: 'blocked' },
      ],
    });
    expect(res.outcome).toBe('applied');
    expect((await person(a.ref))?.status).toBe('blocked');
    expect((await person(a.ref))?.version).toBe(va + 1);
    expect((await person(b.ref))?.status).toBe('blocked');
    expect(await person('PU-UNKNOWN')).toBeUndefined();
    // The list is recorded, which feeds the watchdog.
    const ev = await admin.query<{ type: string }>(
      `SELECT type FROM provisioning.event WHERE type = 'status.list'`,
    );
    expect(ev.rowCount).toBe(1);
  });
});

describe('jobs', () => {
  it('the Owner-loss log is purged after 30 days', async () => {
    const f = await firm();
    const o = await owner(f);
    const oId = (await person(o.ref))?.id;
    const firmId = (
      await admin.query<{ id: string }>('SELECT id FROM core.firm WHERE card_code = $1', [f])
    ).rows[0]?.id;
    const now = new Date();
    for (const days of [31, 29])
      await admin.query(
        `INSERT INTO provisioning.membership_block (person_id, firm_id, role, at, reason)
         VALUES ($1, $2, 'owner', $3, 'block')`,
        [oId, firmId, new Date(now.getTime() - days * 24 * HOUR)],
      );
    expect(await jobs().purgeOwnerLossLog(now)).toBe(1);
    const left = await admin.query('SELECT 1 FROM provisioning.membership_block');
    expect(left.rowCount).toBe(1);
  });

  it('watchdog alerts once when no status list for 2h', async () => {
    const t0 = new Date();
    await apply({ type: 'status.list', generatedAt: t0.toISOString(), users: [] }, { now: t0 });
    const j = jobs();
    expect(await j.statusListWatchdog(new Date(t0.getTime() + 2 * HOUR - 60_000))).toBe(false);
    expect(await j.statusListWatchdog(new Date(t0.getTime() + 2 * HOUR + 60_000))).toBe(true);
    expect(await j.statusListWatchdog(new Date(t0.getTime() + 2 * HOUR + 6 * 60_000))).toBe(false);
    expect((await alerts()).map((a) => [a.severity, a.code])).toEqual([
      [2, 'provisioning_status_list_missing'],
    ]);
    // Once per 2 h: it may fire again after that.
    expect(await j.statusListWatchdog(new Date(t0.getTime() + 4 * HOUR + 2 * 60_000))).toBe(true);
    // A fresh list ends it.
    const t1 = new Date(t0.getTime() + 5 * HOUR);
    await apply({ type: 'status.list', generatedAt: t1.toISOString(), users: [] }, { now: t1 });
    expect(await j.statusListWatchdog(new Date(t1.getTime() + 60_000))).toBe(false);
  });

  it('digest masks mobiles', async () => {
    const f = await firm();
    const o = await owner(f);
    await apply(
      upsert(ref(), 1, { memberships: [{ cardCode: 'C-NOPE', role: 'viewer', status: 'active' }] }),
    );
    const mail = new FakeMailer();
    expect(
      await jobs(mail, ['digest@example.com']).sendDailyDigest(new Date(Date.now() + 60_000)),
    ).toBe(true);
    expect(mail.sent).toHaveLength(1);
    const text = mail.sent[0]?.text ?? '';
    expect(mail.sent[0]?.to).toEqual(['digest@example.com']);
    expect(text).toContain(o.ref);
    expect(text).toContain(`******${o.mobile.slice(-4)}`);
    expect(text).not.toContain(o.mobile.slice(-10));
    expect(text).toMatch(/user\.upsert\s+applied\s+1/);
    expect(text).toMatch(/user\.upsert\s+quarantined\s+1/);
    expect(text).toContain('firm_not_activated');
    // No recipients configured: nothing to send.
    expect(await jobs(new FakeMailer(), []).sendDailyDigest(new Date())).toBe(false);
  });
});
