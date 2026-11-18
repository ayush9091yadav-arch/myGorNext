/**
 * The words a login alert may carry (security I2 and M3, final review). The API builds the
 * device label from these only; the worker refuses any other label before it sends an alert.
 */
export const DEVICE_BROWSERS = [
  'Chrome',
  'Edge',
  'Firefox',
  'Safari',
  'Samsung Internet',
  'Opera',
] as const;
export const DEVICE_OSES = [
  'iPhone',
  'iPad',
  'Android',
  'Windows',
  'ChromeOS',
  'macOS',
  'Linux',
] as const;
export const UNKNOWN_DEVICE = 'Unknown device';

const LABELS: ReadonlySet<string> = new Set([
  UNKNOWN_DEVICE,
  ...DEVICE_BROWSERS,
  ...DEVICE_OSES.map((o) => `Browser on ${o}`),
  ...DEVICE_BROWSERS.flatMap((b) => DEVICE_OSES.map((o) => `${b} on ${o}`)),
]);

/** True for a label `deviceLabel()` can produce, and for nothing else. */
export const isDeviceLabel = (s: string): boolean => LABELS.has(s);

/** A city name as plain text: letters, spaces, dots and hyphens, starting with a letter, ≤ 40. */
export function plainCity(s: string | null | undefined): string | null {
  const v = (s ?? '').trim();
  return v.length > 0 && v.length <= 40 && /^\p{L}[\p{L} .-]*$/u.test(v) ? v : null;
}
