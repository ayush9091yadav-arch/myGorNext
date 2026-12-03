import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer as createH2Server } from 'node:http2';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import {
  ApnsSender,
  http2Transport,
  type ApnsRequest,
  type ApnsResponse,
} from '../src/notify/apns.js';
import { FCM_SCOPE, FcmSender } from '../src/notify/fcm.js';
import {
  DirectAppPushSender,
  FakePushSender,
  type PushNote,
  type PushOutcome,
  type PushTarget,
  pushImageAllowed,
  retryAfterSeconds,
} from '../src/notify/push-sender.js';
import { vapidKeyLines, vapidPair } from '../src/notify/vapid-keys.js';
import { VapidWebPushSender, type WebPushTransport } from '../src/notify/web-push.js';

// Plan 15 (Rulings 308, 309, 328, 330, 331). Every token, endpoint and key is synthetic; nothing
// here reaches Google, Apple or a browser push service (injected fetch and transports only).

const N = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
const FIRM = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
const NOTE: PushNote = {
  title: 'Invoice IN 12345 raised',
  body: 'Dated 20-11-2026. See it in Documents.',
  data: { n: N, firm: FIRM },
  ttlSeconds: 3600,
  marketing: false,
};
const FCM_TOKEN = 'fcmSecretToken1:APA91b' + 'Q'.repeat(60);
const APNS_TOKEN = 'ab'.repeat(32);
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/secretEndpointPart123';
const P256 = 'B'.repeat(87);
const AUTH = 'a'.repeat(22);
const android = (id = 's-android', token = FCM_TOKEN): PushTarget => ({
  subscriptionId: id,
  platform: 'android',
  token,
});
const ios = (id = 's-ios', token = APNS_TOKEN): PushTarget => ({
  subscriptionId: id,
  platform: 'ios',
  token,
});
const web = (id = 's-web', endpoint = ENDPOINT): PushTarget => ({
  subscriptionId: id,
  platform: 'web',
  endpoint,
  p256dh: P256,
  auth: AUTH,
});

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = {
  projectId: 'mygronext-test',
  clientEmail: 'push@mygronext-test.iam.gserviceaccount.com',
  privateKey: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  tokenUri: 'https://oauth2.googleapis.com/token',
};
const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const P8 = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

interface Call {
  url: string;
  init: RequestInit;
}
function fakeFetch(answers: ((c: Call) => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  let i = 0;
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    const c = { url: String(url), init };
    calls.push(c);
    const a = answers[Math.min(i++, answers.length - 1)];
    if (a === undefined) throw new Error('no answer');
    return a(c);
  }) as typeof fetch;
  return { f, calls };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const TEST_TOKEN = ['ya29', 'test-access'].join('.'); // made up, not a credential
const oauthOk = () => json(200, { access_token: TEST_TOKEN, expires_in: 3600 });

function decodeJwt(t: string) {
  const [h = '', c = '', s = ''] = t.split('.');
  return {
    head: JSON.parse(Buffer.from(h, 'base64url').toString()) as Record<string, unknown>,
    claims: JSON.parse(Buffer.from(c, 'base64url').toString()) as Record<string, unknown>,
    signed: Buffer.from(`${h}.${c}`),
    sig: Buffer.from(s, 'base64url'),
  };
}

describe('push senders', () => {
  it('FakePushSender refuses to exist outside development and test', () => {
    expect(() => new FakePushSender('production', 'app')).toThrow(/development or test/);
    expect(() => new FakePushSender(undefined, 'web')).toThrow(/development or test/);
    const f = new FakePushSender('test', 'app');
    expect(f.channel).toBe('app');
  });

  it('fcm: the OAuth assertion is an RS256 JWT for the FCM scope; the access token is kept until a minute before it ends', async () => {
    let now = Date.parse('2026-11-23T06:00:00Z');
    const { f, calls } = fakeFetch([
      oauthOk,
      () => json(200, { name: 'projects/x/messages/1' }),
      () => json(200, {}),
      oauthOk,
      () => json(200, {}),
    ]);
    const s = new FcmSender({ serviceAccount: SA, fetch: f, now: () => now });
    await s.send([android()], NOTE);
    now += 30 * 60_000;
    await s.send([android()], NOTE);
    expect(calls.filter((c) => c.url === SA.tokenUri)).toHaveLength(1);
    now += 29.5 * 60_000; // 59.5 minutes after: within the last minute, a new token
    await s.send([android()], NOTE);
    expect(calls.filter((c) => c.url === SA.tokenUri)).toHaveLength(2);
    const form = new URLSearchParams(String(calls[0]?.init.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const jwt = decodeJwt(form.get('assertion') ?? '');
    expect(jwt.head).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(jwt.claims).toMatchObject({ iss: SA.clientEmail, scope: FCM_SCOPE, aud: SA.tokenUri });
    expect(verify('sha256', jwt.signed, rsa.publicKey, jwt.sig)).toBe(true);
  });

  it('fcm: sends one call per token to the project URL with the bearer, and maps ok / UNREGISTERED / a bad token / credentials', async () => {
    const { f, calls } = fakeFetch([
      oauthOk,
      () => json(200, {}),
      () =>
        json(404, {
          error: {
            status: 'NOT_FOUND',
            details: [
              {
                '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                errorCode: 'UNREGISTERED',
              },
            ],
          },
        }),
      () =>
        json(400, {
          error: {
            status: 'INVALID_ARGUMENT',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.BadRequest',
                fieldViolations: [{ field: 'message.token' }],
              },
            ],
          },
        }),
      () => json(400, { error: { status: 'INVALID_ARGUMENT', details: [] } }),
      () => json(401, { error: { status: 'UNAUTHENTICATED' } }),
      () => json(403, { error: { status: 'PERMISSION_DENIED' } }),
      // Ruling 332: a 404 without UNREGISTERED (a wrong project id) keeps the row.
      () => json(404, { error: { status: 'NOT_FOUND', details: [] } }),
      // Ruling 332: a token of another Firebase project is a credentials failure, row kept.
      () =>
        json(403, {
          error: {
            status: 'PERMISSION_DENIED',
            details: [
              {
                '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                errorCode: 'SENDER_ID_MISMATCH',
              },
            ],
          },
        }),
    ]);
    const s = new FcmSender({ serviceAccount: SA, fetch: f });
    const out = await s.send(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => android(id)),
      NOTE,
    );
    expect(out).toEqual([
      { status: 'ok' },
      { status: 'gone' },
      { status: 'gone' },
      { status: 'failed', reason: 'http_400' },
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'http_404' },
      { status: 'failed', reason: 'credentials', refused: true },
    ]);
    const sends = calls.filter((c) => c.url !== SA.tokenUri);
    expect(sends).toHaveLength(8);
    for (const c of sends) {
      expect(c.url).toBe('https://fcm.googleapis.com/v1/projects/mygronext-test/messages:send');
      expect((c.init.headers as Record<string, string>)['authorization']).toBe(
        `Bearer ${TEST_TOKEN}`,
      );
    }
    // a token that is not FCM-shaped is never sent
    expect(await s.send([android('z', 'not a token')], NOTE)).toEqual([{ status: 'gone' }]);
  });

  it('fcm: 429 and 5xx fail with Retry-After, a network error and a refused OAuth token fail every target; nothing throws', async () => {
    const now = Date.parse('2026-11-23T06:00:00Z');
    const { f } = fakeFetch([
      oauthOk,
      () => json(429, {}, { 'retry-after': '120' }),
      () => json(503, {}),
      () => Promise.reject(new Error('ECONNRESET')),
    ]);
    const s = new FcmSender({ serviceAccount: SA, fetch: f, now: () => now });
    expect(await s.send([android('a'), android('b'), android('c')], NOTE)).toEqual([
      { status: 'failed', reason: 'http_429', retryAfterSeconds: 120 },
      { status: 'failed', reason: 'http_503' },
      { status: 'failed', reason: 'network' },
    ]);
    const refused = new FcmSender({
      serviceAccount: SA,
      fetch: fakeFetch([() => json(400, { error: 'invalid_grant' })]).f,
    });
    expect(await refused.send([android('a'), android('b')], NOTE)).toEqual([
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'credentials', refused: true },
    ]);
    const down = new FcmSender({
      serviceAccount: SA,
      fetch: fakeFetch([() => Promise.reject(new Error('timeout'))]).f,
    });
    await expect(down.send([android()], NOTE)).resolves.toEqual([
      { status: 'failed', reason: 'oauth' },
    ]);
  });

  it('fcm: a redirect is an error, never followed', async () => {
    const { f, calls } = fakeFetch([oauthOk, () => json(200, {})]);
    await new FcmSender({ serviceAccount: SA, fetch: f }).send([android()], NOTE);
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.init.redirect).toBe('error');
    for (const c of calls) expect(c.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('fcm: the message holds title, body, data {n, firm}, channel = the group, badge, ttl and collapse key, and nothing else of the notice', async () => {
    const { f, calls } = fakeFetch([oauthOk, () => json(200, {})]);
    await new FcmSender({ serviceAccount: SA, fetch: f }).send([android()], {
      ...NOTE,
      marketing: true,
      ttlSeconds: 600,
      channel: 'documents',
      badge: 7,
    });
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      message: {
        token: FCM_TOKEN,
        notification: { title: NOTE.title, body: NOTE.body },
        data: { n: N, firm: FIRM },
        android: {
          priority: 'NORMAL',
          ttl: '600s',
          collapse_key: N,
          notification: { channel_id: 'documents', notification_count: 7 },
        },
      },
    });
  });

  it('fcm: no channel or badge on the note sends neither (Rulings 458, 459)', async () => {
    const { f, calls } = fakeFetch([oauthOk, () => json(200, {})]);
    await new FcmSender({ serviceAccount: SA, fetch: f }).send([android()], NOTE);
    expect(JSON.parse(String(calls[1]?.init.body)).message.android.notification).toEqual({});
  });

  it('apns: aps.badge is the unread count, 0 included, and absent when none is given (Ruling 458)', async () => {
    const seen: ApnsRequest[] = [];
    const s = new ApnsSender({
      ...APNS,
      now: () => Date.parse('2026-11-23T06:00:00Z'),
      transport: (r) => {
        seen.push(r);
        return Promise.resolve({ status: 200, headers: {}, body: '' });
      },
    });
    await s.send([ios()], { ...NOTE, badge: 12 });
    await s.send([ios()], { ...NOTE, badge: 0 });
    await s.send([ios()], NOTE);
    const aps = seen.map((r) => JSON.parse(r.body).aps as Record<string, unknown>);
    expect(aps[0]).toMatchObject({ badge: 12 });
    expect(aps[1]).toMatchObject({ badge: 0 });
    expect(aps[2]).not.toHaveProperty('badge');
  });

  it('web: a badge or channel on the note is ignored (Ruling 458)', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/notify/web-push.ts'), 'utf8');
    expect(src).not.toMatch(/badge|channel_id/);
  });

  it('rich alerts: an image on a photo host goes as notification.image (FCM) and mutable-content (APNs); any other image is dropped (Ruling 331)', async () => {
    const hosts = ['photos.gronext.test'];
    const good = 'https://photos.gronext.test/p/1.jpg';
    for (const bad of [
      'http://photos.gronext.test/p/1.jpg',
      'https://evil.example/p.jpg',
      'https://u@photos.gronext.test/p.jpg',
      'https://photos.gronext.test:8443/p.jpg',
      `https://photos.gronext.test/${'a'.repeat(500)}`,
    ])
      expect(pushImageAllowed(bad, hosts), bad).toBe(false);
    expect(pushImageAllowed(good, hosts)).toBe(true);

    const a = fakeFetch([oauthOk, () => json(200, {}), () => json(200, {})]);
    const fcm = new FcmSender({ serviceAccount: SA, fetch: a.f, imageHosts: hosts });
    await fcm.send([android()], { ...NOTE, image: good });
    await fcm.send([android()], { ...NOTE, image: 'https://evil.example/p.jpg' });
    const bodies = a.calls
      .slice(1)
      .map(
        (c) =>
          JSON.parse(String(c.init.body)) as { message: { notification: Record<string, string> } },
      );
    expect(bodies[0]?.message.notification.image).toBe(good);
    expect(bodies[1]?.message.notification).not.toHaveProperty('image');

    const seen: ApnsRequest[] = [];
    const apns = new ApnsSender({
      ...APNS,
      imageHosts: hosts,
      transport: (r) => {
        seen.push(r);
        return Promise.resolve({ status: 200, headers: {}, body: '' });
      },
    });
    await apns.send([ios()], { ...NOTE, image: good });
    await apns.send([ios()], { ...NOTE, image: 'https://evil.example/p.jpg' });
    expect(JSON.parse(seen[0]?.body ?? '')).toMatchObject({
      aps: { 'mutable-content': 1 },
      image: good,
    });
    expect(JSON.parse(seen[1]?.body ?? '')).not.toHaveProperty('image');
    expect(JSON.parse(seen[1]?.body ?? '').aps).not.toHaveProperty('mutable-content');
  });

  const APNS = {
    keyPem: P8,
    keyId: 'ABC123DEFG',
    teamId: 'TEAM123456',
    bundleId: 'in.gronext.my',
    env: 'production' as const,
  };

  it('apns: posts to the Apple host with the topic, push type, priority, expiry, collapse id and an ES256 provider token', async () => {
    const now = Date.parse('2026-11-23T06:00:00Z');
    const seen: ApnsRequest[] = [];
    const s = new ApnsSender({
      ...APNS,
      now: () => now,
      transport: (r) => {
        seen.push(r);
        return Promise.resolve({ status: 200, headers: {}, body: '' });
      },
    });
    expect(await s.send([ios()], NOTE)).toEqual([{ status: 'ok' }]);
    const r = seen[0];
    expect(r?.authority).toBe('https://api.push.apple.com');
    expect(r?.path).toBe(`/3/device/${APNS_TOKEN}`);
    expect(r?.headers).toMatchObject({
      'apns-topic': 'in.gronext.my',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(now / 1000) + 3600),
      'apns-collapse-id': N,
    });
    expect(JSON.parse(r?.body ?? '')).toEqual({
      aps: { alert: { title: NOTE.title, body: NOTE.body }, sound: 'default' },
      n: N,
      firm: FIRM,
    });
    const jwt = decodeJwt((r?.headers['authorization'] ?? '').replace(/^bearer /, ''));
    expect(jwt.head).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(jwt.claims).toEqual({ iss: 'TEAM123456', iat: Math.floor(now / 1000) });
    expect(
      verify('sha256', jwt.signed, { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, jwt.sig),
    ).toBe(true);
    const sandbox = new ApnsSender({
      ...APNS,
      env: 'sandbox',
      transport: (x) => {
        seen.push(x);
        return Promise.resolve({ status: 200, headers: {}, body: '' });
      },
    });
    await sandbox.send([ios()], { ...NOTE, marketing: true });
    expect(seen[1]?.authority).toBe('https://api.sandbox.push.apple.com');
    expect(seen[1]?.headers['apns-priority']).toBe('5');
  });

  it('apns: the provider token is kept for 50 minutes, then made again', () => {
    let now = Date.parse('2026-11-23T06:00:00Z');
    const s = new ApnsSender({
      ...APNS,
      now: () => now,
      transport: () => Promise.reject(new Error('x')),
    });
    const a = s.providerToken();
    now += 49 * 60_000;
    expect(s.providerToken()).toBe(a);
    now += 2 * 60_000;
    expect(s.providerToken()).not.toBe(a);
  });

  it('apns: after a 403 the provider token is made again at most once per 20 minutes (Ruling 332)', async () => {
    let now = Date.parse('2026-11-23T06:00:00Z');
    const auths: string[] = [];
    const s = new ApnsSender({
      ...APNS,
      now: () => now,
      transport: (x) => {
        auths.push(x.headers['authorization'] ?? '');
        return Promise.resolve({
          status: 403,
          headers: {},
          body: '{"reason":"InvalidProviderToken"}',
        });
      },
    });
    await s.send([ios('a')], NOTE);
    now += 60_000;
    await s.send([ios('b')], NOTE);
    now += 10 * 60_000;
    await s.send([ios('c')], NOTE);
    expect(new Set(auths).size).toBe(1);
    now += 10 * 60_000; // 21 minutes after the first token
    await s.send([ios('d')], NOTE); // this 403 drops the old token
    await s.send([ios('e')], NOTE);
    expect(auths[4]).not.toBe(auths[0]);
    expect(new Set(auths).size).toBe(2);
  });

  it('apns: maps 410 and BadDeviceToken to gone, DeviceTokenNotForTopic and 403 to refused (row kept), 429 and 5xx to failed with Retry-After; a transport error fails; nothing throws', async () => {
    const answers: (ApnsResponse | Error)[] = [
      { status: 410, headers: {}, body: '{"reason":"Unregistered"}' },
      { status: 400, headers: {}, body: '{"reason":"BadDeviceToken"}' },
      { status: 400, headers: {}, body: '{"reason":"DeviceTokenNotForTopic"}' },
      { status: 400, headers: {}, body: '{"reason":"PayloadTooLarge"}' },
      { status: 403, headers: {}, body: '{"reason":"InvalidProviderToken"}' },
      { status: 429, headers: { 'retry-after': '30' }, body: '{"reason":"TooManyRequests"}' },
      { status: 503, headers: {}, body: '' },
      new Error('GOAWAY'),
    ];
    let i = 0;
    const s = new ApnsSender({
      ...APNS,
      transport: () => {
        const a = answers[i++];
        return a instanceof Error || a === undefined
          ? Promise.reject(a ?? new Error('x'))
          : Promise.resolve(a);
      },
    });
    const out = await s.send(
      answers.map((_, k) => ios(`s${k}`)),
      NOTE,
    );
    expect(out).toEqual([
      { status: 'gone' },
      { status: 'gone' },
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'http_400' },
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'http_429', retryAfterSeconds: 30 },
      { status: 'failed', reason: 'http_503' },
      { status: 'failed', reason: 'network' },
    ]);
    // a token that is not APNs-shaped is never sent
    expect(await s.send([ios('x', 'ExponentPushToken[x]')], NOTE)).toEqual([{ status: 'gone' }]);
  });

  it('apns: the real transport talks only to the two Apple hosts', async () => {
    await expect(
      http2Transport()({
        authority: 'https://evil.example',
        path: '/3/device/x',
        headers: {},
        body: '',
      }),
    ).rejects.toThrow(/not an APNs host/);
  });

  it('apns: a silent peer fails the request, and the next request opens a new connection (review I1)', async () => {
    const sockets: Socket[] = [];
    const server = createServer((sock) => {
      sockets.push(sock); // accept and say nothing, as a firewall that dropped the session
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const authority = `http://127.0.0.1:${port}`;
    const t = http2Transport({ hosts: [authority], timeoutMs: 200 });
    const ask = () => t({ authority, path: '/3/device/x', headers: {}, body: '{}' });
    try {
      await expect(ask()).rejects.toThrow();
      await expect(ask()).rejects.toThrow();
      expect(sockets).toHaveLength(2);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('apns: an idle session is closed, so a later request opens a new connection', async () => {
    const h2 = h2Stub();
    await new Promise<void>((r) => h2.server.listen(0, '127.0.0.1', r));
    const authority = `http://127.0.0.1:${(h2.server.address() as AddressInfo).port}`;
    const t = http2Transport({ hosts: [authority], timeoutMs: 2000, idleMs: 100 });
    const ask = () => t({ authority, path: '/3/device/x', headers: {}, body: '{}' });
    try {
      expect((await ask()).status).toBe(200);
      expect((await ask()).status).toBe(200);
      expect(h2.sessions()).toBe(1); // reused while busy
      await new Promise((r) => setTimeout(r, 300));
      expect((await ask()).status).toBe(200);
      expect(h2.sessions()).toBe(2); // the idle one was closed
    } finally {
      await h2.close();
    }
  });

  it('the app sender sends Android to FCM and iPhone to APNs, outcomes in order; a throwing sender fails its own targets only', async () => {
    const fcm = new FakePushSender('test', 'app');
    const apns = { send: () => Promise.reject(new Error('boom')) };
    const s = new DirectAppPushSender(fcm, apns);
    const out = await s.send([ios('i1'), android('a1'), ios('i2'), android('a2'), web('w1')], NOTE);
    expect(out).toEqual([
      { status: 'failed', reason: 'sender_error' },
      { status: 'ok' },
      { status: 'failed', reason: 'sender_error' },
      { status: 'ok' },
      { status: 'failed', reason: 'platform' },
    ]);
    expect(fcm.pushes.map((p) => p.subscriptionId)).toEqual(['a1', 'a2']);
  });

  const pair = vapidPair();
  const VAPID = {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    subject: 'https://my.gronext.in',
    allowFake: false,
  };
  function webWith(answer: (i: number) => Promise<{ statusCode: number }>) {
    const seen: {
      sub: Parameters<WebPushTransport>[0];
      payload: string;
      opt: Parameters<WebPushTransport>[2];
    }[] = [];
    let i = 0;
    const transport: WebPushTransport = (sub, payload, opt) => {
      seen.push({ sub, payload, opt });
      return answer(i++);
    };
    return { s: new VapidWebPushSender({ ...VAPID, transport }), seen };
  }
  const httpErr = (statusCode: number, headers: Record<string, string> = {}) =>
    Object.assign(new Error('Received unexpected response code'), {
      statusCode,
      headers,
      endpoint: ENDPOINT,
    });

  it('web: the payload is title, body, n, firm; TTL, urgency, a 32-character topic and aes128gcm are set', async () => {
    const { s, seen } = webWith(() => Promise.resolve({ statusCode: 201 }));
    await s.send([web()], {
      ...NOTE,
      marketing: true,
      ttlSeconds: 900,
      image: 'https://photos.gronext.test/a.jpg',
    });
    expect(JSON.parse(seen[0]?.payload ?? '')).toEqual({
      title: NOTE.title,
      body: NOTE.body,
      n: N,
      firm: FIRM,
    });
    expect(seen[0]?.sub).toEqual({ endpoint: ENDPOINT, keys: { p256dh: P256, auth: AUTH } });
    expect(seen[0]?.opt).toEqual({
      vapidDetails: {
        subject: VAPID.subject,
        publicKey: VAPID.publicKey,
        privateKey: VAPID.privateKey,
      },
      TTL: 900,
      urgency: 'low',
      topic: N.replaceAll('-', ''),
      timeout: 10_000,
      contentEncoding: 'aes128gcm',
    });
    expect(seen[0]?.opt.topic).toHaveLength(32);
  });

  it('web: 201 ok; 404 and 410 gone; 403 refused; 429, 500, a 301 and a network error failed', async () => {
    const answers = [
      () => Promise.resolve({ statusCode: 201 }),
      () => Promise.reject(httpErr(404)),
      () => Promise.reject(httpErr(410)),
      () => Promise.reject(httpErr(403)),
      () => Promise.reject(httpErr(429, { 'retry-after': '60' })),
      () => Promise.reject(httpErr(500)),
      () => Promise.reject(httpErr(301)),
      () => Promise.reject(new Error('ECONNREFUSED')),
    ];
    const { s } = webWith((i) => (answers[i] ?? answers[0])!());
    const out = await s.send(
      answers.map((_, k) => web(`w${k}`)),
      NOTE,
    );
    expect(out).toEqual([
      { status: 'ok' },
      { status: 'gone' },
      { status: 'gone' },
      { status: 'failed', reason: 'credentials', refused: true },
      { status: 'failed', reason: 'http_429', retryAfterSeconds: 60 },
      { status: 'failed', reason: 'http_500' },
      { status: 'failed', reason: 'http_301' },
      { status: 'failed', reason: 'network' },
    ]);
  });

  it('web: a target whose endpoint is not a known push service is never sent and comes back gone', async () => {
    const { s, seen } = webWith(() => Promise.resolve({ statusCode: 201 }));
    const out = await s.send(
      [
        web('a', 'https://169.254.169.254/latest/meta-data'),
        web('b', 'https://fcm.googleapis.com.evil.example/x'),
        web('c', 'https://fake.push.invalid/x'),
        web('d', 'http://fcm.googleapis.com/x'),
      ],
      NOTE,
    );
    expect(out).toEqual([
      { status: 'gone' },
      { status: 'gone' },
      { status: 'gone' },
      { status: 'gone' },
    ]);
    expect(seen).toHaveLength(0);
    const fake = new VapidWebPushSender({
      ...VAPID,
      allowFake: true,
      transport: () => Promise.resolve({ statusCode: 201 }),
    });
    expect(await fake.send([web('c', 'https://fake.push.invalid/x')], NOTE)).toEqual([
      { status: 'ok' },
    ]);
  });

  it("no sender's outcome holds a token, an endpoint or a key", async () => {
    const outs: PushOutcome[][] = [];
    const f = fakeFetch([oauthOk, () => json(500, { error: { message: FCM_TOKEN } })]);
    outs.push(await new FcmSender({ serviceAccount: SA, fetch: f.f }).send([android()], NOTE));
    outs.push(
      await new ApnsSender({
        ...APNS,
        transport: () => Promise.resolve({ status: 500, headers: {}, body: APNS_TOKEN }),
      }).send([ios()], NOTE),
    );
    outs.push(await webWith(() => Promise.reject(httpErr(500))).s.send([web()], NOTE));
    const text = JSON.stringify(outs);
    for (const secret of [
      FCM_TOKEN,
      APNS_TOKEN,
      ENDPOINT,
      'secretEndpointPart',
      P256,
      AUTH,
      VAPID.privateKey,
      'ya29',
    ])
      expect(text).not.toContain(secret);
  });

  it('Retry-After takes seconds or a date, at most an hour', () => {
    const now = Date.parse('2026-11-23T06:00:00Z');
    expect(retryAfterSeconds('120', now)).toBe(120);
    expect(retryAfterSeconds('99999', now)).toBe(3600);
    expect(retryAfterSeconds(new Date(now + 90_000).toUTCString(), now)).toBe(90);
    expect(retryAfterSeconds('soon', now)).toBeUndefined();
    expect(retryAfterSeconds(undefined, now)).toBeUndefined();
  });

  it('vapid-keys prints a pair the config accepts', () => {
    for (let i = 0; i < 20; i++) {
      const lines = vapidKeyLines();
      const env = Object.fromEntries(lines.map((l) => l.split('=') as [string, string]));
      const c = loadConfig({
        DATABASE_URL_SYNC: 'postgres://u:p@localhost:5432/d',
        REDIS_URL: 'redis://localhost:6379',
        SYNC_HEALTH_PORT: '4101',
        SAP_SQL_HOST: 'sap.invalid',
        SAP_SQL_DB: 'db',
        SAP_SQL_USER: 'u',
        SAP_SQL_PASSWORD: 'p',
        NODE_ENV: 'test',
        OTP_SENDER: 'fake',
        MAILER: 'fake',
        WEB_PUSH: 'vapid',
        WEB_PUSH_SUBJECT: 'https://my.gronext.in',
        ...env,
      });
      expect(c.push.web.mode).toBe('vapid');
    }
  });
});

/** A plain-text HTTP/2 stand-in on 127.0.0.1 answering 200, counting sessions. */
function h2Stub() {
  let n = 0;
  const open = new Set<import('node:http2').ServerHttp2Session>();
  const server = createH2Server();
  server.on('session', (s) => {
    n += 1;
    open.add(s);
    s.on('close', () => open.delete(s));
  });
  server.on('stream', (stream: import('node:http2').ServerHttp2Stream) => {
    stream.respond({ ':status': 200 });
    stream.end();
  });
  return {
    server,
    sessions: () => n,
    close: () =>
      new Promise<void>((r) => {
        for (const s of open) s.destroy();
        server.close(() => r());
      }),
  };
}
