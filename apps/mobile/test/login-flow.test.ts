import { describe, expect, it } from 'vitest';
import { wrongCodeMessage } from '@mygronext/shared';
import {
  codeAction,
  completeFailure,
  INITIAL_LOGIN,
  loginReducer,
  resendFailure,
  turnstileCancelled,
  verifyFailure,
  type LoginState,
} from '../src/login/logic';

/**
 * Code I2 (final review): the app's step transitions as pure functions, tested by behaviour
 * instead of by reading the source. LoginScreen and CodeStep only apply what these return.
 */

/** Shaped like src/api/client ApiError (that module needs expo, which node cannot load). */
const apiError = (code: string, details?: { triesLeft?: number; retryAfterSeconds?: number }) =>
  Object.assign(new Error(code), { name: 'ApiError', code, details });

const FIRM = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };
const PRIVACY = { version: 'pilot-1', en: 'x', gu: '', hi: '', dataContact: '' };

describe('loginReducer', () => {
  it('number -> code -> privacy -> firm -> done', () => {
    let s: LoginState = INITIAL_LOGIN;
    expect(s).toEqual({ step: 'phone', mobile: '' });
    s = loginReducer(s, { type: 'sent', mobile: '9825000000' });
    expect(s).toEqual({ step: 'code', mobile: '9825000000' });
    s = loginReducer(s, { type: 'step', step: { next: 'privacy', privacy: PRIVACY } });
    expect(s).toMatchObject({ step: 'privacy', privacy: PRIVACY, mobile: '9825000000' });
    s = loginReducer(s, {
      type: 'step',
      step: { next: 'pick_firm', firms: [FIRM, { ...FIRM, id: 'x' }] },
    });
    expect(s).toMatchObject({ step: 'pick_firm' });
    s = loginReducer(s, { type: 'step', step: { next: 'done', firm: FIRM } });
    expect(s).toMatchObject({ step: 'done', firm: FIRM });
  });

  it('back keeps the number and carries a hint; "Use another number" clears it', () => {
    const code: LoginState = { step: 'code', mobile: '9825000000' };
    expect(loginReducer(code, { type: 'back' })).toEqual({ step: 'phone', mobile: '9825000000' });
    expect(loginReducer(code, { type: 'back', hint: 'h' })).toEqual({
      step: 'phone',
      mobile: '9825000000',
      hint: 'h',
    });
    const wait = { kind: 'locked' as const, seconds: 900 };
    const locked = loginReducer(code, { type: 'locked', wait, at: 1_000 });
    expect(locked).toEqual({ step: 'locked', mobile: '9825000000', wait, until: 901_000 });
    // From the number step, the number typed (never sent) is kept for "Try again".
    expect(
      loginReducer(INITIAL_LOGIN, { type: 'locked', wait, at: 0, mobile: '9825011111' }),
    ).toMatchObject({ step: 'locked', mobile: '9825011111' });
    expect(loginReducer(locked, { type: 'back' })).toEqual({ step: 'phone', mobile: '9825000000' });
    expect(loginReducer(locked, { type: 'other' })).toEqual({ step: 'phone', mobile: '' });
  });
});

describe('after a failed Sign in (verify)', () => {
  it('login_locked opens the locked screen', () => {
    expect(verifyFailure(apiError('login_locked', { retryAfterSeconds: 900 }))).toEqual({
      kind: 'locked',
      wait: { kind: 'locked', seconds: 900 },
    });
    expect(verifyFailure(apiError('login_paused', { retryAfterSeconds: 60 }))).toEqual({
      kind: 'locked',
      wait: { kind: 'paused', seconds: 60 },
    });
  });
  it('a wrong code with tries left shakes and clears; with none, the boxes close', () => {
    expect(verifyFailure(apiError('otp_wrong', { triesLeft: 2 }))).toEqual({
      kind: 'wrong',
      text: wrongCodeMessage(2),
    });
    expect(verifyFailure(apiError('otp_wrong', { triesLeft: 0 }))).toEqual({
      kind: 'new',
      text: wrongCodeMessage(0),
    });
  });
  it('otp_expired closes the boxes and offers a new code', () => {
    expect(verifyFailure(apiError('otp_expired'))).toEqual({
      kind: 'new',
      text: 'This code has expired. Send a new code to continue.',
    });
  });
  it('anything else is one plain sentence and the boxes clear', () => {
    expect(verifyFailure(apiError('rate_limited', { retryAfterSeconds: 120 }))).toEqual({
      kind: 'note',
      text: 'Too many code requests for now. Try again in 2 minutes.',
    });
    expect(verifyFailure(new Error('boom'))).toEqual({
      kind: 'note',
      text: 'The security check did not finish. Try again.',
    });
  });
});

describe('after a failed resend', () => {
  it('the partner closed the security check: nothing changes, no message', () => {
    expect(resendFailure(turnstileCancelled())).toEqual({ kind: 'quiet' });
  });
  it('login_locked opens the locked screen; a limit says when to try again', () => {
    expect(resendFailure(apiError('login_locked', { retryAfterSeconds: 3600 }))).toEqual({
      kind: 'locked',
      wait: { kind: 'locked', seconds: 3600 },
    });
    // Code I2: the code already sent still works, so a limit stays on the step as a note.
    expect(resendFailure(apiError('rate_limited', { retryAfterSeconds: 7200 }))).toEqual({
      kind: 'note',
      text: 'Too many code requests for now. Try again in 2 hours.',
    });
  });
});

describe('after a failed complete (privacy or firm)', () => {
  it('login_ticket_missing goes back to the number with the reason', () => {
    expect(completeFailure(apiError('login_ticket_missing'))).toEqual({
      kind: 'phone',
      hint: 'This sign-in has timed out. Enter your number again.',
    });
  });
  it('anything else stays on the step with a message', () => {
    expect(completeFailure(apiError('privacy_required'))).toEqual({
      kind: 'error',
      text: 'Something went wrong on our side. Try again.',
    });
  });
});

describe('the code step main button (code I1)', () => {
  it('Sign in needs all 8 digits', () => {
    expect(codeAction('code', 60, 7, false)).toEqual({
      label: 'Sign in',
      disabled: true,
      action: 'verify',
    });
    expect(codeAction('code', 60, 8, false)).toEqual({
      label: 'Sign in',
      disabled: false,
      action: 'verify',
    });
  });
  it('codes used up inside the minute: "Send a new code" waits with the countdown', () => {
    expect(codeAction('new', 23, 0, false)).toEqual({
      label: 'Send a new code in 0:23',
      disabled: true,
      action: 'none',
    });
    expect(codeAction('new', 0, 0, false)).toEqual({
      label: 'Send a new code',
      disabled: false,
      action: 'resend',
    });
  });
});
