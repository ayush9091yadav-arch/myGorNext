import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configProblems, loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { PROVISIONING_HEADERS as H } from '../src/provisioning/contract.js';
import { buildProvisioningServer } from '../src/provisioning/server.js';
import { sign } from '../src/provisioning/signature.js';
import { loadProvisioningTls, provisioningTlsProblems } from '../src/provisioning/tls.js';
import { Seeder, testMobile, useIsolatedDatabase } from './helpers/db.js';
import { makeTestCa, type TestCa } from './helpers/tls-certs.js';

const KEY = Buffer.alloc(32, 9);
let tls: TestCa;
let other: TestCa;

beforeAll(() => {
  tls = makeTestCa();
  other = makeTestCa('mg-prov-tls-other-');
});
afterAll(() => {
  tls.cleanup();
  other.cleanup();
});

describe('PROVISIONING_TLS_* config', () => {
  const fakes = {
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
  };

  it('unset: plain http as before (no tls in the config)', () => {
    expect(loadConfig(fakes).provisioning.tls).toBeUndefined();
    expect(
      loadConfig({ ...fakes, PROVISIONING_TLS_CERT_FILE: '', PROVISIONING_TLS_KEY_FILE: ' ' })
        .provisioning.tls,
    ).toBeUndefined();
  });

  it('both set to a readable matching pair: https', () => {
    const c = loadConfig({
      ...fakes,
      PROVISIONING_TLS_CERT_FILE: tls.cert,
      PROVISIONING_TLS_KEY_FILE: tls.key,
    });
    expect(c.provisioning.tls).toEqual({ certFile: tls.cert, keyFile: tls.key });
  });

  it.each([
    [
      { PROVISIONING_TLS_CERT_FILE: 'CERT' },
      /PROVISIONING_TLS_KEY_FILE is required when PROVISIONING_TLS_CERT_FILE is set/,
    ],
    [
      { PROVISIONING_TLS_KEY_FILE: 'KEY' },
      /PROVISIONING_TLS_CERT_FILE is required when PROVISIONING_TLS_KEY_FILE is set/,
    ],
    [
      { PROVISIONING_TLS_CERT_FILE: '/nope/server.crt', PROVISIONING_TLS_KEY_FILE: 'KEY' },
      /PROVISIONING_TLS_CERT_FILE: the file cannot be read/,
    ],
    [
      { PROVISIONING_TLS_CERT_FILE: 'CERT', PROVISIONING_TLS_KEY_FILE: '/nope/server.key' },
      /PROVISIONING_TLS_KEY_FILE: the file cannot be read/,
    ],
    [
      { PROVISIONING_TLS_CERT_FILE: 'server.crt', PROVISIONING_TLS_KEY_FILE: 'KEY' },
      /PROVISIONING_TLS_CERT_FILE must be an absolute path/,
    ],
    [
      { PROVISIONING_TLS_CERT_FILE: 'KEY', PROVISIONING_TLS_KEY_FILE: 'KEY' },
      /PROVISIONING_TLS_CERT_FILE: not a PEM certificate/,
    ],
    [
      { PROVISIONING_TLS_CERT_FILE: 'CERT', PROVISIONING_TLS_KEY_FILE: 'OTHER_KEY' },
      /PROVISIONING_TLS_KEY_FILE: not a PEM private key for PROVISIONING_TLS_CERT_FILE/,
    ],
  ])('refused: %o', (set, why) => {
    const env: Record<string, string> = { ...fakes };
    const named: Record<string, string> = { CERT: tls.cert, KEY: tls.key, OTHER_KEY: other.key };
    for (const [k, v] of Object.entries(set)) env[k] = named[v] ?? v;
    expect(() => loadConfig(env)).toThrow(why);
    // check-config prints key names and reasons only, never a file's content.
    const problems = configProblems(env).join('\n');
    expect(problems).toMatch(why);
    expect(problems).not.toMatch(/BEGIN|PRIVATE/);
  });

  it('a directory is not a readable file', () => {
    expect(provisioningTlsProblems(tls.dir, tls.key, false)).toEqual([
      ['PROVISIONING_TLS_CERT_FILE', 'PROVISIONING_TLS_CERT_FILE: the file cannot be read'],
    ]);
  });

  it('production refuses a key readable by group or others; development allows it', () => {
    const open = join(tls.dir, 'open.key');
    copyFileSync(tls.key, open);
    chmodSync(open, 0o640);
    expect(provisioningTlsProblems(tls.cert, open, true)).toEqual([
      [
        'PROVISIONING_TLS_KEY_FILE',
        'PROVISIONING_TLS_KEY_FILE: the file is readable by group or others (chmod 400 or 600)',
      ],
    ]);
    expect(provisioningTlsProblems(tls.cert, open, false)).toEqual([]);
    chmodSync(open, 0o400);
    expect(provisioningTlsProblems(tls.cert, open, true)).toEqual([]);
  });

  it('a garbage key file is refused without echoing it', () => {
    const junk = join(tls.dir, 'junk.key');
    writeFileSync(junk, '-----BEGIN PRIVATE KEY-----\nnotakey\n-----END PRIVATE KEY-----\n', {
      mode: 0o600,
    });
    const p = provisioningTlsProblems(tls.cert, junk, true);
    expect(p).toHaveLength(1);
    expect(p[0]?.[1]).not.toMatch(/notakey/);
  });
});

describe('provisioning receiver over https', () => {
  let sync: pg.Pool;
  let admin: pg.Pool;
  let seed: Seeder;
  let release: () => Promise<void>;
  let lines: string[] = [];
  let card: string;
  const servers: FastifyInstance[] = [];

  beforeAll(async () => {
    const db = await useIsolatedDatabase('worker_provtls');
    release = db.release;
    sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
    admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
    seed = new Seeder(sync);
  });

  afterAll(async () => {
    await Promise.all(servers.map((s) => s.close()));
    await Promise.all([sync.end(), admin.end()]);
    await release();
  });

  beforeEach(async () => {
    await admin.query(
      `TRUNCATE provisioning.event, provisioning.quarantine, provisioning.held_change, audit.alert,
                auth.message_outbox, auth.membership, auth.person, core.firm CASCADE`,
    );
    card = `C-${randomUUID().slice(0, 8)}`;
    await seed.firm({ cardCode: card });
    lines = [];
  });

  async function start(allowedIps: string[], withTls = true): Promise<number> {
    const app = buildProvisioningServer({
      pool: sync,
      keys: new Map([['k1', KEY]]),
      allowedIps,
      log: createLogger({ write: (s: string) => void lines.push(s) }, 'debug'),
      limits: { dailyNewUsers: 10, dailyContactChanges: 3 },
      ...(withTls && { tls: loadProvisioningTls(tls.cert, tls.key) }),
    });
    servers.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    return (app.server.address() as AddressInfo).port;
  }

  function event(): string {
    return JSON.stringify({
      type: 'user.upsert',
      personRef: `PU-${randomUUID().slice(0, 8)}`,
      seq: 1,
      displayName: 'Test Person',
      mobile: testMobile(),
      email: null,
      status: 'active',
      memberships: [{ cardCode: card, role: 'owner', status: 'active' }],
      secondApprovalForMoreThan3Firms: false,
    });
  }

  function headers(raw: string, key = KEY): Record<string, string> {
    const eventId = randomUUID();
    const ts = String(Math.floor(Date.now() / 1000));
    return {
      'content-type': 'application/json',
      [H.keyId]: 'k1',
      [H.timestamp]: ts,
      [H.eventId]: eventId,
      [H.signature]: sign(key, 'k1', ts, eventId, Buffer.from(raw)),
    };
  }

  type Answer = { status: number; body: string };
  function postHttps(
    port: number,
    raw: string,
    h: Record<string, string>,
    o: { ca?: string; host?: string; servername?: string; maxVersion?: 'TLSv1.1' } = {},
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: o.host ?? '127.0.0.1',
          port,
          method: 'POST',
          path: '/provisioning/v1/events',
          headers: h,
          ...(o.ca !== undefined && { ca: readFileSync(o.ca) }),
          ...(o.servername !== undefined && { servername: o.servername }),
          ...(o.maxVersion !== undefined && { maxVersion: o.maxVersion, minVersion: 'TLSv1' }),
          rejectUnauthorized: true,
          agent: false,
        },
        (res) => {
          let body = '';
          res.on('data', (c: Buffer) => (body += c.toString('utf8')));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end(raw);
    });
  }

  it('a signed event over https, verified with the private CA, is applied', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    const res = await postHttps(port, raw, headers(raw), { ca: tls.ca });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ outcome: 'applied' });
    expect(lines.join('\n')).not.toMatch(/BEGIN|PRIVATE KEY/);
  });

  it('the source IP allow-list still applies over https (403)', async () => {
    const port = await start(['10.0.0.7']);
    const raw = event();
    const res = await postHttps(port, raw, headers(raw), { ca: tls.ca });
    expect(res.status).toBe(403);
    const n = await admin.query('SELECT 1 FROM provisioning.event');
    expect(n.rowCount).toBe(0);
  });

  it('the HMAC signature is still verified over https (401)', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    const res = await postHttps(port, raw, headers(raw, Buffer.alloc(32, 1)), { ca: tls.ca });
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ error: 'unauthorized' });
  });

  it('a client without the private CA, or another CA, refuses the certificate', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    await expect(postHttps(port, raw, headers(raw))).rejects.toThrow(
      /unable to verify|self[- ]signed|issuer/i,
    );
    await expect(postHttps(port, raw, headers(raw), { ca: other.ca })).rejects.toThrow(
      /unable to verify|self[- ]signed|issuer|signature/i,
    );
  });

  it('the host name is checked against the certificate', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    await expect(
      postHttps(port, raw, headers(raw), { ca: tls.ca, servername: 'sales.example.test' }),
    ).rejects.toThrow(/altnames|does not match/i);
  });

  it('TLS below 1.2 is refused', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    await expect(
      postHttps(port, raw, headers(raw), { ca: tls.ca, maxVersion: 'TLSv1.1' }),
    ).rejects.toThrow();
  });

  it('plain http to the https receiver gets no provisioning answer', async () => {
    const port = await start(['127.0.0.1']);
    const raw = event();
    const outcome = await new Promise<string>((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/provisioning/v1/events',
          headers: headers(raw),
        },
        (res) => resolve(`status ${res.statusCode}`),
      );
      req.on('error', () => resolve('error'));
      req.end(raw);
    });
    expect(outcome).not.toBe('status 200');
    const n = await admin.query('SELECT 1 FROM provisioning.event');
    expect(n.rowCount).toBe(0);
  });

  it('without tls the receiver still speaks plain http', async () => {
    const port = await start(['127.0.0.1'], false);
    const raw = event();
    const outcome = await new Promise<Answer>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/provisioning/v1/events',
          headers: headers(raw),
        },
        (res) => {
          let body = '';
          res.on('data', (c: Buffer) => (body += c.toString('utf8')));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end(raw);
    });
    expect(outcome.status).toBe(200);
    expect(JSON.parse(outcome.body)).toMatchObject({ outcome: 'applied' });
  });
});
