import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { FakeMailer } from '../src/notify/mailer.js';
import { applyEvent, type ApplyResult } from '../src/provisioning/apply.js';
import type { ProvisioningEvent, UserUpsert } from '../src/provisioning/contract.js';
import { ProvisioningJobs } from '../src/provisioning/jobs.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';

let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined });
const HOUR = 3_600_000;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_prov');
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
  o: { eventId?: string; now?: Date } = {},
): Promise<ApplyResult> {
  const c = await sync.connect();
  try {
    return await applyEvent(c, o.eventId ?? randomUUID(), ev, o.now ?? new Date(), { keyId: 'k1' });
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
      provision_seq: '1',
      display_name: 'New Person',
    });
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

  it('every applied change raises person.version', async () => {
    const f = await firm();
    const g = await firm();
    const o = await owner(f);
    const versions = [(await person(o.ref))?.version ?? 0];
    const steps: UserUpsert[] = [
      // display name
      upsert(o.ref, 2, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [{ cardCode: f, role: 'owner', status: 'active' }],
      }),
      // a second firm (this person is its first Owner)
      upsert(o.ref, 3, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [
          { cardCode: f, role: 'owner', status: 'active' },
          { cardCode: g, role: 'owner', status: 'active' },
        ],
      }),
      // role change other than to Owner
      upsert(o.ref, 4, {
        mobile: o.mobile,
        displayName: 'Renamed',
        memberships: [
          { cardCode: f, role: 'owner', status: 'active' },
          { cardCode: g, role: 'viewer', status: 'active' },
        ],
      }),
    ];
    for (const ev of steps) {
      expect((await apply(ev)).outcome).toBe('applied');
      versions.push((await person(o.ref))?.version ?? 0);
    }
    expect((await apply({ type: 'user.logout_all', personRef: o.ref, seq: 5 })).outcome).toBe(
      'applied',
    );
    versions.push((await person(o.ref))?.version ?? 0);
    for (let i = 1; i < versions.length; i++) expect(versions[i]).toBe((versions[i - 1] ?? 0) + 1);
    expect(await memberships(o.ref)).toEqual(
      [
        { card_code: f, role: 'owner', status: 'active' },
        { card_code: g, role: 'viewer', status: 'active' },
      ].sort((a, b) => a.card_code.localeCompare(b.card_code)),
    );
    // The Task 2 trigger: a change without a version bump is refused outright.
    await expect(
      sync.query(`UPDATE auth.person SET display_name = 'x' WHERE ext_ref = $1`, [o.ref]),
    ).rejects.toThrow(/version must increase/);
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
