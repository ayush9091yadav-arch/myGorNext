import { type PushPlatform, PushStateResponse } from '@mygronext/shared';
import { Platform } from 'react-native';
import { apiDelete, apiGet, apiPost, apiPut } from '../api/client';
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

const providerFor = (mode: 'live' | 'fake'): AppPushProvider => (mode === 'fake' ? fake : real);
const platform = (): Exclude<PushPlatform, 'web'> => (Platform.OS === 'ios' ? 'ios' : 'android');

export async function loadPush(features: {
  push: boolean;
}): Promise<{ state: PushSwitchState; mode: 'live' | 'fake' }> {
  if (!features.push) return { state: 'hidden', mode: 'live' };
  let s: PushStateResponse['data'];
  try {
    s = (await apiGet(PATH, PushStateResponse)).data;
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
    const s = (await apiGet(PATH, PushStateResponse)).data;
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

/** After sign-in, only when features.push (Ruling 313). Never asks for permission. */
export async function syncPush(): Promise<void> {
  try {
    const s = (await apiGet(PATH, PushStateResponse)).data;
    const p = providerFor(s.mode);
    if (!p.capable()) return;
    const body =
      (await p.permission()) === 'granted'
        ? { platform: platform(), token: await p.token() }
        : { none: true as const };
    await apiPost(`${PATH}/sync`, body, PushStateResponse);
  } catch {
    // Best effort: the next sign-in tries again.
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

/** True when this build can do push on this phone (App.tsx listens for taps only then). */
export const pushCapable = (): boolean => real.capable();

/** The tap and in-front listeners of the real provider (App.tsx, once). */
export const appPush = {
  onTap: (cb: Parameters<AppPushProvider['onTap']>[0]) => real.onTap(cb),
  initialTap: () => real.initialTap(),
  onReceive: (cb: () => void) => real.onReceive(cb),
};
