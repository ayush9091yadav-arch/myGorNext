/** Input helpers for the partner portal login screens (web and app). Display and parsing only. */
import { OTP_TRIES_PER_CODE } from './auth.js';

/** Strip non-digits; drop a leading 91 from 12 digits or a leading 0 from 11; keep the first 10. */
export function normaliseMobile(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

/** `98250 00000`: a space after the fifth digit. */
export function formatMobileDisplay(digits: string): string {
  return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}

/** `+91 98250 ••••0`: shows the first five and the last digit. */
export function maskMobileForCode(digits: string): string {
  return `+91 ${digits.slice(0, 5)} ••••${digits.slice(-1)}`;
}

/** Every digit in pasted text, at most 8. */
export function codeDigitsFromPaste(text: string): string[] {
  return [...text.replace(/\D/g, '')].slice(0, 8);
}

/** The design's wording (direction F); the main button then reads "Send a new code". */
export function wrongCodeMessage(triesLeft: number): string {
  if (triesLeft <= 0)
    return `${OTP_TRIES_PER_CODE} wrong tries, so this code no longer works. Send a new code to continue.`;
  return `That code is not right. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`;
}

/** `Resend code in 1:00`, `Resend code in 0:09` (Ruling 56). */
export function formatResendTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `Resend code in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
