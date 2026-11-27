import { describe, expect, it } from 'vitest';
import { progressRatio, schemeProgressOf } from '../src/index.js';

describe('scheme progress slot (owner 27-11)', () => {
  it('holds the ratio to 0..1', () => {
    expect(progressRatio(0.4)).toBe(0.4);
    expect(progressRatio(-1)).toBe(0);
    expect(progressRatio(3)).toBe(1);
    expect(progressRatio(Number.NaN)).toBe(0);
  });
  it('nothing without a real title and figure', () => {
    expect(schemeProgressOf(null)).toBeNull();
    expect(schemeProgressOf({ title: ' ', progress: 0.5 })).toBeNull();
    expect(schemeProgressOf({ title: 'Buy 4 more for 1 free', progress: Number.NaN })).toBeNull();
    expect(schemeProgressOf({ title: ' Buy 4 more for 1 free ', progress: 1.4 })).toEqual({
      title: 'Buy 4 more for 1 free',
      progress: 1,
    });
  });
});
