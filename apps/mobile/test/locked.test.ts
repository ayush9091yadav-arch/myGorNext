import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NUMBER_LOCKED_COPY, NUMBER_LOCKED_TITLE } from '@mygronext/shared';
import {
  isNumberLocked,
  loginReducer,
  resendFailure,
  verifyFailure,
  waitOf,
} from '../src/login/logic';

const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', 'login', f), 'utf8');

/** Shaped like src/api/client ApiError (that module needs expo, which node cannot load). */
const apiError = (code: string, retryAfterSeconds?: number) =>
  Object.assign(new Error(code), {
    name: 'ApiError',
    code,
    details: retryAfterSeconds === undefined ? undefined : { retryAfterSeconds },
  });

describe('wait screens (Rulings 57, 391)', () => {
  it('only login_locked is a locked number', () => {
    expect(isNumberLocked(apiError('login_locked'))).toBe(true);
    for (const code of ['rate_limited', 'login_paused', 'otp_wrong', 'network'])
      expect(isNumberLocked(apiError(code))).toBe(false);
    expect(isNumberLocked(new Error('login_locked'))).toBe(false);
    expect(isNumberLocked(undefined)).toBe(false);
  });

  it('locked, a limit past the 1-minute gap and a pause open a wait screen with the retry time', () => {
    expect(waitOf(apiError('login_locked', 900))).toEqual({ kind: 'locked', seconds: 900 });
    expect(waitOf(apiError('rate_limited', 720))).toEqual({ kind: 'limited', seconds: 720 });
    expect(waitOf(apiError('login_paused', 61))).toEqual({ kind: 'paused', seconds: 61 });
    expect(waitOf(apiError('rate_limited', 45))).toBeNull();
    expect(waitOf(new Error('login_locked'))).toBeNull();
  });

  it('the copy has no "24 hours" and is shared with the web', () => {
    expect(NUMBER_LOCKED_TITLE).toBe('Number locked');
    expect(NUMBER_LOCKED_COPY).toBe(
      'Too many wrong tries, so this number is locked for a short while. Wait, or call GroNext to unlock it now.',
    );
    expect(src('LockedStep.tsx')).not.toMatch(/24 hours|sales team/);
  });

  it('the wait screen counts down live, calls GroNext and offers both actions', () => {
    const s = src('LockedStep.tsx');
    expect(s).toContain('LOGIN_WAIT_TITLE[wait.kind]');
    expect(s).toContain('LOGIN_WAIT_COPY[wait.kind]');
    expect(s).toMatch(/retryCountdown\(left\)/);
    expect(s).toMatch(/setInterval\(\(\) => setNow\(Date\.now\(\)\), 1000\)/);
    expect(s).toMatch(/Linking\.openURL\(callUrl\(\)\)/);
    expect(s).toContain('label={CALL_GRONEXT_LABEL}');
    expect(s).toContain('label="Use another number"');
    expect(s).toContain('label="Try again"');
  });

  it('Sign in and Resend route a lock to the wait screen (behaviour)', () => {
    const wait = { kind: 'locked' as const, seconds: 14_400 };
    expect(verifyFailure(apiError('login_locked', 14_400))).toEqual({ kind: 'locked', wait });
    expect(resendFailure(apiError('login_locked', 14_400))).toEqual({ kind: 'locked', wait });
    expect(
      loginReducer({ step: 'code', mobile: '9825000000' }, { type: 'locked', wait, at: 0 }),
    ).toEqual({ step: 'locked', mobile: '9825000000', wait, until: 14_400_000 });
  });

  it('wiring check only (not behaviour): Get code sends a wait to the wait screen', () => {
    expect(src('PhoneStep.tsx')).toMatch(/if \(wait !== null\) onLocked\(wait, digits\)/);
  });
});
