import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NUMBER_LOCKED_COPY, NUMBER_LOCKED_TITLE } from '@mygronext/shared';
import { isNumberLocked, loginReducer, resendFailure, verifyFailure } from '../src/login/logic';

const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', 'login', f), 'utf8');

/** Shaped like src/api/client ApiError (that module needs expo, which node cannot load). */
const apiError = (code: string) => Object.assign(new Error(code), { name: 'ApiError', code });

describe('number lock (Ruling 57)', () => {
  it('only login_locked opens the locked screen', () => {
    expect(isNumberLocked(apiError('login_locked'))).toBe(true);
    for (const code of ['rate_limited', 'login_paused', 'otp_wrong', 'network'])
      expect(isNumberLocked(apiError(code))).toBe(false);
    expect(isNumberLocked(new Error('login_locked'))).toBe(false);
    expect(isNumberLocked(undefined)).toBe(false);
  });

  it('the copy is the design locked screen, shared with the web', () => {
    expect(NUMBER_LOCKED_TITLE).toBe('Number locked');
    expect(NUMBER_LOCKED_COPY).toBe(
      'Too many wrong tries. This number is locked for 24 hours. Call the sales team to unlock.',
    );
  });

  it('the locked screen uses the shared copy, the shared call link and both actions', () => {
    const s = src('LockedStep.tsx');
    expect(s).toContain('NUMBER_LOCKED_TITLE');
    expect(s).toContain('NUMBER_LOCKED_COPY');
    expect(s).toMatch(/Linking\.openURL\(callUrl\(\)\)/);
    expect(s).toContain('label="Call sales team"');
    expect(s).toContain('label="Use another number"');
  });

  it('Sign in and Resend route login_locked to the locked screen (behaviour)', () => {
    expect(verifyFailure(apiError('login_locked'))).toEqual({ kind: 'locked' });
    expect(resendFailure(apiError('login_locked'))).toEqual({ kind: 'locked' });
    expect(loginReducer({ step: 'code', mobile: '9825000000' }, { type: 'locked' })).toEqual({
      step: 'locked',
      mobile: '9825000000',
    });
  });

  it('wiring check only (not behaviour): Get code sends login_locked to the locked screen', () => {
    expect(src('PhoneStep.tsx')).toMatch(/isNumberLocked\(err\)\) onLocked\(\)/);
  });
});
