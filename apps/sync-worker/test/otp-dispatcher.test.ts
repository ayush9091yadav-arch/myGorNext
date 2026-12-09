import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { generateOtp, OtpDispatcher } from '../src/notify/otp-dispatcher.js';
import { FakeWhatsAppSender, SendFailed } from '../src/notify/whatsapp.js';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

const sha256 = (b: Buffer): Buffer => createHash('sha256').update(b).digest();

let auth: pg.Pool;
let sync: pg.Pool;
let admin: pg.Pool;
let seed: Seeder;
let release: () => Promise<void>;
let n = 0;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_otp');
  release = db.release;
  auth = new pg.Pool({ connectionString: db.urls.AUTH, max: 2 });
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
  seed = new Seeder(sync);
});

afterAll(async () => {
  await seed.close();
  await Promise.all([auth.end(), sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  // This file owns its database: reset every OTP counter and pause.
  await admin.query(
    'TRUNCATE otp.challenge, otp.request_log, otp.fail_log, otp.number_lock, otp.network_pause, audit.alert',
  );
  await admin.query('UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL');
});

/** A registered partner: active person with an active membership on an active firm. */
async function partner(): Promise<string> {
  const firm = await seed.firm();
  const p = await seed.person();
  await seed.membership(p.id, firm, 'owner');
  return p.mobile;
}

async function request(mobile: string): Promise<Buffer> {
  const binding = sha256(randomBytes(32));
  n++;
  const r = await auth.query<{ outcome: string }>(
    'SELECT * FROM auth.request_otp($1, $2, $3, $4, NULL)',
    [mobile, `ip-otp-${n}`, `net-otp-${n}`, binding],
  );
  expect(r.rows[0]?.outcome).toBe('accepted');
  return binding;
}

async function verify(mobile: string, binding: Buffer, code: string): Promise<string | undefined> {
  const r = await auth.query<{ outcome: string }>(
    'SELECT * FROM auth.verify_otp($1, $2, $3, NULL)',
    [mobile, binding, code],
  );
  return r.rows[0]?.outcome;
}

function memoryLog() {
  const lines: string[] = [];
  const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
  return { log, text: () => lines.join('\n') };
}

describe('generateOtp', () => {
  it('is 6 digits, zero-padded', () => {
    for (let i = 0; i < 200; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
  });
});

describe('OtpDispatcher', () => {
  it('dispatcher sends one 6-digit code and the API path verifies it', async () => {
    const mobile = await partner();
    const binding = await request(mobile);
    const fake = new FakeWhatsAppSender();
    const d = new OtpDispatcher({ pool: sync, sender: fake, log: memoryLog().log });
    expect(await d.runOnce()).toBe(1);
    expect(fake.messages).toHaveLength(1);
    const msg = fake.messages[0];
    expect(msg?.to).toBe(mobile);
    expect(msg?.kind).toBe('auth_code');
    expect(msg?.code).toMatch(/^\d{6}$/);
    // Nothing more to claim: the code goes out once.
    expect(await d.runOnce()).toBe(0);
    expect(fake.messages).toHaveLength(1);
    expect(await verify(mobile, binding, msg?.code ?? '')).toBe('ok');
  });

  it('migration 093: sent_at is set once the code is handed to the provider, and stays empty on a failed send', async () => {
    const sentAt = async (mobile: string) =>
      (
        await admin.query<{ sent_at: Date | null }>(
          'SELECT sent_at FROM otp.challenge WHERE mobile = $1 ORDER BY created_at DESC LIMIT 1',
          [mobile],
        )
      ).rows[0]?.sent_at;
    const ok = await partner();
    await request(ok);
    expect(await sentAt(ok)).toBeNull();
    await new OtpDispatcher({
      pool: sync,
      sender: new FakeWhatsAppSender(),
      log: memoryLog().log,
    }).runOnce();
    expect(await sentAt(ok)).toBeInstanceOf(Date);
    const bad = await partner();
    await request(bad);
    const failing = new FakeWhatsAppSender();
    failing.failWith(new SendFailed(500));
    await new OtpDispatcher({ pool: sync, sender: failing, log: memoryLog().log }).runOnce();
    expect(await sentAt(bad)).toBeNull();
  });

  it('an unregistered number gets no send', async () => {
    const fake = new FakeWhatsAppSender();
    await request(`+9170${String(Date.now()).slice(-8)}`);
    expect(
      await new OtpDispatcher({ pool: sync, sender: fake, log: memoryLog().log }).runOnce(),
    ).toBe(0);
    expect(fake.messages).toHaveLength(0);
  });

  it('security M1: a failed send marks the challenge failed but keeps it live; a guess is just wrong', async () => {
    const mobile = await partner();
    const binding = await request(mobile);
    const fake = new FakeWhatsAppSender();
    fake.failWith(new SendFailed(500));
    expect(
      await new OtpDispatcher({ pool: sync, sender: fake, log: memoryLog().log }).runOnce(),
    ).toBe(1);
    const c = await admin.query<{ send_state: string; status: string }>(
      'SELECT send_state, status FROM otp.challenge WHERE mobile = $1',
      [mobile],
    );
    // Voiding it would answer 'expired' for registered numbers only (an enumeration oracle).
    expect(c.rows).toEqual([{ send_state: 'failed', status: 'live' }]);
    expect(await verify(mobile, binding, '123456')).toBe('wrong');
  });

  it('codes are never logged', async () => {
    const m = memoryLog();
    const ok = await partner();
    await request(ok);
    const okFake = new FakeWhatsAppSender();
    await new OtpDispatcher({ pool: sync, sender: okFake, log: m.log }).runOnce();
    const bad = await partner();
    await request(bad);
    const badFake = new FakeWhatsAppSender();
    // A provider error that echoes the request must not reach the log either.
    badFake.failWith(new Error(`refused ${bad}`));
    await new OtpDispatcher({ pool: sync, sender: badFake, log: m.log }).runOnce();
    const code = okFake.messages[0]?.code ?? '';
    expect(code).toMatch(/^\d{6}$/);
    const text = m.text();
    expect(text).toContain('otp sent');
    expect(text).toContain('otp send failed');
    // standalone digit run: a 6-digit code can match by chance inside other digits
    expect(text).not.toMatch(new RegExp(`(?<!\\d)${code}(?!\\d)`));
    expect(text).not.toContain(ok.slice(1));
    expect(text).not.toContain(bad.slice(1));
    expect(text).not.toContain(ok.slice(-10));
    expect(text).not.toContain(bad.slice(-10));
  });

  it('LISTEN otp_send wakes the dispatcher without waiting for the poll', async () => {
    const mobile = await partner();
    const fake = new FakeWhatsAppSender();
    const listener = new pg.Client({
      connectionString: (sync.options as { connectionString: string }).connectionString,
    });
    const d = new OtpDispatcher({ pool: sync, sender: fake, log: memoryLog().log, pollMs: 60_000 });
    await d.start(listener);
    try {
      await request(mobile);
      const deadline = Date.now() + 3000;
      while (fake.messages.length === 0 && Date.now() < deadline)
        await new Promise((r) => setTimeout(r, 20));
      expect(fake.messages).toHaveLength(1);
    } finally {
      await d.stop();
    }
  });

  it('sign-in speed: otp_warm opens the provider connection, at most once in the gap, and sends nothing', async () => {
    let warms = 0;
    const fake = new FakeWhatsAppSender();
    const sender = Object.assign(fake, {
      warm: async () => {
        warms += 1;
      },
    });
    let t = 0;
    const listener = new pg.Client({
      connectionString: (sync.options as { connectionString: string }).connectionString,
    });
    const d = new OtpDispatcher({
      pool: sync,
      sender,
      log: memoryLog().log,
      pollMs: 60_000,
      warmGapMs: 3000,
      now: () => t,
    });
    await d.start(listener);
    try {
      // What the API sends before its Turnstile check (login.service warmSender).
      await auth.query("SELECT pg_catalog.pg_notify('otp_warm', '')");
      const deadline = Date.now() + 3000;
      while (warms === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      expect(warms).toBe(1);
      d.warm(); // within the gap: nothing
      expect(warms).toBe(1);
      t = 3000;
      d.warm();
      expect(warms).toBe(2);
      expect(fake.messages).toHaveLength(0);
    } finally {
      await d.stop();
    }
    d.warm(); // stopped: nothing
    expect(warms).toBe(2);
  });

  it('the sent log carries providerMs (milliseconds only)', async () => {
    const mobile = await partner();
    const fake = new FakeWhatsAppSender();
    const mem = memoryLog();
    await request(mobile);
    await new OtpDispatcher({ pool: sync, sender: fake, log: mem.log }).runOnce();
    const sent = mem
      .text()
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l['msg'] === 'otp sent');
    expect(typeof sent?.['providerMs']).toBe('number');
  });
});
