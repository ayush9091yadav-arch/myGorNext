import { describe, expect, test } from 'vitest';
import {
  codeDigitsFromPaste,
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
    expect(formatResendTimer(60)).toBe('Resend in 1:00');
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
    expect(wrongCodeMessage(2)).toBe('That code is not right. 2 tries left on this code.');
    expect(wrongCodeMessage(1)).toBe('That code is not right. 1 try left on this code.');
    expect(wrongCodeMessage(0)).toBe('This code no longer works. Tap Resend code for a new one.');
  });

  test('formatResendTimer pads seconds', () => {
    expect(formatResendTimer(9)).toBe('Resend in 0:09');
    expect(formatResendTimer(0)).toBe('Resend in 0:00');
  });
});
