import { describe, expect, it } from 'vitest';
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
});
