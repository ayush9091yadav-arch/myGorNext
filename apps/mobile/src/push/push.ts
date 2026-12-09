import { type DevicePushPermission, type PushPlatform, PushStateResponse } from '@mygronext/shared';
import { Platform } from 'react-native';
import { apiDelete, apiGet, apiPost, apiPut } from '../api/client';
import { askScheduleDue, loadAskState, recordAskShown } from './ask-schedule';
import { fakeProvider } from './fake-provider';
import { type AppPushProvider, realProvider } from './provider';

/**
 * Push on this phone (plan 15, Rulings 313, 315): the switch's logic, the app's mirror of the
 * web's. Nothing is stored on the phone; the API holds the state. The system is asked for
 * permission only from turnOn (the switch).
 */
export type PushSwitchState = 'hidden' | 'off' | 'on' | 'blocked';

const PATH = '/push/subscription';
const fake = fakeProvider();
let real: AppPushProvider = realProvider;

/** Tests: the provider used in live mode (null: the real one). */
export function setRealProvider(p: AppPushProvider | null): void {
  real = p ?? realProvider;
}

/**
 * UX review 09-12-2026, M9: one GET of the push state at a time. A cold Home asked twice at once
 * (the switch's load and the sign-in sync); a read already on its way is shared, never cached
 * past its answer, so a later read still sees a change.
 */
let reading: Promise<PushStateResponse['data']> | null = null;
export function readPushState(): Promise<PushStateResponse['data']> {
  reading ??= apiGet(PATH, PushStateResponse)
    .then((r) => r.data)
    .finally(() => {
      reading = null;
    });
  return reading;
}

const providerFor = (mode: 'live' | 'fake'): AppPushProvider => (mode === 'fake' ? fake : real);
const platform = (): Exclude<PushPlatform, 'web'> => (Platform.OS === 'ios' ? 'ios' : 'android');

export async function loadPush(features: {
  push: boolean;
}): Promise<{ state: PushSwitchState; mode: 'live' | 'fake' }> {
  if (!features.push) return { state: 'hidden', mode: 'live' };
  let s: PushStateResponse['data'];
  try {
    s = await readPushState();
  } catch {
    return { state: 'hidden', mode: 'live' };
  }
  const p = providerFor(s.mode);
  if (!p.capable()) return { state: 'hidden', mode: s.mode };
  if (s.on) return { state: 'on', mode: s.mode };
  return { state: (await p.permission()) === 'denied' ? 'blocked' : 'off', mode: s.mode };
}

export async function turnOn(): Promise<'on' | 'blocked' | 'failed'> {
  try {
    const s = await readPushState();
    const p = providerFor(s.mode);
    if (!p.capable()) return 'failed';
    if ((await p.request()) !== 'granted') return 'blocked';
    const token = await p.token();
    await apiPut(PATH, { platform: platform(), token }, PushStateResponse);
    return 'on';
  } catch {
    return 'failed';
  }
}

export async function turnOff(): Promise<boolean> {
  try {
    await apiDelete(PATH);
    return true;
  } catch {
    return false;
  }
}

/**
 * After sign-in and on return to the app, only when features.push (Ruling 313). Never asks for
 * permission; registers the phone when the system already allows it and the server has no row.
 */
export async function syncPush(): Promise<void> {
  try {
    const s = await readPushState();
    const p = providerFor(s.mode);
    if (!p.capable()) return;
    if ((await p.permission()) !== 'granted') {
      await apiPost(`${PATH}/sync`, { none: true as const }, PushStateResponse);
      return;
    }
    const body = { platform: platform(), token: await p.token() };
    // Owner 09-12-2026 (push review): the system already allows notifications but this phone has no
    // registration (after a log out, "Log out everywhere", a dead-token clean-up, Android 12 and
    // older, or back from Settings): register it, as the switch does; sync never creates one.
    if (!s.on) await apiPut(PATH, body, PushStateResponse);
    else await apiPost(`${PATH}/sync`, body, PushStateResponse);
  } catch {
    // Best effort: the next sign-in tries again.
  }
}

/**
 * Owner 08-12-2026: the full-screen ask on app open (it replaces the one-time explainer of
 * 04-12-2026). Due when push is offered and this build can do it, the session may be reminded,
 * this phone is not registered, the system permission is not already granted (then `syncPush`
 * registers it silently) and the schedule allows it (`ask-schedule.ts`: once a day, every 7 days
 * after 5 "Not now"). Never throws.
 */
export async function pushAskDue(
  features: { push: boolean },
  sessionOk: boolean = true,
  now: number = Date.now(),
): Promise<boolean> {
  if (!features.push || !sessionOk || !real.capable()) return false;
  try {
    if (!askScheduleDue(await loadAskState(), now)) return false;
    const s = await readPushState();
    if (s.on) return false;
    const p = providerFor(s.mode);
    return p.capable() && (await p.permission()) !== 'granted';
  } catch {
    return false;
  }
}

/** The ask is on screen: it is not shown again for a day (even if the app is closed). */
export async function markPushAsked(): Promise<void> {
  await recordAskShown();
}

let lastResync = 0;
/** Tests: forget the last foreground re-sync. */
export function resetPushResync(): void {
  lastResync = 0;
}
/**
 * The app came to the front: register this phone if the permission was granted meanwhile (the
 * person switched it on in the phone's Settings). At most every 10 minutes. Never asks, never throws.
 */
export async function resyncPushOnForeground(now: number = Date.now()): Promise<void> {
  if (now - lastResync < 10 * 60_000) return;
  lastResync = now;
  await syncPush();
}

/** Ruling 541: on log out, this phone forgets its push token (only when push is in this build). */
export async function forgetPushOnPhone(): Promise<void> {
  try {
    if (real.capable()) await real.forget();
  } catch {
    // never an error
  }
}

/** Whether the system will show its prompt again (for the "Open settings" button). */
export async function canAskAgain(mode: 'live' | 'fake'): Promise<boolean> {
  try {
    return await providerFor(mode).canAskAgain();
  } catch {
    return false;
  }
}

/**
 * Ruling 458: the app icon count, whenever the unread count is known (and 0 on log out). The real
 * provider does nothing when push is off or not granted; this never throws.
 */
export async function setAppBadge(n: number): Promise<void> {
  try {
    await real.setBadge(n);
  } catch {
    // never an error
  }
}

/**
 * The system's notification permission for the device-info report (owner 08-12-2026): never asks,
 * never throws; `unknown` when the phone cannot say.
 */
export async function devicePushPermission(): Promise<DevicePushPermission> {
  try {
    return await real.permission();
  } catch {
    return 'unknown';
  }
}

/** True when this build can do push on this phone (App.tsx listens for taps only then). */
export const pushCapable = (): boolean => real.capable();

/** The tap and in-front listeners of the real provider (App.tsx, once). */
export const appPush = {
  onTap: (cb: Parameters<AppPushProvider['onTap']>[0]) => real.onTap(cb),
  initialTap: () => real.initialTap(),
  onReceive: (cb: () => void) => real.onReceive(cb),
};
