import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { createLogger } from '../src/logger.js';

function capture() {
  const lines: string[] = [];
  return { lines, stream: { write: (s: string) => void lines.push(s) } };
}

describe('logger', () => {
  it('logger redacts sensitive fields', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({
      req: { headers: { cookie: '__Host-sid=abc' } },
      otp: '12345678',
      mobile: '+919876543210',
    });
    const out = lines.join('');
    for (const secret of ['abc', '12345678', '9876543210']) expect(out).not.toContain(secret);
    expect(out).toContain('******3210');
  });

  it('redacts authorization, set-cookie, nested otp/code and masks nested mobile', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({
      req: { headers: { authorization: 'Bearer tok123' }, body: { otp: '999111' } },
      res: { headers: { 'set-cookie': '__Host-sid=zzz' } },
      body: { code: 'c0de77', mobile: '9876543210' },
    });
    const out = lines.join('');
    for (const secret of ['tok123', '999111', 'zzz', 'c0de77', '9876543210'])
      expect(out).not.toContain(secret);
    expect(out).toContain('******3210');
  });

  it('request serializer drops headers and the query string', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({
      req: { method: 'GET', url: '/v1/a?mobile=9876543210', headers: { cookie: 'k=v' } },
    });
    const out = lines.join('');
    expect(out).not.toContain('9876543210');
    expect(out).not.toContain('k=v');
    expect(out).toContain('/v1/a');
  });

  it('masks email/phone/msisdn and redacts token-like keys at any depth, case-insensitive', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({
      user: { Email: 'someone@example.com', Phone: '9876543210', MSISDN: '9123456789' },
      a: { b: { c: { otp: '5550001', refreshToken: 'rt-secret-1', password: 'pw-1' } } },
      x: { accessToken: 'at-1', clientSecret: 'cs-1', Cookie: 'ck-1', authorization: 'au-1' },
      otpCode: '424242',
    });
    const out = lines.join('');
    for (const s of [
      'someone',
      '9876543210',
      '9123456789',
      '5550001',
      'rt-secret-1',
      'pw-1',
      'at-1',
      'cs-1',
      'ck-1',
      'au-1',
      '424242',
    ])
      expect(out).not.toContain(s);
    expect(out).toContain('******.com');
    expect(out).toContain('******3210');
    expect(out).toContain('******6789');
  });

  it('keeps err.code but redacts code under body', () => {
    const { lines, stream } = capture();
    const err = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
    createLogger(stream).info({
      err,
      req: { body: { code: 'secretcode1' } },
      body: { code: 'secretcode2' },
    });
    const out = lines.join('');
    expect(out).toContain('ECONNREFUSED');
    expect(out).not.toContain('secretcode');
  });

  it('logs Error objects with message and stack', () => {
    const { lines, stream } = capture();
    createLogger(stream).error({ err: new Error('boom') }, 'failed');
    const rec = JSON.parse(lines.join('')) as { err: { message: string; stack: string } };
    expect(rec.err.message).toBe('boom');
    expect(rec.err.stack).toContain('boom');
  });

  it('request log lines keep method, url and statusCode', async () => {
    const { lines, stream } = capture();
    const app = await makeApp({}, stream);
    try {
      await app.inject({ method: 'GET', url: '/v1/health?mobile=9876543210' });
    } finally {
      await app.close();
    }
    const recs = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const inc = recs.find((r) => r['msg'] === 'incoming request');
    const done = recs.find((r) => r['msg'] === 'request completed');
    expect(inc?.['req']).toMatchObject({ method: 'GET', url: '/v1/health' });
    expect(done?.['res']).toMatchObject({ statusCode: 200 });
    expect(lines.join('')).not.toContain('9876543210');
  });

  it('masks class instances (DTOs) too', () => {
    class Dto {
      mobile = '9876543210';
      email = 'someone@example.com';
      otp = '777888';
      nested = { phone: '9123456789' };
    }
    const { lines, stream } = capture();
    createLogger(stream).info({ dto: new Dto() });
    const out = lines.join('');
    for (const s of ['9876543210', 'someone', '777888', '9123456789']) expect(out).not.toContain(s);
    expect(out).toContain('******3210');
  });

  it('masks Error own properties but keeps message, stack and code', () => {
    const err = Object.assign(new Error('upstream failed'), {
      code: 'ECONNREFUSED',
      email: 'someone@example.com',
      config: { headers: { authorization: 'Bearer abc999' } },
    });
    const { lines, stream } = capture();
    createLogger(stream).error({ err }, 'failed');
    const out = lines.join('');
    expect(out).not.toContain('someone');
    expect(out).not.toContain('abc999');
    const rec = JSON.parse(out) as { err: { message: string; stack: string; code: string } };
    expect(rec.err.message).toBe('upstream failed');
    expect(rec.err.stack).toContain('upstream failed');
    expect(rec.err.code).toBe('ECONNREFUSED');
  });

  it('leaves booleans alone and masks keys containing phone anywhere', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({ mobileVerified: false, userPhone: '9876543210' });
    const rec = JSON.parse(lines.join('')) as Record<string, unknown>;
    expect(rec['mobileVerified']).toBe(false);
    expect(rec['userPhone']).toBe('******3210');
  });

  it('survives cycles', () => {
    const a: Record<string, unknown> = { mobile: '9876543210' };
    a['self'] = a;
    const { lines, stream } = capture();
    createLogger(stream).info({ a });
    expect(lines.join('')).not.toContain('9876543210');
  });

  class Holder {
    mobile = '9876543210';
  }
  const leakErr = () =>
    Object.assign(new Error('e'), { email: 'a@b.com', headers: { authorization: 'LEAKTOK' } });
  const cases: [string, (log: ReturnType<typeof createLogger>) => void][] = [
    [
      'body with raw/log keys',
      (l) => l.info({ body: { raw: 1, log: 1, otp: '123456', mobile: '9876543210' } }),
    ],
    ['phones array', (l) => l.info({ phones: ['9876543210'] })],
    ['email object', (l) => l.info({ email: { primary: 'a@b.com' } })],
    ['error under other key', (l) => l.info({ error: leakErr() })],
    ['nested ctx.err', (l) => l.info({ ctx: { err: leakErr() } })],
    ['child bindings', (l) => l.child({ mobile: '9876543210', user: new Holder() }).info('x')],
  ];
  it.each(cases)('no leaks: %s', (_name, run) => {
    const { lines, stream } = capture();
    run(createLogger(stream));
    const out = lines.join('');
    expect(out.length).toBeGreaterThan(0);
    for (const s of ['123456', '9876543210', 'a@b.com', 'LEAKTOK']) expect(out).not.toContain(s);
  });
});
