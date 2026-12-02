import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

// The full logger suite lives in apps/api (the two files are byte-identical); this proves the
// worker's own copy redacts Postgres error details too (security review 30-11).
describe('sync-worker logger', () => {
  it('Postgres error detail/where/hint/query/parameters never reach the log', () => {
    const lines: string[] = [];
    const pg = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      detail: 'Key (mobile)=(+919876543210) already exists.',
      where: 'PL/pgSQL function 9876543210',
      hint: 'try 9876543210',
      internalQuery: 'SELECT 9876543210',
      query: 'INSERT INTO auth.person (mobile) VALUES ($1) -- 9876543210',
      parameters: ['+919876543210'],
    });
    createLogger({ write: (s: string) => void lines.push(s) }).error({ err: pg }, 'failed');
    const out = lines.join('');
    expect(out).not.toContain('9876543210');
    const rec = JSON.parse(out) as { err: Record<string, unknown> };
    for (const k of ['detail', 'where', 'hint', 'internalQuery', 'query', 'parameters'])
      expect(rec.err[k], k).toBe('[Redacted]');
    expect(rec.err['code']).toBe('23505');
  });
});
