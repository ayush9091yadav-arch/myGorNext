import {
  DEVICE_TOKEN_HEADER,
  LOGIN_FLOW_HEADER,
  LoginStep,
  OtpRequestResponse,
  SwitchFirmResponse,
  type FirmChoice,
  type LoginCompleteBody,
} from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, request } from '../api/client';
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
  if (step.token) await tokenStore.setSession(step.token);
  if (step.deviceToken) await tokenStore.setDevice(step.deviceToken);
  flowToken = null;
  return { next: 'done', firm: step.firm };
}

export async function requestOtp(mobile: string, turnstileToken: string): Promise<void> {
  const r = await request(
    'POST',
    '/auth/otp/request',
    OtpRequestResponse,
    { mobile, turnstileToken, client: 'app' },
    await loginHeaders(false),
  );
  flowToken = r.flowToken ?? null;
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
 * Log out of this phone. Done only when the server ended the session (2xx) or it was already
 * gone (401); on a network error or 5xx the token stays and the caller says so, because the
 * session would still be alive on the server.
 */
export async function logout(): Promise<boolean> {
  try {
    await request('POST', '/auth/logout', z.unknown(), {});
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 401)) return false;
  }
  await tokenStore.clear();
  return true;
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
