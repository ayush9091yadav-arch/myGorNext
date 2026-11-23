import { describe, expect, it } from 'vitest';
import {
  CALL_GRONEXT_LABEL,
  LOGIN_WAIT_COPY,
  LOGIN_WAIT_TITLE,
  loginWaitFor,
  NUMBER_LOCKED_COPY,
  OTP_DAILY_CODES,
  OTP_GLOBAL_DAILY_CAP,
  OTP_GLOBAL_WARN_PERCENTS,
  OTP_LOCK_STEPS_SECONDS,
  OTP_LOCK_WINDOW_SECONDS,
  otpLockSeconds,
  retryCountdown,
  secondsLeft,
  waitUntil,
} from '../src/index.js';

describe('Ruling 391: softer login limits (kept in step with migration 041)', () => {
  it('the lock escalates 15 min, 1 h, 4 h and never goes longer', () => {
    expect(OTP_LOCK_STEPS_SECONDS).toEqual([900, 3600, 14_400]);
    expect([0, 1, 2, 3, 9].map(otpLockSeconds)).toEqual([900, 3600, 14_400, 14_400, 14_400]);
    expect(OTP_LOCK_WINDOW_SECONDS).toBe(86_400);
    expect(Math.max(...OTP_LOCK_STEPS_SECONDS)).toBeLessThan(OTP_LOCK_WINDOW_SECONDS);
  });

  it('10 codes a day per number, a global cap of 2000 with warnings at 70 and 90 %', () => {
    expect(OTP_DAILY_CODES).toBe(10);
    expect(OTP_GLOBAL_DAILY_CAP).toBe(2000);
    expect(OTP_GLOBAL_WARN_PERCENTS).toEqual([70, 90]);
  });
});

describe('wait screens (Ruling 391)', () => {
  it('locked and paused always open a wait screen; a limit only past the 1-minute gap', () => {
    expect(loginWaitFor('login_locked', 900)).toEqual({ kind: 'locked', seconds: 900 });
    expect(loginWaitFor('login_locked')).toEqual({ kind: 'locked', seconds: null });
    expect(loginWaitFor('login_paused', 120.4)).toEqual({ kind: 'paused', seconds: 120 });
    expect(loginWaitFor('rate_limited', 45)).toBeNull();
    expect(loginWaitFor('rate_limited', 60)).toBeNull();
    expect(loginWaitFor('rate_limited', 61)).toEqual({ kind: 'limited', seconds: 61 });
    expect(loginWaitFor('rate_limited')).toBeNull();
    expect(loginWaitFor('otp_wrong', 900)).toBeNull();
  });

  it('the countdown says the exact time left, minutes rounded up', () => {
    expect(retryCountdown(null)).toBe('Try again later.');
    expect(retryCountdown(0)).toBe('You can try again now.');
    expect(retryCountdown(-5)).toBe('You can try again now.');
    expect(retryCountdown(1)).toBe('Try again in 1 sec');
    expect(retryCountdown(45)).toBe('Try again in 45 sec');
    expect(retryCountdown(58.2)).toBe('Try again in 59 sec');
    expect(retryCountdown(59.2)).toBe('Try again in 1 min');
    expect(retryCountdown(60)).toBe('Try again in 1 min');
    expect(retryCountdown(61)).toBe('Try again in 2 min');
    expect(retryCountdown(12 * 60)).toBe('Try again in 12 min');
    expect(retryCountdown(11 * 60 + 1)).toBe('Try again in 12 min');
    expect(retryCountdown(3599)).toBe('Try again in 1 h');
    expect(retryCountdown(3600)).toBe('Try again in 1 h');
    expect(retryCountdown(3601)).toBe('Try again in 1 h 1 min');
    expect(retryCountdown(4 * 3600 - 1)).toBe('Try again in 4 h');
    expect(retryCountdown(3 * 3600 + 20 * 60)).toBe('Try again in 3 h 20 min');
  });

  it('the countdown runs from the moment the answer arrived', () => {
    const until = waitUntil({ kind: 'locked', seconds: 900 }, 1_000_000);
    expect(until).toBe(1_900_000);
    expect(secondsLeft(until, 1_000_000)).toBe(900);
    expect(secondsLeft(until, 1_000_000 + 180_500)).toBe(720);
    expect(retryCountdown(secondsLeft(until, 1_000_000 + 180_500))).toBe('Try again in 12 min');
    expect(secondsLeft(until, 2_000_000)).toBe(0);
    expect(waitUntil({ kind: 'paused', seconds: null }, 5)).toBeNull();
    expect(secondsLeft(null, 5)).toBeNull();
  });

  it('copy: no "24 hours", every screen offers a call to GroNext', () => {
    expect(NUMBER_LOCKED_COPY).toBe(
      'Too many wrong tries, so this number is locked for a short while. Wait, or call GroNext to unlock it now.',
    );
    expect(LOGIN_WAIT_TITLE).toEqual({
      locked: 'Number locked',
      limited: 'Too many codes',
      paused: 'Sign-in paused',
    });
    for (const copy of Object.values(LOGIN_WAIT_COPY)) {
      expect(copy).not.toMatch(/24|hours|partner portal/i);
      expect(copy).toMatch(/call GroNext/);
    }
    expect(CALL_GRONEXT_LABEL).toBe('Call GroNext');
  });
});
