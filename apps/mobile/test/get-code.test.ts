import { describe, expect, it, vi } from 'vitest';
import type { AttestProof } from '@mygronext/shared';

vi.mock('../src/auth/login-api', () => ({ requestOtp: vi.fn() }));
vi.mock('../src/api/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  },
}));

const { ApiError } = await import('../src/api/client');
const { requestCode } = await import('../src/auth/get-code');
type Plan = Awaited<ReturnType<import('../src/security/attest').Attestor['proofFor']>>;

/**
 * Ruling 533: one code request with the right check. Section 5 of the design as a table: who
 * sends what, and that a refused proof always ends in the Turnstile check, never a dead end.
 */
const MOBILE = '9825000000';
const PROOF: AttestProof = {
  platform: 'android',
  kind: 'play',
  data: 'token-token-token-token',
  challenge: 'c'.repeat(43),
};

function setup(plan: Plan, answers: (object | Error)[]) {
  const sent: object[] = [];
  const send = vi.fn(async (_m: string, check: object) => {
    sent.push(check);
    const a = answers.shift() ?? {};
    if (a instanceof Error) throw a;
    return a;
  });
  const settle = vi.fn(async () => undefined);
  const waits: boolean[] = [];
  const turnstile = { ready: vi.fn(() => false), get: vi.fn(async () => 'ts-token') };
  const run = (ts: typeof turnstile | null = turnstile) =>
    requestCode(
      MOBILE,
      ts,
      { proofFor: async () => plan, settle },
      { send, onTurnstileWait: (w) => waits.push(w) },
    );
  return { run, sent, settle, turnstile, waits };
}
const apiError = (code: string, status = 403) => new ApiError(code, status);

describe('requestCode', () => {
  it('no attestation (old binary, unsupported phone, switch off): Turnstile alone, as before 1.1.0', async () => {
    const t = setup(null, [{}]);
    await t.run();
    expect(t.sent).toEqual([{ turnstileToken: 'ts-token' }]);
    expect(t.settle).not.toHaveBeenCalled();
    expect(t.waits).toEqual([true, false]);
  });

  it('enforce: the proof alone, and the Turnstile check is never started', async () => {
    const t = setup({ mode: 'enforce', proof: PROOF }, [{}]);
    await t.run();
    expect(t.sent).toEqual([{ attest: PROOF }]);
    expect(t.turnstile.get).not.toHaveBeenCalled();
    expect(t.settle).toHaveBeenCalledExactlyOnceWith('accepted');
    expect(t.waits).toEqual([]);
  });

  it.each([
    ['attest_failed', 403, 'rejected'],
    ['attest_unavailable', 503, 'unknown'],
    ['attest_challenge_invalid', 400, 'unknown'],
    // the server went back to observe or off between the challenge and the request
    ['turnstile_failed', 403, 'unknown'],
  ])('enforce, the API answers %s: once more with Turnstile', async (code, status, settled) => {
    const t = setup({ mode: 'enforce', proof: PROOF }, [apiError(code, status), {}]);
    await t.run();
    expect(t.sent).toEqual([{ attest: PROOF }, { turnstileToken: 'ts-token' }]);
    expect(t.settle).toHaveBeenCalledExactlyOnceWith(settled);
  });

  it.each(['rate_limited', 'login_locked', 'login_paused', 'region_blocked', 'network'])(
    'enforce, the API answers %s: that error is shown, no second request',
    async (code) => {
      const t = setup({ mode: 'enforce', proof: PROOF }, [apiError(code, 429)]);
      await expect(t.run()).rejects.toMatchObject({ code });
      expect(t.sent).toHaveLength(1);
      expect(t.turnstile.get).not.toHaveBeenCalled();
      expect(t.settle).toHaveBeenCalledExactlyOnceWith('unknown');
    },
  );

  it('enforce, the fallback fails too: the Turnstile error is the one shown', async () => {
    const t = setup({ mode: 'enforce', proof: PROOF }, [
      apiError('attest_failed'),
      apiError('turnstile_failed'),
    ]);
    await expect(t.run()).rejects.toMatchObject({ code: 'turnstile_failed' });
    expect(t.sent).toHaveLength(2);
  });

  it.each([
    ['pass', 'accepted'],
    ['fail', 'rejected'],
    ['unavailable', 'unknown'],
    [undefined, 'unknown'],
  ])(
    'observe: the proof and a Turnstile token together; the API says %s',
    async (attest, settled) => {
      const t = setup({ mode: 'observe', proof: PROOF }, [attest === undefined ? {} : { attest }]);
      await t.run();
      expect(t.sent).toEqual([{ turnstileToken: 'ts-token', attest: PROOF }]);
      expect(t.settle).toHaveBeenCalledExactlyOnceWith(settled);
    },
  );

  it('observe: an API error is shown as it is, and the key is left alone', async () => {
    const t = setup({ mode: 'observe', proof: PROOF }, [apiError('rate_limited', 429)]);
    await expect(t.run()).rejects.toMatchObject({ code: 'rate_limited' });
    expect(t.settle).toHaveBeenCalledExactlyOnceWith('unknown');
  });

  it('a request never leaves without a proof or a token', async () => {
    const closed = setup(null, [{}]);
    closed.turnstile.get.mockRejectedValueOnce(new Error('turnstile cancelled'));
    await expect(closed.run()).rejects.toThrow('turnstile cancelled');
    expect(closed.sent).toEqual([]);
    expect(closed.waits).toEqual([true, false]);
    const none = setup(null, [{}]);
    await expect(none.run(null)).rejects.toThrow('turnstile');
    expect(none.sent).toEqual([]);
    const fallback = setup({ mode: 'enforce', proof: PROOF }, [apiError('attest_failed')]);
    await expect(fallback.run(null)).rejects.toThrow('turnstile');
    expect(fallback.sent).toEqual([{ attest: PROOF }]);
  });

  it('a warmed Turnstile token means no "Checking security…"', async () => {
    const t = setup(null, [{}]);
    t.turnstile.ready.mockReturnValue(true);
    await t.run();
    expect(t.waits).toEqual([false, false]);
  });
});
