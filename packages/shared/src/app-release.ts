import { z } from 'zod';

/**
 * The app's version on every request (Ruling 225) and the screenshot audit body (Ruling 221).
 * Plain `x.y.z` only, so the API can compare without a semver library.
 */
export const APP_VERSION_HEADER = 'x-app-version';
/** The API's answer when the app is older than `MIN_APP_VERSION` (HTTP 426). */
export const APP_UPGRADE_REQUIRED = 'app_upgrade_required';

const VERSION_RE = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

/** `[major, minor, patch]`, or null when the text is not a plain x.y.z version. */
export function parseAppVersion(v: unknown): [number, number, number] | null {
  if (typeof v !== 'string') return null;
  const m = VERSION_RE.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when `v` is older than `min`; an unreadable `v` counts as older (fail closed). */
export function appVersionBelow(v: unknown, min: string): boolean {
  const want = parseAppVersion(min);
  if (want === null) throw new Error('min version must be x.y.z');
  const got = parseAppVersion(v);
  if (got === null) return true;
  for (let i = 0; i < 3; i += 1) {
    if (got[i]! !== want[i]!) return got[i]! < want[i]!;
  }
  return false;
}

/** The protected screens a screenshot may be reported from (Rulings 220, 221, 264). */
export const SCREEN_CAPTURE_SCREENS = [
  'home',
  'shop',
  'product',
  'offers',
  'outstanding',
  // Retired (Ruling 399): no ledger screen any more; still accepted from an older build.
  'ledger',
  'documents',
  'account',
  // Plan 13 (Ruling 264): the cart and order screens (prices, order values, the ship-to).
  'cart',
  'order_review',
  'order_sent',
  'orders',
  'order',
  // Ruling 400: the Wish List (prices for the price roles).
  'wishlist',
] as const;
export const CaptureScreen = z.enum(SCREEN_CAPTURE_SCREENS);
export type CaptureScreen = z.infer<typeof CaptureScreen>;

export const ScreenCaptureBody = z.strictObject({
  screen: CaptureScreen,
  platform: z.enum(['android', 'ios']),
});
export type ScreenCaptureBody = z.infer<typeof ScreenCaptureBody>;

/** At most this many screenshot events are written per session per hour (Ruling 221). */
export const SCREEN_CAPTURE_HOURLY_CAP = 20;
