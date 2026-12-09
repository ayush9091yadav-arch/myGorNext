import {
  DEVICE_TOKEN_HEADER,
  LOGIN_FLOW_HEADER,
  LoginStep,
  OtpRequestResponse,
  SESSION_ROTATED,
  type AttestProof,
  type FirmChoice,
  type LoginCompleteBody,
} from '@mygronext/shared';
import { z } from 'zod';
import {
  ApiError,
  type BearerChangeCall,
  clearUnsureSwitch,
  markSwitchUnsure,
  request,
  revokeBearer,
  unsureSwitch,
  whileBearerChanges,
} from '../api/client';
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
 * The switch's answer, read loosely on purpose (bug hunt 09-12-2026, C2): by the time it arrives
 * the server has already replaced the bearer, so the one thing the phone must not do is fail to
 * take the new one. Only the token is read here; the firm and role come with `/me` right after.
 */
const SwitchAnswer = z.looseObject({ token: z.string().min(1).max(4096).optional() });

type SwitchTry = 'switched' | 'refused' | 'rotated' | 'ended' | 'unsure';

/** One POST /me/firm and what its answer means. Must run inside `whileBearerChanges`. */
async function trySwitch(call: BearerChangeCall, firmId: string): Promise<SwitchTry> {
  try {
    const r = await call('POST', '/me/firm', SwitchAnswer, { firmId });
    if (!r.token) return 'refused';
    await tokenStore.setSession(r.token);
    return 'switched';
  } catch (e) {
    // A clear "no" from the server: nothing was replaced, the bearer held is as it was.
    if (e instanceof ApiError && e.status === 401)
      return e.code === SESSION_ROTATED ? 'rotated' : 'ended';
    if (e instanceof ApiError && e.status >= 400 && e.status < 500) return 'refused';
    // No connection, a timeout, a 5xx, an answer that could not be read or saved: the server
    // may have replaced the bearer all the same.
    return 'unsure';
  }
}

/**
 * Open another of this person's firms (Ruling 136). The server rotates the session (the old
 * bearer stops working at once) and returns the new one, which goes straight to the secure
 * store. True when switched; false when not (the old session stays as it was).
 *
 * Ruling 543: from before the call goes out until the new bearer is stored and `onSwitched` has
 * run (the session drops the old store's screens there), every other call of the app waits
 * (`whileBearerChanges`). So nothing leaves with the old bearer while the server is replacing
 * it, and no late 401 for the old bearer logs the phone out. A switch that got no clear answer
 * is remembered (`markSwitchUnsure`): the server may have switched, so the next 401 asks it
 * again (`recoverSwitch`) and does not sign out.
 */
export function switchFirm(firmId: string, onSwitched?: () => void): Promise<boolean> {
  return whileBearerChanges(async (call) => {
    const before = await tokenStore.getSession();
    const out = await trySwitch(call, firmId);
    if (out === 'unsure') markSwitchUnsure(before, firmId);
    if (out !== 'switched') return false;
    clearUnsureSwitch();
    onSwitched?.();
    return true;
  });
}

/**
 * Ruling 543: the server says the bearer this phone holds was replaced by a firm switch, and the
 * phone has no newer one (the switch's answer never arrived: lost on the network, or the app was
 * asleep). The server answers that same switch once more, for 30 s and only while its answer is
 * unused (Ruling 543 amended), so it is asked again:
 * first for the firm of the switch that got no answer, then for each of the person's other firms
 * (only the firm the session really moved to is answered; any other gets `session_rotated`
 * again and changes nothing).
 * - 'recovered': the new bearer is stored and `onSwitched` has run;
 * - 'ended': the session is over (the 30 s passed, the one replay is spent, or it was logged
 *   out): sign out;
 * - 'unsure': no clear answer (no connection): keep the bearer and try again at the next 401.
 */
export function recoverSwitch(
  firmIds: readonly string[],
  onSwitched?: () => void,
): Promise<'recovered' | 'ended' | 'unsure'> {
  return whileBearerChanges(async (call) => {
    const first = unsureSwitch()?.firmId;
    const order = [...new Set([...(first === undefined ? [] : [first]), ...firmIds])];
    for (const firmId of order) {
      const out = await trySwitch(call, firmId);
      if (out === 'switched') {
        clearUnsureSwitch();
        onSwitched?.();
        return 'recovered';
      }
      if (out === 'ended' || out === 'unsure') return out;
      // 'rotated' (the session moved to another firm) or 'refused': try the next firm.
    }
    return 'ended';
  });
}
