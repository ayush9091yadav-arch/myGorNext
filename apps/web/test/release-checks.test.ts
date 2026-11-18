import { describe, expect, it } from 'vitest';
import { contactProblem, privacyProblem, turnstileKeyProblem } from '../release-checks';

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

describe('help number at build time', () => {
  it('a release build refuses the placeholder number', () => {
    expect(contactProblem('production', '+910000000000')).toMatch(/placeholder/);
    expect(contactProblem('production', '+91 00000 00000')).toMatch(/placeholder/);
    expect(contactProblem('production', '+917926000000')).toBeNull();
  });

  it('a release build needs a real Indian number', () => {
    expect(contactProblem('production', '12345')).toMatch(/\+91/);
  });

  it('check, dev and test builds allow the placeholder', () => {
    expect(contactProblem('check', '+910000000000')).toBeNull();
    expect(contactProblem('development', '+910000000000')).toBeNull();
  });
});

describe('privacy notice at build time', () => {
  const full = { version: 'v', en: 'e', gu: 'g', hi: 'h', dataContact: 'privacy@gronext.in' };

  it('a release build refuses a notice without the named data contact', () => {
    expect(privacyProblem('production', { ...full, dataContact: '' })).toMatch(/dataContact/);
    expect(privacyProblem('production', { ...full, dataContact: '  ' })).toMatch(/dataContact/);
  });

  it('a release build refuses a notice missing its Gujarati or Hindi text', () => {
    expect(privacyProblem('production', { ...full, gu: '' })).toMatch(/gu/);
    expect(privacyProblem('production', { ...full, hi: '' })).toMatch(/hi/);
  });

  it('a complete notice passes; check and dev builds allow the placeholders', () => {
    expect(privacyProblem('production', full)).toBeNull();
    expect(privacyProblem('check', { ...full, dataContact: '', gu: '' })).toBeNull();
  });
});
