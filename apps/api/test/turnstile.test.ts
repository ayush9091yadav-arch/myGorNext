import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CloudflareTurnstileVerifier,
  FakeTurnstileVerifier,
  TURNSTILE,
  type TurnstileVerifier,
} from '../src/auth/turnstile.js';
import { createLogger } from '../src/logger.js';
import { makeApp } from './helpers.js';

const TOKEN = 'tok-0123456789-abcdefghij-SECRETISH';
const SECRET = 'sec-9876543210-zyxwvutsrq';
const HOST = 'my.gronext.in';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that never touches the network: records the call and answers as told. */
function fakeFetch(answer: (signal: AbortSignal | undefined) => Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer(init?.signal ?? undefined);
  }) as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

function capture() {
  const lines: string[] = [];
  return { lines, log: createLogger({ write: (s: string) => void lines.push(s) }, 'debug') };
}

function verifier(
  answer: (signal: AbortSignal | undefined) => Promise<Response>,
  timeoutMs?: number,
) {
  const f = fakeFetch(answer);
  const c = capture();
  const v = new CloudflareTurnstileVerifier({
    secret: SECRET,
    hostnames: [HOST],
    fetch: f.fn,
    log: c.log,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  return { v, calls: f.calls, lines: c.lines };
}

const ok = { success: true, action: 'otp_request', hostname: HOST, 'error-codes': [] };

describe('Turnstile verifier', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('success with action otp_request and an allowed hostname is true', async () => {
    const { v, calls } = verifier(() => json(ok));
    expect(await v.verify(TOKEN, '203.0.113.9')).toBe(true);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe(SITEVERIFY);
    expect(call?.init?.method).toBe('POST');
    const body = new URLSearchParams(String(call?.init?.body));
    expect(body.get('secret')).toBe(SECRET);
    expect(body.get('response')).toBe(TOKEN);
    expect(body.get('remoteip')).toBe('203.0.113.9');
    expect(body.get('idempotency_key')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it.each([
    ['wrong action', () => json({ ...ok, action: 'login' })],
    ['missing action', () => json({ success: true, hostname: HOST })],
    ['wrong hostname', () => json({ ...ok, hostname: 'evil.example' })],
    [
      'success:false',
      () => json({ ...ok, success: false, 'error-codes': ['invalid-input-response'] }),
    ],
    ['success "true" as a string', () => json({ ...ok, success: 'true' })],
    ['HTTP 500', () => json(ok, 500)],
    ['bad JSON', () => Promise.resolve(new Response('<html>oops', { status: 200 }))],
    ['fetch throws', () => Promise.reject(new Error('network down'))],
  ] as const)('%s is false (fail closed)', async (_, answer) => {
    const { v } = verifier(answer);
    expect(await v.verify(TOKEN, '203.0.113.9')).toBe(false);
  });

  it('timeout after 5 s is false and aborts the request', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const { v } = verifier(
      (signal) =>
        new Promise<Response>((_, reject) => {
          signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        }),
    );
    const result = v.verify(TOKEN, '203.0.113.9');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe(false);
    expect(aborted).toBe(true);
  });

  it('a fetch that ignores the abort still yields false at the timeout', async () => {
    const { v } = verifier(() => new Promise<Response>(() => undefined), 20);
    expect(await v.verify(TOKEN, '203.0.113.9')).toBe(false);
  });

  it('the body never appears in logs', async () => {
    const answers = [
      () => json(ok),
      () => json({ ...ok, success: false, 'error-codes': ['timeout-or-duplicate'] }),
      () => json({ ...ok, hostname: 'evil.example' }),
      () => json(ok, 500),
      () => Promise.resolve(new Response(`not json ${TOKEN}`)),
      () => Promise.reject(new Error(`boom ${TOKEN} ${SECRET}`)),
    ];
    const all: string[] = [];
    for (const a of answers) {
      const { v, lines } = verifier(a);
      await v.verify(TOKEN, '203.0.113.9');
      all.push(...lines);
    }
    const out = all.join('');
    expect(out).toContain('turnstile'); // failures are logged ...
    for (const secret of [TOKEN, SECRET, 'idempotency_key', 'remoteip'])
      expect(out).not.toContain(secret); // ... without the request body
  });

  it('hostnames are compared case-insensitively', async () => {
    const v = new CloudflareTurnstileVerifier({
      secret: SECRET,
      hostnames: ['My.GroNext.in'],
      fetch: fakeFetch(() => json({ ...ok, hostname: 'MY.gronext.IN' })).fn,
    });
    expect(await v.verify(TOKEN, '203.0.113.9')).toBe(true);
  });

  it('fake accepts only fake-pass', async () => {
    const fake = new FakeTurnstileVerifier();
    expect(await fake.verify('fake-pass', '127.0.0.1')).toBe(true);
    for (const t of ['', 'fake-pass ', 'FAKE-PASS', 'fake', TOKEN, 'XXXX.DUMMY.TOKEN.XXXX'])
      expect(await fake.verify(t, '127.0.0.1')).toBe(false);
  });

  it('the module picks the verifier from cfg.turnstile.mode', async () => {
    const fake = await makeApp({ NODE_ENV: 'test', TURNSTILE_MODE: 'fake' });
    try {
      expect(fake.get<TurnstileVerifier>(TURNSTILE)).toBeInstanceOf(FakeTurnstileVerifier);
    } finally {
      await fake.close();
    }
    const real = await makeApp({
      TURNSTILE_MODE: 'cloudflare',
      TURNSTILE_SECRET: SECRET,
      TURNSTILE_HOSTNAMES: HOST,
    });
    try {
      expect(real.get<TurnstileVerifier>(TURNSTILE)).toBeInstanceOf(CloudflareTurnstileVerifier);
    } finally {
      await real.close();
    }
  });
});
