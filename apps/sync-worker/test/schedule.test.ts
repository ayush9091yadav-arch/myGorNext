import { describe, expect, it } from 'vitest';
import { msUntilIst } from '../src/schedule.js';

const MIN = 60_000;

describe('msUntilIst', () => {
  it('purge runs at 03:00 IST, which is 21:30 UTC the day before', () => {
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:00:00Z'))).toBe(30 * MIN);
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:30:00Z'))).toBe(24 * 60 * MIN);
    expect(msUntilIst(3, 0, Date.parse('2026-11-18T21:31:00Z'))).toBe(24 * 60 * MIN - MIN);
  });

  it('08:00 IST from 12:00 IST is 20 hours away', () => {
    expect(msUntilIst(8, 0, Date.parse('2026-11-18T06:30:00Z'))).toBe(20 * 60 * MIN);
  });
});
