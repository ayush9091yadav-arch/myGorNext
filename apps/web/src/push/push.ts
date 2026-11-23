import { PushStateResponse } from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from '../api/client';
import { fakeProvider, realProvider, type WebPushProvider } from './provider';

/**
 * Web push (plan 15, Rulings 313, 315): the switch's logic. Nothing is stored in the browser;
 * the API holds the state. Never prompts except from turnOn (the switch).
 */
export type PushSwitchState = 'hidden' | 'off' | 'on' | 'blocked';

const PATH = '/push/subscription';
const fake = fakeProvider();
let override: WebPushProvider | null = null;
let mode: 'live' | 'fake' = 'live';

/** Tests: use this provider instead of the browser's (null: back to the default). */
export function setPushProvider(p: WebPushProvider | null): void {
  override = p;
}

function provider(): WebPushProvider {
  return override ?? (mode === 'fake' ? fake : realProvider);
}

async function serverState(): Promise<PushStateResponse['data']> {
  const s = (await apiGet(PATH, PushStateResponse)).data;
  mode = s.mode;
  return s;
}

export async function loadPush(): Promise<{ state: PushSwitchState; mode: 'live' | 'fake' }> {
  let s: PushStateResponse['data'];
  try {
    s = await serverState();
  } catch {
    return { state: 'hidden', mode };
  }
  const p = provider();
  if (!p.supported()) return { state: 'hidden', mode: s.mode };
  if (s.on) return { state: 'on', mode: s.mode };
  return { state: p.permission() === 'denied' ? 'blocked' : 'off', mode: s.mode };
}

export async function turnOn(): Promise<'on' | 'blocked' | 'unsupported' | 'failed'> {
  try {
    const s = await serverState();
    const p = provider();
    if (!p.supported()) return 'unsupported';
    const key = s.vapidPublicKey ?? (s.mode === 'fake' ? 'fake' : null);
    if (key === null) return 'failed';
    const body = await p.subscribe(key);
    if (body === 'denied') return 'blocked';
    try {
      await apiPut(PATH, body, PushStateResponse);
    } catch (err) {
      await p.unsubscribe().catch(() => undefined);
      return err instanceof ApiError && err.status === 422 ? 'unsupported' : 'failed';
    }
    return 'on';
  } catch {
    return 'failed';
  }
}

export async function turnOff(): Promise<boolean> {
  try {
    await apiDelete(PATH);
  } catch {
    return false;
  }
  await provider()
    .unsubscribe()
    .catch(() => undefined);
  return true;
}

/** After sign-in and on load, only when features.push: Ruling 313. Never prompts. */
export async function syncPush(): Promise<void> {
  try {
    const s = await serverState();
    const p = provider();
    if (!p.supported()) return;
    const held = await p.current(s.vapidPublicKey);
    if (held === undefined) return;
    const res = await apiPost(`${PATH}/sync`, held ?? { none: true }, PushStateResponse);
    if (!res.data.on && held !== null) await p.unsubscribe();
  } catch {
    // Best effort: the next load tries again.
  }
}

/** On log out: unsubscribe and unregister, best effort, never longer than 2 seconds. */
export async function dropPush(): Promise<void> {
  const done = provider()
    .unsubscribe()
    .catch(() => undefined);
  await Promise.race([done, new Promise((r) => setTimeout(r, 2000))]);
}

/** Validated ids of a notice from the service worker's message. */
export const NoticeMessage = z.object({
  type: z.literal('mygronext:notice'),
  n: z.uuid(),
  firm: z.uuid(),
});

/** After `/me`: sync only when push is offered here; otherwise nothing at all (Ruling 315). */
export function startPush(features: { push: boolean }): Promise<void> {
  return features.push ? syncPush() : Promise.resolve();
}
