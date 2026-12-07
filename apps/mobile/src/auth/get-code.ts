import { ATTEST_FALLBACK_CODES } from '@mygronext/shared';
import { ApiError } from '../api/client';
import type { Attestor } from '../security/attest';
import { requestOtp } from './login-api';

/** The part of the Turnstile handle a code request needs. */
export interface TurnstileSource {
  ready(): boolean;
  get(): Promise<string>;
}

interface Hooks {
  /** True while the request waits for the Turnstile check ("Checking security…"). */
  onTurnstileWait?(waiting: boolean): void;
  /** Injected in tests. */
  send?: typeof requestOtp;
}

/** The API refused the proof alone: ask again with Turnstile (never a dead end). */
const needsTurnstile = (err: unknown): boolean =>
  err instanceof ApiError &&
  (ATTEST_FALLBACK_CODES.includes(err.code) || err.code === 'turnstile_failed');

/**
 * One code request with the right check (Ruling 533):
 * - the phone cannot attest, or attestation is off: Turnstile, exactly as before 1.1.0;
 * - observe: the proof and a Turnstile token together (the API decides on Turnstile);
 * - enforce: the proof alone; if the API does not take it, once more with Turnstile.
 * A request never leaves without a proof or a token. Errors are the API's or Turnstile's own.
 */
export async function requestCode(
  mobile: string,
  turnstile: TurnstileSource | null,
  attest: Pick<Attestor, 'proofFor' | 'settle'>,
  hooks: Hooks = {},
): Promise<void> {
  const send = hooks.send ?? requestOtp;
  const token = async (): Promise<string> => {
    if (turnstile === null) throw new Error('turnstile');
    hooks.onTurnstileWait?.(!turnstile.ready());
    try {
      return await turnstile.get();
    } finally {
      hooks.onTurnstileWait?.(false);
    }
  };
  const plan = await attest.proofFor(mobile);
  if (plan?.mode === 'enforce') {
    try {
      await send(mobile, { attest: plan.proof });
      await attest.settle('accepted');
      return;
    } catch (err) {
      const refused = err instanceof ApiError && err.code === 'attest_failed';
      await attest.settle(refused ? 'rejected' : 'unknown');
      if (!needsTurnstile(err)) throw err;
    }
    await send(mobile, { turnstileToken: await token() });
    return;
  }
  const turnstileToken = await token();
  if (plan === null) {
    await send(mobile, { turnstileToken });
    return;
  }
  try {
    const r = await send(mobile, { turnstileToken, attest: plan.proof });
    await attest.settle(
      r.attest === 'pass' ? 'accepted' : r.attest === 'fail' ? 'rejected' : 'unknown',
    );
  } catch (err) {
    await attest.settle('unknown');
    throw err;
  }
}
