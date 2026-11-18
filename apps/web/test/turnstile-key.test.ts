import { describe, expect, it } from 'vitest';
import { turnstileKeyProblem } from '../turnstile-key';

const TEST_KEY = '1x00000000000000000000AA';
const REAL = '0x4AAAAAAABkMYinukE8nzYS';

describe('turnstile site key at build time', () => {
  it('a release build needs a real key', () => {
    expect(turnstileKeyProblem('production', undefined)).toMatch(/VITE_TURNSTILE_SITE_KEY/);
    expect(turnstileKeyProblem('production', '')).toMatch(/VITE_TURNSTILE_SITE_KEY/);
    expect(turnstileKeyProblem('production', TEST_KEY)).toMatch(/test key/);
    expect(turnstileKeyProblem('production', '2x00000000000000000000AB')).toMatch(/test key/);
    expect(turnstileKeyProblem('production', REAL)).toBeNull();
  });

  it('the check build (the gate) uses the test key only', () => {
    expect(turnstileKeyProblem('check', TEST_KEY)).toBeNull();
    expect(turnstileKeyProblem('check', REAL)).toMatch(/test key/);
    expect(turnstileKeyProblem('check', undefined)).toMatch(/test key/);
  });

  it('dev and test runs need nothing', () => {
    expect(turnstileKeyProblem('development', undefined)).toBeNull();
    expect(turnstileKeyProblem('test', undefined)).toBeNull();
  });
});
