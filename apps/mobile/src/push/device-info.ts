import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { DeviceInfoBody, type DevicePushPermission } from '@mygronext/shared';
import { Platform } from 'react-native';
import { apiPut } from '../api/client';
import { z } from 'zod';
import { devicePushPermission, pushCapable } from './push';

/**
 * Device info (push reach, owner 08-12-2026): tells the API which build this phone runs and what
 * its notification state is, so staff can see which stores can get push and why not
 * (docs/push-contract.md, "Device info"). Sent after sign-in and when the app comes to the front,
 * at most every 30 minutes unless something changed. Never throws, never blocks the screen, never
 * carries a token or a person's data.
 *
 * Only JS that every 1.1.0 build already has is used (expo-constants, expo-updates,
 * the push provider): no new native module, so an over-the-air update can carry this.
 * The native build number is not readable without expo-application (a native module); the report
 * sends the number from the app config, which an update's config may overwrite, so `runtimeVersion`
 * (the native runtime of the binary) is the reliable marker of which binary this is.
 */
export const DEVICE_INFO_PATH = '/device-info';
/** The same report is not sent again within this time. */
export const DEVICE_INFO_EVERY_MS = 30 * 60_000;

const clean = (v: unknown, re: RegExp): string | null =>
  typeof v === 'string' && re.test(v) ? v : null;

/**
 * The phone's maker and model from what JavaScript can read without a native module. Android:
 * Platform.constants Manufacturer and Model (Brand when the maker is missing). iOS: "Apple" and
 * "iPhone" or "iPad" (interfaceIdiom); the exact model (iPhone 15) needs a native module.
 */
export function phoneModel(os: 'ios' | 'android'): { maker: string | null; model: string | null } {
  const c = (Platform as { constants?: Record<string, unknown> }).constants ?? {};
  const re = /^[A-Za-z0-9._ +()/-]{1,40}$/;
  if (os === 'ios') {
    const idiom = c['interfaceIdiom'];
    return {
      maker: 'Apple',
      model: idiom === 'pad' ? 'iPad' : idiom === 'phone' ? 'iPhone' : null,
    };
  }
  const maker = clean(c['Manufacturer'] ?? c['Brand'], re)?.slice(0, 30) ?? null;
  const model = clean(c['Model'], re);
  return { maker: maker && /^[A-Za-z0-9._ +()/-]{1,30}$/.test(maker) ? maker : null, model };
}

/** The report as the phone knows it now. Pure but for the reads; `permission` is passed in. */
export function buildDeviceInfo(permission: DevicePushPermission): DeviceInfoBody | null {
  const os = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : null;
  const version = Constants.expoConfig?.version;
  if (os === null || typeof version !== 'string') return null;
  const cfg = Constants.expoConfig;
  const build =
    os === 'ios'
      ? cfg?.ios?.buildNumber
      : cfg?.android?.versionCode === undefined
        ? undefined
        : String(cfg.android.versionCode);
  const body = {
    appVersion: version,
    build: clean(build, /^[A-Za-z0-9._-]{1,20}$/),
    updateId: clean(Updates.updateId, /^[0-9a-f-]{36}$/i)?.toLowerCase() ?? null,
    runtimeVersion: clean(Updates.runtimeVersion, /^[A-Za-z0-9._-]{1,40}$/),
    os,
    osVersion: clean(String(Platform.Version), /^[A-Za-z0-9._ -]{1,30}$/),
    ...phoneModel(os),
    pushCapable: pushCapable(),
    pushPermission: permission,
  };
  const ok = DeviceInfoBody.safeParse(body);
  return ok.success ? ok.data : null;
}

let last: { key: string; at: number } | null = null;

/** Tests: forget what was sent. */
export function resetDeviceInfoReport(): void {
  last = null;
}

/** Sends the report unless the same one went within DEVICE_INFO_EVERY_MS. Never throws. */
export async function reportDeviceInfo(now: number = Date.now()): Promise<void> {
  try {
    const body = buildDeviceInfo(await devicePushPermission());
    if (body === null) return;
    const key = JSON.stringify(body);
    if (last !== null && last.key === key && now - last.at < DEVICE_INFO_EVERY_MS) return;
    // Marked first, so a second call while this one is in flight does not send twice; a failed
    // send forgets it, so the next open tries again.
    const before = last;
    last = { key, at: now };
    try {
      await apiPut(DEVICE_INFO_PATH, body, z.unknown());
    } catch {
      last = before;
    }
  } catch {
    // Best effort: the next open tries again.
  }
}
