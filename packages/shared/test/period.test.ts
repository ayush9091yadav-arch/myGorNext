import { describe, expect, it } from 'vitest';
import { DATA_START, clampDate, periodPresets, rangeProblem } from '../src/index.js';

describe('statement periods (Ruling 212)', () => {
  it('presets for a mid-year day', () => {
    const p = periodPresets('2026-11-21');
    expect(p.map((x) => x.label)).toEqual([
      'This month',
      'Last month',
      'This quarter',
      'This financial year',
      'Last financial year',
    ]);
    expect(p[0]!.range).toEqual({ from: '2026-11-01', to: '2026-11-21' });
    expect(p[2]!.range).toEqual({ from: '2026-10-01', to: '2026-11-21' });
    expect(p[4]!.range).toEqual({ from: '2025-04-01', to: '2026-03-31' });
  });
  it('words for a period that cannot be applied', () => {
    expect(rangeProblem('2026-01-01', '2026-02-01', DATA_START, '2026-11-20', 'yesterday')).toMatch(
      /^Statement starts/,
    );
    expect(rangeProblem('2026-05-01', '2026-11-21', DATA_START, '2026-11-20', 'yesterday')).toBe(
      'Choose a date up to yesterday, 20-11-2026.',
    );
    expect(rangeProblem('2026-06-01', '2026-05-01', DATA_START, '2026-11-20')).toMatch(
      /on or before/,
    );
    expect(rangeProblem('2026-05-01', '2026-06-01', DATA_START, '2026-11-20')).toBe('');
    expect(clampDate('2025-01-01', DATA_START, '2026-11-20')).toBe(DATA_START);
  });
});
