import { describe, expect, it, test } from 'vitest';
import {
  codeDigitsFromPaste,
  duration,
  loginHint,
  phoneProblem,
  formatMobileDisplay,
  formatResendTimer,
  maskMobileForCode,
  normaliseMobile,
  wrongCodeMessage,
} from '../src/index.js';

describe('login input helpers', () => {
  test('normalises pasted mobiles and codes', () => {
    for (const s of ['+91 98250 00000', '098250 00000', '91-98250-00000', '9825000000'])
      expect(normaliseMobile(s)).toBe('9825000000');
    expect(codeDigitsFromPaste('1234 5678')).toEqual([...'12345678']);
    expect(codeDigitsFromPaste('Your code is 12345678.')).toEqual([...'12345678']);
    expect(maskMobileForCode('9825000000')).toBe('+91 98250 ••••0');
    expect(formatResendTimer(60)).toBe('Resend code in 1:00');
  });

  test('normaliseMobile keeps at most 10 digits and does not strip a 10-digit number', () => {
    expect(normaliseMobile('98250000001234')).toBe('9825000000');
    expect(normaliseMobile('9198250000')).toBe('9198250000');
    expect(normaliseMobile('')).toBe('');
    expect(normaliseMobile('98250')).toBe('98250');
  });

  test('codeDigitsFromPaste keeps at most 8 digits', () => {
    expect(codeDigitsFromPaste('1234567890')).toEqual([...'12345678']);
    expect(codeDigitsFromPaste('no digits')).toEqual([]);
  });

  test('formatMobileDisplay puts a space after five digits', () => {
    expect(formatMobileDisplay('9825000000')).toBe('98250 00000');
    expect(formatMobileDisplay('98250')).toBe('98250');
    expect(formatMobileDisplay('982')).toBe('982');
  });

  test('wrongCodeMessage', () => {
    expect(wrongCodeMessage(2)).toBe('That code is not right. 2 tries left.');
    expect(wrongCodeMessage(1)).toBe('That code is not right. 1 try left.');
    expect(wrongCodeMessage(0)).toBe(
      '3 wrong tries, so this code no longer works. Send a new code to continue.',
    );
  });

  test('formatResendTimer pads seconds', () => {
    expect(formatResendTimer(9)).toBe('Resend code in 0:09');
    expect(formatResendTimer(0)).toBe('Resend code in 0:00');
  });
});

describe('phoneProblem and loginHint (shared by the web and the app)', () => {
  it('checks the number on tap', () => {
    expect(phoneProblem('')).toBe('Enter your 10-digit mobile number.');
    expect(phoneProblem('5825000000')).toBe('Indian mobile numbers start with 6, 7, 8 or 9.');
    expect(phoneProblem('98250')).toBe('Enter all 10 digits of your mobile number.');
    expect(phoneProblem('9825000000')).toBe('');
  });

  it('one plain sentence per error code', () => {
    expect(loginHint('rate_limited', 120)).toBe(
      'Too many requests from this connection. Try again in 2 minutes.',
    );
    expect(loginHint('login_locked')).toBe(
      'Too many tries, so sign-in is paused for this number. Try again later.',
    );
    expect(loginHint('region_blocked')).toBe(
      'Sign-in to the partner portal works only from India.',
    );
    expect(loginHint('turnstile')).toBe('The security check did not finish. Try again.');
    expect(loginHint('whatever')).toBe('Something went wrong on our side. Try again.');
    expect(duration(45)).toBe('45 seconds');
    expect(duration(61)).toBe('2 minutes');
  });
});
