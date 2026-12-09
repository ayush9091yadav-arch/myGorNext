import { z } from 'zod';

/**
 * Device info (push reach, owner 08-12-2026): what the app tells the API about itself so staff
 * can see which stores can get push and why not (docs/push-contract.md, "Device info"). The API
 * stores the latest values per trusted device. They are the phone's own words: used for staff
 * reports only, never for a security decision or for what is sent.
 */
export const DEVICE_PUSH_PERMISSIONS = ['granted', 'denied', 'undetermined', 'unknown'] as const;
export type DevicePushPermission = (typeof DEVICE_PUSH_PERMISSIONS)[number];

export const DeviceInfoBody = z.strictObject({
  /** `x.y.z` (the store version; expo `version`). */
  appVersion: z.string().regex(/^[0-9]{1,4}(\.[0-9]{1,4}){1,3}$/),
  /** The native build number (iOS CFBundleVersion, Android versionCode), when the app knows it. */
  build: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,20}$/)
    .nullable(),
  /** The over-the-air update running now (expo-updates updateId, a UUID); null for the bundled one. */
  updateId: z.uuid().nullable(),
  /** The native runtime the OTA update is made for. */
  runtimeVersion: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,40}$/)
    .nullable(),
  os: z.enum(['ios', 'android']),
  osVersion: z
    .string()
    .regex(/^[A-Za-z0-9._ -]{1,30}$/)
    .nullable(),
  /**
   * The phone's maker and model as JavaScript can read them (Android: Platform.constants
   * Manufacturer and Model; iOS: "Apple" and "iPhone" or "iPad", the exact model needs a native
   * module). Optional: apps before 1.0.2 do not send them. For the staff device name only.
   */
  maker: z
    .string()
    .regex(/^[A-Za-z0-9._ +()/-]{1,30}$/)
    .nullable()
    .optional(),
  model: z
    .string()
    .regex(/^[A-Za-z0-9._ +()/-]{1,40}$/)
    .nullable()
    .optional(),
  /** This build can do push at all (extra.push). */
  pushCapable: z.boolean(),
  /** The system's notification permission as the phone reports it; unknown when it cannot say. */
  pushPermission: z.enum(DEVICE_PUSH_PERMISSIONS),
});
export type DeviceInfoBody = z.infer<typeof DeviceInfoBody>;

/** Rows older than this are "stale" in the staff report (the app reports on every open). */
export const DEVICE_INFO_STALE_DAYS = 14;

/** Why a phone can or cannot get push, for the staff report's summary (one state per device). */
export const DEVICE_PUSH_STATES = [
  'on',
  'not_asked',
  'denied',
  'granted_not_registered',
  'build_cannot',
  'unknown',
  'not_reported',
] as const;
export type DevicePushState = (typeof DEVICE_PUSH_STATES)[number];

export const DEVICE_PUSH_STATE_TEXT: Readonly<Record<DevicePushState, string>> = {
  on: 'push on (registered)',
  not_asked: 'can get push, not asked yet',
  denied: 'can get push, the phone said no',
  granted_not_registered: 'allowed on the phone, not registered',
  build_cannot: 'this build cannot get push',
  unknown: 'permission unknown',
  not_reported: 'no report (older app, not opened since)',
};

/** What a device's report and its push row say, in one word. Pure. */
export function devicePushState(
  report: { pushCapable: boolean; pushPermission: DevicePushPermission } | null,
  registered: boolean,
): DevicePushState {
  if (registered) return 'on';
  if (report === null) return 'not_reported';
  if (!report.pushCapable) return 'build_cannot';
  switch (report.pushPermission) {
    case 'undetermined':
      return 'not_asked';
    case 'denied':
      return 'denied';
    case 'granted':
      return 'granted_not_registered';
    default:
      return 'unknown';
  }
}
