import {
  DEVICE_TOKEN_HEADER,
  LOGIN_FLOW_HEADER,
  LoginStep,
  OtpRequestResponse,
  SwitchFirmResponse,
  type AttestProof,
  type FirmChoice,
  type LoginCompleteBody,
} from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, request, revokeBearer } from '../api/client';
import { tokenStore } from './token-store';

/**
 * The partner sign-in calls for the app (security design §2-§4, bearer transport).
 * The login-flow secret stays in memory only, for this one sign-in; the session and the
 * trusted-device token go straight to the secure store and never reach the screens.
 */
let flowToken: string | null = null;

/** What a screen sees of a login step: never a token. */
export type ScreenStep = Exclude<LoginStep, { next: 'done' }> | { next: 'done'; firm: FirmChoice };

async function loginHeaders(withFlow: boolean): Promise<Record<string, string>> {
  const h: Record<string, string> = {};
  const device = await tokenStore.getDevice();
  if (device) h[DEVICE_TOKEN_HEADER] = device;
  if (withFlow && flowToken) h[LOGIN_FLOW_HEADER] = flowToken;
  return h;
}

async function settle(step: LoginStep): Promise<ScreenStep> {
  if (step.next !== 'done') return step;
  // Sign-in speed (09-12-2026): the two secure-store writes together, not one after the other.
  await Promise.all([
    step.token ? tokenStore.setSession(step.token) : undefined,
    step.deviceToken ? tokenStore.setDevice(step.deviceToken) : undefined,
  ]);
  flowToken = null;
  return { next: 'done', firm: step.firm };
}

/**
 * Asks for a code. The check that goes with it (Ruling 533): a Turnstile token, an attestation
 * proof, or both (observe mode). Returns what the API said about the proof in observe mode.
 */
export async function requestOtp(
  mobile: string,
  check: { turnstileToken?: string; attest?: AttestProof },
): Promise<{ attest?: string }> {
  const r = await request(
    'POST',
    '/auth/otp/request',
    OtpRequestResponse,
    { mobile, ...check, client: 'app' },
    await loginHeaders(false),
  );
  flowToken = r.flowToken ?? null;
  return r.attest !== undefined ? { attest: r.attest } : {};
}

export async function verifyOtp(mobile: string, code: string): Promise<ScreenStep> {
  const step = await request(
    'POST',
    '/auth/otp/verify',
    LoginStep,
    { mobile, code, client: 'app' },
    await loginHeaders(true),
  );
  return settle(step);
}

export async function complete(body: LoginCompleteBody): Promise<ScreenStep> {
  const step = await request('POST', '/auth/complete', LoginStep, body, await loginHeaders(true));
  return settle(step);
}

/** Forget the half-done sign-in (Change number, or leaving the login screen). */
export function resetFlow(): void {
  flowToken = null;
}

/**
 * Log out of this phone (security review L5). The phone is always signed out at once: the
 * session token goes from the secure store whether or not the server could be reached. When the
 * server revoke fails (offline, 5xx) the old bearer is kept in the secure store only to send
 * that revoke later (`retryPendingRevoke`); the server session also expires on its own.
 */
export async function logout(): Promise<boolean> {
  const sid = await tokenStore.getSession();
  let ended = true;
  try {
    await request('POST', '/auth/logout', z.unknown(), {});
  } catch (err) {
    ended = err instanceof ApiError && err.status === 401;
  }
  if (!ended && sid) await tokenStore.setPendingRevoke(sid).catch(() => undefined);
  await tokenStore.clear().catch(() => undefined);
  return true;
}

/** Send a revoke queued by an offline log out; never throws. Call when the app may be online. */
export async function retryPendingRevoke(): Promise<void> {
  try {
    const t = await tokenStore.getPendingRevoke();
    if (!t) return;
    if ((await revokeBearer(t)) === 'done') await tokenStore.clearPendingRevoke();
  } catch {
    // try again next time
  }
}

/**
 * Open another of this person's firms (Ruling 136). The server rotates the session (the old
 * bearer stops working at once) and returns the new one, which goes straight to the secure
 * store. True when switched; false when not (the old session stays as it was).
 */
export async function switchFirm(firmId: string): Promise<boolean> {
  try {
    const r = await request('POST', '/me/firm', SwitchFirmResponse, { firmId });
    if (!r.token) return false;
    await tokenStore.setSession(r.token);
    return true;
  } catch {
    return false;
  }
}
