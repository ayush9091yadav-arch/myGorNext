import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GooglePlayIntegrityDecoder,
  NoPlayIntegrityDecoder,
  type PlayExpectation,
  type PlayVerdict,
  playVerdictProblem,
} from '../src/auth/attest/play-integrity.js';

// Ruling 533: Google Play Integrity. No test calls Google: the decoder gets a fake fetch.

const NOW = Date.parse('2026-12-07T10:00:00Z');
const HASH = 'q'.repeat(43);
const CERT_HEX = 'ab'.repeat(32);
const CERT_B64URL = Buffer.from(CERT_HEX, 'hex').toString('base64url');
const expect0: PlayExpectation = {
  packageName: 'in.gronext.my',
  requestHash: HASH,
  certSha256Hex: CERT_HEX,
  minVersionCode: 12,
  now: NOW,
};
/** A verdict as Google documents it for a genuine install on a certified phone. */
const goodVerdict = (): Required<PlayVerdict> => ({
  requestDetails: {
    requestPackageName: 'in.gronext.my',
    requestHash: HASH,
    timestampMillis: String(NOW - 2_000),
  },
  appIntegrity: {
    appRecognitionVerdict: 'PLAY_RECOGNIZED',
    packageName: 'in.gronext.my',
    certificateSha256Digest: [CERT_B64URL],
    versionCode: '12',
  },
  deviceIntegrity: {
    deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY', 'MEETS_DEVICE_INTEGRITY'],
  },
  accountDetails: { appLicensingVerdict: 'LICENSED' },
});

describe('Play Integrity verdict rules', () => {
  it('a genuine install on a certified phone passes; UNEVALUATED licensing passes too', () => {
    expect(playVerdictProblem(goodVerdict(), expect0)).toBeNull();
    const v = goodVerdict();
    v.accountDetails = { appLicensingVerdict: 'UNEVALUATED' };
    expect(playVerdictProblem(v, expect0)).toBeNull();
    v.appIntegrity.versionCode = 40;
    v.requestDetails.timestampMillis = NOW - 1;
    expect(playVerdictProblem(v, expect0)).toBeNull();
  });

  it.each<[string, (v: Required<PlayVerdict>) => void, string]>([
    [
      'a token asked for by another package',
      (v) => (v.requestDetails.requestPackageName = 'evil.app'),
      'package',
    ],
    [
      'a token for another number or challenge',
      (v) => (v.requestDetails.requestHash = 'x'.repeat(43)),
      'request_hash',
    ],
    ['a token without a request hash', (v) => delete v.requestDetails.requestHash, 'request_hash'],
    [
      'a token older than 5 minutes',
      (v) => (v.requestDetails.timestampMillis = String(NOW - 301_000)),
      'stale',
    ],
    [
      'a token from the future',
      (v) => (v.requestDetails.timestampMillis = String(NOW + 120_000)),
      'stale',
    ],
    ['a token without a time', (v) => delete v.requestDetails.timestampMillis, 'stale'],
    [
      'a modified app (UNRECOGNIZED_VERSION)',
      (v) => (v.appIntegrity.appRecognitionVerdict = 'UNRECOGNIZED_VERSION'),
      'app_unrecognized',
    ],
    [
      'an app Google could not evaluate',
      (v) => (v.appIntegrity.appRecognitionVerdict = 'UNEVALUATED'),
      'app_unrecognized',
    ],
    [
      'another package inside the app verdict',
      (v) => (v.appIntegrity.packageName = 'evil.app'),
      'package',
    ],
    [
      'another signing certificate',
      (v) => (v.appIntegrity.certificateSha256Digest = [Buffer.alloc(32, 1).toString('base64url')]),
      'certificate',
    ],
    ['no signing certificate', (v) => delete v.appIntegrity.certificateSha256Digest, 'certificate'],
    [
      'a build older than the first attested one',
      (v) => (v.appIntegrity.versionCode = '11'),
      'version',
    ],
    [
      'a phone with basic integrity only (rooted, emulator)',
      (v) => (v.deviceIntegrity.deviceRecognitionVerdict = ['MEETS_BASIC_INTEGRITY']),
      'device',
    ],
    ['a phone with no device verdict', (v) => (v.deviceIntegrity = {}), 'device'],
    [
      'an unlicensed install (sideloaded)',
      (v) => (v.accountDetails.appLicensingVerdict = 'UNLICENSED'),
      'unlicensed',
    ],
  ])('refuses %s', (_n, change, reason) => {
    const v = goodVerdict();
    change(v);
    expect(playVerdictProblem(v, expect0)).toBe(reason);
  });

  it('an empty verdict (Google clears a replayed token) is refused', () => {
    expect(playVerdictProblem({}, expect0)).toBe('package');
  });
});

describe('Google decoder (service account, fake fetch)', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyJson = JSON.stringify({
    type: 'service_account',
    client_email: 'mygronext-play-integrity@example-project.iam.gserviceaccount.com',
    private_key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  function decoder(
    answer: (url: string, init: RequestInit | undefined, n: number) => Response | Promise<Response>,
    over: { now?: () => number; readFile?: (p: string) => string; timeoutMs?: number } = {},
  ) {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const d = new GooglePlayIntegrityDecoder({
      keyFile: '/secrets/play-integrity.json',
      packageName: 'in.gronext.my',
      readFile: over.readFile ?? (() => keyJson),
      now: over.now ?? (() => NOW),
      ...(over.timeoutMs !== undefined && { timeoutMs: over.timeoutMs }),
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return answer(String(url), init, calls.length);
      }) as typeof fetch,
    });
    return { d, calls };
  }
  const normal = (url: string) =>
    url.includes('oauth2')
      ? json({ access_token: 'ya29.access', expires_in: 3600, token_type: 'Bearer' })
      : json({ tokenPayloadExternal: goodVerdict() });

  it('signs a JWT for the playintegrity scope, then asks Google to decode the token', async () => {
    const { d, calls } = decoder(normal);
    expect(await d.decode('the-token')).toEqual(goodVerdict());
    expect(calls.map((c) => c.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://playintegrity.googleapis.com/v1/in.gronext.my:decodeIntegrityToken',
    ]);
    const form = calls[0]?.init?.body as URLSearchParams;
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, s] = (form.get('assertion') ?? '').split('.');
    expect(JSON.parse(Buffer.from(h ?? '', 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(p ?? '', 'base64url').toString())).toEqual({
      iss: 'mygronext-play-integrity@example-project.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/playintegrity',
      aud: 'https://oauth2.googleapis.com/token',
      iat: NOW / 1000,
      exp: NOW / 1000 + 3600,
    });
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${h}.${p}`),
        pair.publicKey,
        Buffer.from(s ?? '', 'base64url'),
      ),
    ).toBe(true);
    expect(calls[1]?.init?.headers).toMatchObject({ authorization: 'Bearer ya29.access' });
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ integrity_token: 'the-token' });
  });

  it('keeps the access token until 5 minutes before it ends, then gets a new one', async () => {
    let now = NOW;
    const { d, calls } = decoder(normal, { now: () => now });
    await d.decode('a');
    await d.decode('b');
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1);
    now += 3301_000;
    await d.decode('c');
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(2);
  });

  it('a refused access token is dropped, so the next decode asks for a new one', async () => {
    const { d, calls } = decoder((url, _i, n) =>
      url.includes('oauth2') ? normal(url) : n === 2 ? json({ error: 'x' }, 401) : normal(url),
    );
    await expect(d.decode('a')).rejects.toThrow('decode_http_401');
    await d.decode('a');
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(2);
  });

  it.each<[string, Parameters<typeof decoder>[0], string]>([
    ['Google answers 500 for the access token', () => json({}, 500), 'token_http_500'],
    ['the access token reply is not one', () => json({ nope: 1 }), 'token_bad_reply'],
    [
      'the decode answers 400',
      (u) => (u.includes('oauth2') ? normal(u) : json({}, 400)),
      'decode_http_400',
    ],
    [
      'the decode reply has no payload',
      (u) => (u.includes('oauth2') ? normal(u) : json({ x: 1 })),
      'decode_bad_reply',
    ],
    [
      'the network fails',
      () => Promise.reject(new Error('ECONNRESET secret-ish detail')),
      'token_failed',
    ],
  ])('fails closed when %s', async (_n, answer, message) => {
    await expect(decoder(answer).d.decode('t')).rejects.toThrow(new Error(message));
  });

  it('fails closed on a timeout', async () => {
    const { d } = decoder(
      (_u, init) =>
        new Promise<Response>((_res, rej) =>
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
        ),
      { timeoutMs: 20 },
    );
    await expect(d.decode('t')).rejects.toThrow('token_timeout');
  });

  it('a missing or wrong key file is an error that names no content', async () => {
    const unreadable = decoder(normal, {
      readFile: () => {
        throw new Error('ENOENT /secrets/play-integrity.json');
      },
    });
    await expect(unreadable.d.decode('t')).rejects.toThrow(new Error('key_file_unreadable'));
    await expect(
      decoder(normal, { readFile: () => '{"client_email":"a@b"}' }).d.decode('t'),
    ).rejects.toThrow(new Error('key_file_invalid'));
    await expect(
      decoder(normal, {
        readFile: () =>
          JSON.stringify({
            client_email: 'a@b.c',
            private_key: '-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----',
          }),
      }).d.decode('t'),
    ).rejects.toThrow(new Error('key_file_invalid'));
  });

  it('without Play Integrity set up, every decode is "cannot ask"', async () => {
    await expect(new NoPlayIntegrityDecoder().decode()).rejects.toThrow('not_configured');
  });
});
