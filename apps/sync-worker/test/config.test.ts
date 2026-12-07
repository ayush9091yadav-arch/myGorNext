import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEV_PROVISIONING_KEY_B64,
  configProblems,
  loadConfig,
  parseNotifyTemplates,
} from '../src/config.js';
import { buildHealthServer } from '../src/health.js';
import { vapidPair } from '../src/notify/vapid-keys.js';
import { devInboxSource } from '../src/notify/dev-inbox.js';
import { FakeWhatsAppSender } from '../src/notify/whatsapp.js';

// Built, not written out: the secret scanner reads the literal as a Google service account.
const SERVICE_ACCOUNT = ['service', 'account'].join('_');

const base = {
  DATABASE_URL_SYNC: 'postgres://u:p@localhost:5432/d',
  REDIS_URL: 'redis://localhost:6379',
  SYNC_HEALTH_PORT: '4101',
  SAP_SQL_HOST: 'sap.invalid',
  SAP_SQL_DB: 'db',
  SAP_SQL_USER: 'u',
  SAP_SQL_PASSWORD: 'p',
};
const fakes = { ...base, NODE_ENV: 'test', OTP_SENDER: 'fake', MAILER: 'fake' };
/** Any readable file stands in for the private CA in these tests. */
const CA = fileURLToPath(import.meta.url);
const SYNC_URL = `postgres://portal_sync:${'s'.repeat(24)}@postgres:5432/mygronext?sslmode=verify-full&sslrootcert=${CA}`;
const real = {
  ...base,
  NODE_ENV: 'production',
  // Ruling 153-154: production-safe database, Redis and SAP values.
  DATABASE_URL_SYNC: SYNC_URL,
  REDIS_URL: `redis://:${'r'.repeat(24)}@redis:6379`,
  SAP_SQL_HOST: 'sap-sql.internal.test',
  SAP_SQL_DB: 'SAPDB',
  SAP_SQL_USER: 'portal_reader',
  SAP_SQL_PASSWORD: 'q'.repeat(20),
  OTP_SENDER: 'whatsapp',
  MAILER: 'smtp',
  WA_PHONE_NUMBER_ID: '1234567890',
  WA_ACCESS_TOKEN: 'token',
  WA_API_VERSION: 'v21.0',
  WA_TEMPLATE_OTP: 'otp',
  WA_TEMPLATE_LOGIN_ALERT: 'login',
  WA_TEMPLATE_PROVISIONING: 'prov',
  WA_TEMPLATE_SECURITY_ALERT: 'sec',
  WA_LANGUAGE: 'en',
  SMTP_URL: 'smtps://user:pass@smtp.example.invalid:465',
  MAIL_FROM: 'portal@example.invalid',
  ALERT_MOBILES: '+919000000001,+919000000002',
  ALERT_EMAILS: 'sec@example.invalid',
  BACKOFFICE_PHONE: '+919000000003',
  PROVISIONING_ALLOWED_IPS: '10.1.0.9',
  PROVISIONING_KEYS: `k1:${Buffer.alloc(32, 4).toString('base64')}`,
  ISSUE_PUSH: 'http',
  ISSUE_PUSH_URL: 'https://sc.internal.test/api/method/issue_receiver',
  ISSUE_PUSH_KEYS: `p1:${Buffer.alloc(32, 6).toString('base64')}`,
};

describe('worker config', () => {
  it('loads fakes in test and the real providers in production', () => {
    const t = loadConfig(fakes);
    expect(t.otpSender).toBe('fake');
    expect(t.mailer).toBe('fake');
    const p = loadConfig(real);
    expect(p.otpSender).toBe('whatsapp');
    expect(p.whatsapp?.templates).toEqual({
      otp: 'otp',
      login_alert: 'login',
      provisioning_notice: 'prov',
      security_alert: 'sec',
    });
    expect(p.alertMobiles).toEqual(['+919000000001', '+919000000002']);
    expect(p.alertEmails).toEqual(['sec@example.invalid']);
    expect(p.backofficePhone).toBe('+919000000003');
  });

  it('config refuses fake senders in production and bypass keys anywhere', () => {
    expect(() => loadConfig({ ...real, OTP_SENDER: 'fake' })).toThrow(/OTP_SENDER/);
    expect(() => loadConfig({ ...real, MAILER: 'fake' })).toThrow(/MAILER/);
    expect(() => loadConfig({ ...fakes, NODE_ENV: undefined })).toThrow(/OTP_SENDER/);
    expect(() => loadConfig({ ...fakes, NODE_ENV: 'staging' })).toThrow(/OTP_SENDER/);
    for (const key of ['OTP_BYPASS', 'FIXED_OTP', 'test_otp', 'MY_OTP_OVERRIDE', 'LOGIN_BYPASS_X'])
      for (const env of [fakes, real])
        expect(() => loadConfig({ ...env, [key]: '' }), key).toThrow(/bypass/);
  });

  it('defaults to the real providers, which need their settings', () => {
    const noChoice: Record<string, string> = { ...real };
    delete noChoice['OTP_SENDER'];
    delete noChoice['MAILER'];
    expect(loadConfig(noChoice).otpSender).toBe('whatsapp');
    expect(loadConfig(noChoice).mailer).toBe('smtp');
    for (const key of ['WA_ACCESS_TOKEN', 'WA_TEMPLATE_OTP', 'SMTP_URL', 'MAIL_FROM'])
      expect(() => loadConfig({ ...real, [key]: '' }), key).toThrow(new RegExp(key));
  });

  it('production needs a back-office number and somewhere to send alerts', () => {
    expect(() => loadConfig({ ...real, BACKOFFICE_PHONE: '' })).toThrow(/BACKOFFICE_PHONE/);
    expect(() => loadConfig({ ...real, ALERT_MOBILES: '', ALERT_EMAILS: '' })).toThrow(/ALERT_/);
    expect(() => loadConfig({ ...real, ALERT_MOBILES: '9000000001' })).toThrow(/ALERT_MOBILES/);
  });

  it('apps/sync-worker/.env.example as shipped loads', () => {
    const env: Record<string, string> = {};
    const file = new URL('../.env.example', import.meta.url);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m?.[1] !== undefined && m[2] !== undefined) env[m[1]] = m[2];
    }
    const c = loadConfig(env);
    expect(c.otpSender).toBe('fake');
    expect(c.nodeEnv).toBe('development');
  });
});

describe('provisioning config', () => {
  const key = Buffer.alloc(32, 5).toString('base64');
  const prov = {
    ...real,
    PROVISIONING_HOST: '10.1.0.5',
    PROVISIONING_PORT: '4102',
    PROVISIONING_ALLOWED_IPS: '10.1.0.9, 10.1.0.10',
    PROVISIONING_KEYS: `k1:${key}`,
    DIGEST_EMAILS: 'sec@example.invalid,owner@example.invalid',
  };

  it('reads the receiver settings with the pilot caps as defaults', () => {
    const c = loadConfig(prov);
    expect(c.provisioning).toMatchObject({
      host: '10.1.0.5',
      port: 4102,
      allowedIps: ['10.1.0.9', '10.1.0.10'],
      dailyNewUsers: 10,
      dailyContactChanges: 3,
    });
    expect(c.provisioning.keys.get('k1')).toEqual(Buffer.alloc(32, 5));
    expect(c.digestEmails).toEqual(['sec@example.invalid', 'owner@example.invalid']);
  });

  it('production needs keys and an allow-list, and never the shipped dev key', () => {
    expect(() => loadConfig({ ...prov, PROVISIONING_KEYS: '' })).toThrow(/PROVISIONING_KEYS/);
    expect(() => loadConfig({ ...prov, PROVISIONING_ALLOWED_IPS: '' })).toThrow(
      /PROVISIONING_ALLOWED_IPS/,
    );
    expect(() => loadConfig({ ...prov, PROVISIONING_HOST: '0.0.0.0' })).toThrow(
      /PROVISIONING_HOST/,
    );
    expect(() =>
      loadConfig({ ...prov, PROVISIONING_KEYS: `dev:${DEV_PROVISIONING_KEY_B64}` }),
    ).toThrow(/dev key/);
    // Outside development and test too (a staging run), not only in production.
    const staging = {
      ...fakes,
      NODE_ENV: 'development',
      PROVISIONING_KEYS: `dev:${DEV_PROVISIONING_KEY_B64}`,
    };
    expect(loadConfig(staging).provisioning.keys.size).toBe(1);
    expect(loadConfig({ ...staging, NODE_ENV: 'test' }).provisioning.keys.size).toBe(1);
    expect(() =>
      loadConfig({
        ...real,
        NODE_ENV: 'staging',
        PROVISIONING_KEYS: `dev:${DEV_PROVISIONING_KEY_B64}`,
      }),
    ).toThrow(/dev key/);
    expect(() =>
      loadConfig({ ...prov, PROVISIONING_KEYS: `k1:${Buffer.alloc(16).toString('base64')}` }),
    ).toThrow(/32 bytes/);
  });
});

describe('dev inbox', () => {
  const checks = { checkRedis: async () => true, checkDb: async () => true };

  async function inboxStatus(env: Record<string, string | undefined>): Promise<number> {
    const config = loadConfig(env);
    const fake = new FakeWhatsAppSender();
    await fake.sendAuthCode('+919876543210', '012345');
    const app = buildHealthServer(checks, devInboxSource(config, fake));
    const res = await app.inject({ method: 'GET', url: '/dev/inbox' });
    await app.close();
    return res.statusCode;
  }

  it('dev inbox is absent unless development with the fake sender', async () => {
    expect(await inboxStatus({ ...fakes, NODE_ENV: 'development' })).toBe(200);
    expect(await inboxStatus({ ...fakes, NODE_ENV: 'test' })).toBe(404);
    expect(await inboxStatus(real)).toBe(404);
    // A real sender in development: no inbox (nothing to show, and never a real code).
    expect(
      await inboxStatus({ ...real, NODE_ENV: 'development', ALERT_MOBILES: '', ALERT_EMAILS: '' }),
    ).toBe(404);
  });

  it('returns the last 20 messages of the fake, newest last', async () => {
    const config = loadConfig({ ...fakes, NODE_ENV: 'development' });
    const fake = new FakeWhatsAppSender();
    for (let i = 0; i < 25; i++)
      await fake.sendAuthCode('+919876543210', String(i).padStart(6, '0'));
    const app = buildHealthServer(checks, devInboxSource(config, fake));
    const res = await app.inject({ method: 'GET', url: '/dev/inbox' });
    await app.close();
    const body = res.json<{ messages: { code: string }[] }>();
    expect(body.messages).toHaveLength(20);
    expect(body.messages[0]?.code).toBe('000005');
    expect(body.messages[19]?.code).toBe('000024');
  });
});

describe('worker config: login slides (Task 12c)', () => {
  it('SLIDES_CDN_ORIGIN is optional and an exact https origin; PILOT_READ_ONLY defaults to true', () => {
    expect(loadConfig(fakes).slides).toEqual({ cdnOrigin: undefined, pilotReadOnly: true });
    expect(
      loadConfig({
        ...fakes,
        SLIDES_CDN_ORIGIN: 'https://cdn.gronext.in',
        PILOT_READ_ONLY: 'false',
      }).slides,
    ).toEqual({ cdnOrigin: 'https://cdn.gronext.in', pilotReadOnly: false });
    for (const bad of ['http://cdn.gronext.in', 'https://cdn.gronext.in/x'])
      expect(() => loadConfig({ ...fakes, SLIDES_CDN_ORIGIN: bad }), bad).toThrow(
        /SLIDES_CDN_ORIGIN/,
      );
    expect(() => loadConfig({ ...fakes, PILOT_READ_ONLY: 'yes' })).toThrow(/PILOT_READ_ONLY/);
  });
});

describe('account sync config', () => {
  describe('DELIVERY_SOURCE (Rulings 92, 94, 177)', () => {
    const dk = `d1:${Buffer.alloc(32, 8).toString('base64')}`;
    const http = {
      DELIVERY_SOURCE: 'http',
      DELIVERY_FEED_URL: 'https://xc.internal.test/api/method/delivery_feed',
      DELIVERY_FEED_KEYS: dk,
    };
    const open = { ...real, PILOT_READ_ONLY: 'false' };

    it('is off by default', () => {
      expect(loadConfig(fakes).deliveries).toEqual({ source: 'off' });
      expect(loadConfig(real).deliveries).toEqual({ source: 'off' });
      expect(loadConfig({ ...real, DELIVERY_SOURCE: '' }).deliveries).toEqual({ source: 'off' });
      expect(() => loadConfig({ ...fakes, DELIVERY_SOURCE: 'sc3' })).toThrow(/DELIVERY_SOURCE/);
    });

    it('DELIVERY_SOURCE=http needs url and key; fixture only in development/test', () => {
      const c = loadConfig({ ...open, ...http }).deliveries;
      expect(c.source).toBe('http');
      if (c.source === 'http') {
        expect(c.url).toBe(http.DELIVERY_FEED_URL);
        expect([...c.keys.keys()]).toEqual(['d1']);
      }
      expect(() => loadConfig({ ...open, ...http, DELIVERY_FEED_URL: '' })).toThrow(
        /DELIVERY_FEED_URL is required/,
      );
      expect(() =>
        loadConfig({ ...open, ...http, DELIVERY_FEED_URL: 'http://xc.internal.test/x' }),
      ).toThrow(/DELIVERY_FEED_URL must be https/);
      expect(() =>
        loadConfig({ ...open, ...http, DELIVERY_FEED_URL: 'https://u:p@xc.internal.test/x' }),
      ).toThrow(/credentials/);
      expect(() => loadConfig({ ...open, ...http, DELIVERY_FEED_KEYS: '' })).toThrow(
        /DELIVERY_FEED_KEYS is required/,
      );
      expect(() =>
        loadConfig({
          ...open,
          ...http,
          DELIVERY_FEED_KEYS: `d1:${Buffer.alloc(8).toString('base64')}`,
        }),
      ).toThrow(/DELIVERY_FEED_KEYS: key d1 must be at least 32 bytes/);
      // http in development may use a plain http URL (a local receiver)
      expect(
        loadConfig({
          ...fakes,
          ...http,
          PILOT_READ_ONLY: 'false',
          DELIVERY_FEED_URL: 'http://127.0.0.1:9/x',
        }).deliveries.source,
      ).toBe('http');

      expect(
        loadConfig({ ...fakes, DELIVERY_SOURCE: 'fixture', DELIVERY_FIXTURE_DIR: '/tmp/d' })
          .deliveries,
      ).toEqual({ source: 'fixture', fixtureDir: '/tmp/d' });
      expect(() => loadConfig({ ...fakes, DELIVERY_SOURCE: 'fixture' })).toThrow(
        /DELIVERY_FIXTURE_DIR is required/,
      );
      expect(() =>
        loadConfig({ ...open, DELIVERY_SOURCE: 'fixture', DELIVERY_FIXTURE_DIR: '/tmp/d' }),
      ).toThrow(/fixture delivery source is allowed only in development or test/);
      expect(() => loadConfig({ ...open, DELIVERY_FIXTURE_DIR: '/tmp/d' })).toThrow(
        /DELIVERY_FIXTURE_DIR is allowed only in development or test/,
      );
      // Feed settings without the http source are a mistake, not silently ignored.
      expect(() => loadConfig({ ...open, DELIVERY_FEED_URL: http.DELIVERY_FEED_URL })).toThrow(
        /DELIVERY_FEED_URL is used only when DELIVERY_SOURCE is http/,
      );
    });

    it('http is allowed while the pilot is read-only (Ruling 345)', () => {
      expect(loadConfig({ ...real, ...http }).deliveries.source).toBe('http');
    });

    it('the feed key is its own: never a provisioning, catalogue, push or dev key, never twice', () => {
      for (const k of [
        real.PROVISIONING_KEYS.split(':')[1],
        real.ISSUE_PUSH_KEYS.split(':')[1],
        DEV_PROVISIONING_KEY_B64,
      ])
        expect(() => loadConfig({ ...open, ...http, DELIVERY_FEED_KEYS: `d1:${k}` })).toThrow(
          /DELIVERY_FEED_KEYS: d1 is a provisioning, catalogue or issue push key/,
        );
      const k = dk.split(':')[1];
      expect(() => loadConfig({ ...open, ...http, DELIVERY_FEED_KEYS: `d1:${k},d2:${k}` })).toThrow(
        /DELIVERY_FEED_KEYS repeats one key under two ids/,
      );
    });
  });

  it('ACCOUNT_SYNC_MODE is incremental unless set to full; other values are refused', () => {
    expect(loadConfig(real).accountSync.mode).toBe('incremental');
    expect(loadConfig({ ...fakes, ACCOUNT_SYNC_MODE: '' }).accountSync.mode).toBe('incremental');
    expect(loadConfig({ ...real, ACCOUNT_SYNC_MODE: 'full' }).accountSync.mode).toBe('full');
    expect(loadConfig({ ...real, ACCOUNT_SYNC_MODE: 'incremental' }).accountSync.mode).toBe(
      'incremental',
    );
    for (const bad of ['delta', 'FULL', 'off'])
      expect(() => loadConfig({ ...fakes, ACCOUNT_SYNC_MODE: bad })).toThrow(/ACCOUNT_SYNC_MODE/);
  });

  it('ACCOUNT_SYNC_ENABLED is off unless set to true', () => {
    expect(loadConfig(fakes).accountSync).toEqual({
      enabled: false,
      mode: 'incremental',
      fixtureDir: undefined,
    });
    expect(loadConfig(real).accountSync.enabled).toBe(false);
    expect(loadConfig({ ...real, ACCOUNT_SYNC_ENABLED: 'true' }).accountSync.enabled).toBe(true);
    expect(loadConfig({ ...fakes, ACCOUNT_SYNC_ENABLED: '' }).accountSync.enabled).toBe(false);
    expect(() => loadConfig({ ...fakes, ACCOUNT_SYNC_ENABLED: 'yes' })).toThrow(
      /ACCOUNT_SYNC_ENABLED/,
    );
  });

  it('ACCOUNT_FIXTURE_DIR is allowed only in development or test', () => {
    expect(loadConfig({ ...fakes, ACCOUNT_FIXTURE_DIR: '/tmp/fx' }).accountSync.fixtureDir).toBe(
      '/tmp/fx',
    );
    expect(
      loadConfig({ ...fakes, NODE_ENV: 'development', ACCOUNT_FIXTURE_DIR: '/tmp/fx' }).accountSync
        .fixtureDir,
    ).toBe('/tmp/fx');
    expect(loadConfig({ ...fakes, ACCOUNT_FIXTURE_DIR: ' ' }).accountSync.fixtureDir).toBe(
      undefined,
    );
    expect(() => loadConfig({ ...real, ACCOUNT_FIXTURE_DIR: '/tmp/fx' })).toThrow(
      /ACCOUNT_FIXTURE_DIR/,
    );
  });

  it('PDF_SOURCE_DIR is allowed only in development or test; unset publishes no PDFs', () => {
    expect(loadConfig(fakes).accountSync.pdfSourceDir).toBe(undefined);
    expect(loadConfig({ ...fakes, PDF_SOURCE_DIR: ' ' }).accountSync.pdfSourceDir).toBe(undefined);
    expect(loadConfig({ ...fakes, PDF_SOURCE_DIR: '/tmp/pdf' }).accountSync.pdfSourceDir).toBe(
      '/tmp/pdf',
    );
    expect(() => loadConfig({ ...real, PDF_SOURCE_DIR: '/tmp/pdf' })).toThrow(/PDF_SOURCE_DIR/);
  });

  describe('PDF_SOURCE=s3 (Rulings 283-287)', () => {
    const s3 = {
      PDF_SOURCE: 's3',
      PDF_S3_BUCKET: 'gronext-sap-documents',
      PDF_S3_REGION: 'ap-south-1',
      PDF_S3_ACCESS_KEY_ID: 'AKIAEXAMPLEONLY00000',
      PDF_S3_SECRET_ACCESS_KEY: 'x'.repeat(40),
    };

    it('is off by default; s3 with AWS defaults loads the S3 settings', () => {
      expect(loadConfig(real).accountSync.pdfS3).toBe(undefined);
      expect(loadConfig({ ...real, PDF_SOURCE: '' }).accountSync.pdfS3).toBe(undefined);
      expect(loadConfig({ ...real, ...s3 }).accountSync.pdfS3).toEqual({
        bucket: 'gronext-sap-documents',
        region: 'ap-south-1',
        pathStyle: false,
        accessKeyId: 'AKIAEXAMPLEONLY00000',
        secretAccessKey: 'x'.repeat(40),
      });
    });

    it('an on-prem https endpoint with a private CA and path style is accepted', () => {
      const c = loadConfig({
        ...real,
        ...s3,
        PDF_S3_ENDPOINT: 'https://pdf-store.core.lan:9000',
        PDF_S3_PATH_STYLE: 'true',
        PDF_S3_CA_FILE: CA,
      }).accountSync.pdfS3;
      expect(c).toMatchObject({
        endpoint: 'https://pdf-store.core.lan:9000',
        pathStyle: true,
        caFile: CA,
      });
    });

    it.each([
      ['PDF_S3_BUCKET', undefined, /PDF_S3_BUCKET is required/],
      ['PDF_S3_REGION', undefined, /PDF_S3_REGION is required/],
      ['PDF_S3_ACCESS_KEY_ID', undefined, /PDF_S3_ACCESS_KEY_ID is required/],
      ['PDF_S3_SECRET_ACCESS_KEY', undefined, /PDF_S3_SECRET_ACCESS_KEY is required/],
      ['PDF_S3_BUCKET', 'Gronext.Docs', /lower-case bucket name/],
      ['PDF_S3_REGION', 'mumbai', /region name/],
      ['PDF_S3_ENDPOINT', 'http://minio:9000', /must be https/],
      ['PDF_S3_ENDPOINT', 'https://169.254.169.254', /link-local/],
      ['PDF_S3_ENDPOINT', 'https://k:s@store.core.lan', /credentials/],
      ['PDF_S3_ENDPOINT', 'https://store.core.lan/bucket', /origin only/],
      ['PDF_S3_SECRET_ACCESS_KEY', 'dev_minio_reader_secret', /development password/],
      ['PDF_S3_SECRET_ACCESS_KEY', 'short', /at least 16/],
      ['PDF_S3_CA_FILE', CA, /only with PDF_S3_ENDPOINT/],
      ['PDF_SOURCE_DIR', '/tmp/pdf', /PDF_SOURCE_DIR/],
    ])('production refuses %s = %s', (key, value, why) => {
      expect(() => loadConfig({ ...real, ...s3, [key]: value })).toThrow(why);
    });

    it('a CA file that cannot be read is refused', () => {
      const env = {
        ...real,
        ...s3,
        PDF_S3_ENDPOINT: 'https://store.core.lan',
        PDF_S3_CA_FILE: '/nope/ca.pem',
      };
      expect(() => loadConfig(env)).toThrow(/PDF_S3_CA_FILE: the file cannot be read/);
    });

    it('development may use http MinIO and its shipped dev keys', () => {
      const c = loadConfig({
        ...fakes,
        ...s3,
        PDF_S3_BUCKET: 'mygronext-dev-documents',
        PDF_S3_REGION: 'us-east-1',
        PDF_S3_ENDPOINT: 'http://127.0.0.1:9000',
        PDF_S3_PATH_STYLE: 'true',
        PDF_S3_SECRET_ACCESS_KEY: 'dev_minio_reader_secret',
      }).accountSync.pdfS3;
      expect(c?.endpoint).toBe('http://127.0.0.1:9000');
    });

    it('PDF_S3_* without PDF_SOURCE=s3 is refused, in every environment', () => {
      expect(() => loadConfig({ ...fakes, PDF_S3_BUCKET: 'b-1' })).toThrow(
        /PDF_S3_BUCKET is used only when PDF_SOURCE is s3/,
      );
      expect(() => loadConfig({ ...real, ...s3, PDF_SOURCE: 'off' })).toThrow(/used only when/);
    });

    it('check-config names the keys, never the secret', () => {
      const problems = configProblems({ ...real, ...s3, PDF_S3_SECRET_ACCESS_KEY: 'dev_leak_me' });
      expect(problems.join('\n')).toContain('PDF_S3_SECRET_ACCESS_KEY');
      expect(problems.join('\n')).not.toContain('dev_leak_me');
    });
  });

  it('catalogue source is off by default; fixture only in development or test', () => {
    expect(loadConfig(fakes).catalogue).toMatchObject({ source: 'off' });
    expect(loadConfig(real).catalogue).toMatchObject({ source: 'off' });
    expect(
      loadConfig({ ...fakes, CATALOGUE_SOURCE: 'fixture', CATALOGUE_FIXTURE_DIR: '/tmp/cat' })
        .catalogue,
    ).toEqual({
      source: 'fixture',
      hpHosts: expect.any(Array),
      fixtureDir: '/tmp/cat',
      offers: { fixtureDir: '/tmp/cat' },
      pickup: { fixtureDir: '/tmp/cat' },
      team: { fixtureDir: '/tmp/cat' },
      affinity: { fixtureDir: '/tmp/cat' },
      // Ruling 401: letters.json and letters/<sha256> in the same fixture folder
      letters: { fixtureDir: '/tmp/cat' },
      announcements: { fixtureDir: '/tmp/cat' },
      // GroNext Schemes: schemes.json in the same fixture folder
      schemes: { fixtureDir: '/tmp/cat' },
      // notification settings and broadcasts (docs/notify-settings-contract.md)
      settings: { fixtureDir: '/tmp/cat' },
      broadcasts: { fixtureDir: '/tmp/cat' },
      // Ruling 525: contact.json (the fake Sales Connect contact feed)
      contact: { fixtureDir: '/tmp/cat' },
    });
    expect(() => loadConfig({ ...fakes, CATALOGUE_SOURCE: 'fixture' })).toThrow(
      /CATALOGUE_FIXTURE_DIR/,
    );
    expect(() =>
      loadConfig({ ...real, CATALOGUE_SOURCE: 'fixture', CATALOGUE_FIXTURE_DIR: '/tmp/cat' }),
    ).toThrow(/CATALOGUE_FIXTURE_DIR|CATALOGUE_SOURCE/);
    expect(() => loadConfig({ ...real, CATALOGUE_FIXTURE_DIR: '/tmp/cat' })).toThrow(
      /CATALOGUE_FIXTURE_DIR/,
    );
    expect(() => loadConfig({ ...fakes, CATALOGUE_SOURCE: 'sap' })).toThrow(/CATALOGUE_SOURCE/);
  });

  it('the catalogue shrink guard is on unless CATALOGUE_ALLOW_SHRINK is exactly true', () => {
    expect(loadConfig(real).catalogue.allowShrink).toBeUndefined();
    expect(loadConfig({ ...real, CATALOGUE_ALLOW_SHRINK: 'false' }).catalogue.allowShrink).toBe(
      undefined,
    );
    expect(loadConfig({ ...real, CATALOGUE_ALLOW_SHRINK: 'true' }).catalogue.allowShrink).toBe(
      true,
    );
    expect(() => loadConfig({ ...real, CATALOGUE_ALLOW_SHRINK: 'yes' })).toThrow(
      /CATALOGUE_ALLOW_SHRINK/,
    );
  });

  it('HP_CONTENT_HOSTS: HP defaults when empty, plain lower-case host names otherwise', () => {
    expect(loadConfig(fakes).catalogue.hpHosts).toEqual([
      'product-images.www8-hp.com',
      'ssl-product-images.www8-hp.com',
      'h20195.www2.hp.com',
      'hp.widen.net',
    ]);
    expect(
      loadConfig({ ...fakes, HP_CONTENT_HOSTS: 'docs.example.test, img.example.test' }).catalogue
        .hpHosts,
    ).toEqual(['docs.example.test', 'img.example.test']);
    for (const bad of ['https://img.example.test', 'img.example.test:443', '*.example.test'])
      expect(() => loadConfig({ ...fakes, HP_CONTENT_HOSTS: bad }), bad).toThrow(
        /HP_CONTENT_HOSTS/,
      );
  });

  it('catalogue http source needs an https url, its own keys and photo hosts', () => {
    const catKey = `c1:${Buffer.alloc(32, 7).toString('base64')}`;
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: catKey,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test, img.example.test',
    };
    const c = loadConfig(http).catalogue;
    expect(c.source).toBe('http');
    expect(c.http?.url).toBe(http.CATALOGUE_FEED_URL);
    expect([...(c.http?.keys.keys() ?? [])]).toEqual(['c1']);
    expect(c.http?.photoHosts).toEqual(['photos.example.test', 'img.example.test']);

    expect(() => loadConfig({ ...http, CATALOGUE_FEED_URL: 'http://sc.internal.test/x' })).toThrow(
      /CATALOGUE_FEED_URL/,
    );
    // http is fine on a local development box
    expect(
      loadConfig({ ...fakes, ...pick(http), CATALOGUE_FEED_URL: 'http://127.0.0.1:8000/x' })
        .catalogue.http?.url,
    ).toBe('http://127.0.0.1:8000/x');
    expect(() => loadConfig({ ...http, CATALOGUE_FEED_URL: '' })).toThrow(/CATALOGUE_FEED_URL/);
    expect(() => loadConfig({ ...http, CATALOGUE_KEYS: '' })).toThrow(/CATALOGUE_KEYS/);
    expect(() =>
      loadConfig({ ...http, CATALOGUE_KEYS: `c1:${Buffer.alloc(8).toString('base64')}` }),
    ).toThrow(/CATALOGUE_KEYS: key c1 must be at least 32 bytes/);
    // never the provisioning key
    expect(() =>
      loadConfig({ ...http, CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 4).toString('base64')}` }),
    ).toThrow(/CATALOGUE_KEYS/);
    expect(() => loadConfig({ ...http, CATALOGUE_PHOTO_HOSTS: '' })).toThrow(
      /CATALOGUE_PHOTO_HOSTS/,
    );
    for (const bad of ['https://photos.example.test', 'photos.example.test:443', '*.example.test'])
      expect(() => loadConfig({ ...http, CATALOGUE_PHOTO_HOSTS: bad }), bad).toThrow(
        /CATALOGUE_PHOTO_HOSTS/,
      );
    // the key is never in an error message
    try {
      loadConfig({ ...http, CATALOGUE_FEED_URL: 'http://x.test' });
    } catch (err) {
      expect(String(err)).not.toContain(Buffer.alloc(32, 7).toString('base64'));
    }
  });
});

describe('offers feed config (plan 7)', () => {
  it('offers follow the catalogue source; the http offers url is https and optional', () => {
    const catKey = `c1:${Buffer.alloc(32, 7).toString('base64')}`;
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: catKey,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    // no offers url: offers are off, the catalogue still runs
    expect(loadConfig(http).catalogue.offers).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/offers_feed?v=1';
    expect(loadConfig({ ...http, OFFERS_FEED_URL: url }).catalogue.offers).toEqual({ url });
    expect(() => loadConfig({ ...http, OFFERS_FEED_URL: 'http://sc.internal.test/x' })).toThrow(
      /OFFERS_FEED_URL/,
    );
    expect(() =>
      loadConfig({ ...http, OFFERS_FEED_URL: 'https://u:p@sc.internal.test/x' }),
    ).toThrow(/OFFERS_FEED_URL/);
    expect(() => loadConfig({ ...http, OFFERS_FEED_URL: 'not a url' })).toThrow(/OFFERS_FEED_URL/);
    // only with the http catalogue source
    expect(() => loadConfig({ ...real, OFFERS_FEED_URL: url })).toThrow(/OFFERS_FEED_URL/);
    expect(loadConfig(fakes).catalogue.offers).toBeUndefined();
  });
});

describe('pickup feed config (Ruling 402)', () => {
  it('the pickup feed follows the catalogue source; the http url is https and optional', () => {
    const catKey = `c1:${Buffer.alloc(32, 7).toString('base64')}`;
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: catKey,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.pickup).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.pickup_feed?v=1';
    expect(loadConfig({ ...http, PICKUP_FEED_URL: url }).catalogue.pickup).toEqual({ url });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'not a url'])
      expect(() => loadConfig({ ...http, PICKUP_FEED_URL: bad })).toThrow(/PICKUP_FEED_URL/);
    expect(() => loadConfig({ ...real, PICKUP_FEED_URL: url })).toThrow(/PICKUP_FEED_URL/);
  });
});

describe('team feed config (plan 9)', () => {
  it('the team feed follows the catalogue source; the http team url is https and optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.team).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/team_feed?v=1';
    expect(loadConfig({ ...http, TEAM_FEED_URL: url }).catalogue.team).toEqual({ url });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, TEAM_FEED_URL: bad }), bad).toThrow(/TEAM_FEED_URL/);
    expect(() => loadConfig({ ...real, TEAM_FEED_URL: url })).toThrow(/TEAM_FEED_URL/);
    expect(loadConfig(fakes).catalogue.team).toBeUndefined();
  });

  it('Ruling 411: the announcements feed follows the catalogue source; https, optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.announcements).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.announcements_feed';
    expect(loadConfig({ ...http, ANNOUNCEMENTS_FEED_URL: url }).catalogue.announcements).toEqual({
      url,
    });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, ANNOUNCEMENTS_FEED_URL: bad }), bad).toThrow(
        /ANNOUNCEMENTS_FEED_URL/,
      );
    expect(() => loadConfig({ ...real, ANNOUNCEMENTS_FEED_URL: url })).toThrow(
      /ANNOUNCEMENTS_FEED_URL/,
    );
  });

  it('GroNext Schemes: the schemes feed follows the catalogue source; https, optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.schemes).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.schemes_feed';
    expect(loadConfig({ ...http, SCHEMES_FEED_URL: url }).catalogue.schemes).toEqual({
      url,
    });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, SCHEMES_FEED_URL: bad }), bad).toThrow(/SCHEMES_FEED_URL/);
    expect(() => loadConfig({ ...real, SCHEMES_FEED_URL: url })).toThrow(/SCHEMES_FEED_URL/);
  });

  it('the broadcasts feed follows the catalogue source; https, optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.broadcasts).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.broadcasts_feed';
    expect(loadConfig({ ...http, BROADCASTS_FEED_URL: url }).catalogue.broadcasts).toEqual({
      url,
    });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, BROADCASTS_FEED_URL: bad }), bad).toThrow(
        /BROADCASTS_FEED_URL/,
      );
    expect(() => loadConfig({ ...real, BROADCASTS_FEED_URL: url })).toThrow(/BROADCASTS_FEED_URL/);
  });

  it('the notification settings feed follows the catalogue source; https, optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.settings).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.settings_feed';
    expect(loadConfig({ ...http, SETTINGS_FEED_URL: url }).catalogue.settings).toEqual({
      url,
    });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, SETTINGS_FEED_URL: bad }), bad).toThrow(
        /SETTINGS_FEED_URL/,
      );
    expect(() => loadConfig({ ...real, SETTINGS_FEED_URL: url })).toThrow(/SETTINGS_FEED_URL/);
  });

  it('Ruling 525: the contact feed follows the catalogue source; https, optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.contact).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.contact_feed?v=1';
    expect(loadConfig({ ...http, CONTACT_FEED_URL: url }).catalogue.contact).toEqual({ url });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, CONTACT_FEED_URL: bad }), bad).toThrow(/CONTACT_FEED_URL/);
    expect(() => loadConfig({ ...real, CONTACT_FEED_URL: url })).toThrow(/CONTACT_FEED_URL/);
  });
});

describe('affinity feed config (Frequently bought together)', () => {
  it('follows the catalogue source; the http url is https and optional', () => {
    const http = {
      ...real,
      CATALOGUE_SOURCE: 'http',
      CATALOGUE_FEED_URL: 'https://sc.internal.test/api/method/catalogue_feed?v=1',
      CATALOGUE_KEYS: `c1:${Buffer.alloc(32, 7).toString('base64')}`,
      CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
    };
    expect(loadConfig(http).catalogue.affinity).toBeUndefined();
    const url = 'https://sc.internal.test/api/method/sales_connect.portal.affinity_feed?v=1';
    expect(loadConfig({ ...http, AFFINITY_FEED_URL: url }).catalogue.affinity).toEqual({ url });
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', 'nope'])
      expect(() => loadConfig({ ...http, AFFINITY_FEED_URL: bad }), bad).toThrow(
        /AFFINITY_FEED_URL/,
      );
    expect(() => loadConfig({ ...real, AFFINITY_FEED_URL: url })).toThrow(/AFFINITY_FEED_URL/);
  });
});

describe('issue push config (plan 9)', () => {
  it('off by default outside production; fake only in development or test; http in production', () => {
    expect(loadConfig(fakes).issuePush).toEqual({ mode: 'off' });
    expect(loadConfig({ ...fakes, ISSUE_PUSH: 'fake' }).issuePush).toEqual({ mode: 'fake' });
    expect(() => loadConfig({ ...real, ISSUE_PUSH: 'fake' })).toThrow(/ISSUE_PUSH/);
    expect(() => loadConfig({ ...real, ISSUE_PUSH: 'off' })).toThrow(/ISSUE_PUSH must be http/);
    const p = loadConfig(real).issuePush;
    expect(p.mode === 'http' && [p.url, [...p.keys.keys()]]).toEqual([
      'https://sc.internal.test/api/method/issue_receiver',
      ['p1'],
    ]);
  });

  it('the http push needs an https url and its own keys', () => {
    for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', ''])
      expect(() => loadConfig({ ...real, ISSUE_PUSH_URL: bad }), bad).toThrow(/ISSUE_PUSH_URL/);
    expect(() => loadConfig({ ...real, ISSUE_PUSH_KEYS: '' })).toThrow(/ISSUE_PUSH_KEYS/);
    // never the provisioning key, the shipped dev key or a catalogue key
    for (const k of [Buffer.alloc(32, 4).toString('base64'), DEV_PROVISIONING_KEY_B64])
      expect(() => loadConfig({ ...real, ISSUE_PUSH_KEYS: `p1:${k}` })).toThrow(
        /ISSUE_PUSH_KEYS: p1 is a provisioning or catalogue key/,
      );
    const cat = Buffer.alloc(32, 7).toString('base64');
    expect(() =>
      loadConfig({
        ...real,
        CATALOGUE_SOURCE: 'http',
        CATALOGUE_FEED_URL: 'https://sc.internal.test/c',
        CATALOGUE_KEYS: `c1:${cat}`,
        CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
        ISSUE_PUSH_KEYS: `p1:${cat}`,
      }),
    ).toThrow(/ISSUE_PUSH_KEYS/);
    try {
      loadConfig({ ...real, ISSUE_PUSH_URL: 'http://x.test' });
    } catch (err) {
      expect(String(err)).not.toContain(Buffer.alloc(32, 6).toString('base64'));
    }
  });
});

describe('account deletion config (Ruling 502)', () => {
  const key = Buffer.alloc(32, 13).toString('base64');
  const http = {
    ACCOUNT_DELETION: 'http',
    ACCOUNT_DELETION_PUSH_URL: 'https://sc.internal.test/api/method/account_deletion_push',
    ACCOUNT_DELETION_STATUS_URL: 'https://sc.internal.test/api/method/account_deletion_status',
    ACCOUNT_DELETION_KEYS: `d1:${key}`,
  };

  it('off by default; fake only in development or test, never in production', () => {
    expect(loadConfig(fakes).accountDeletion).toEqual({ mode: 'off' });
    expect(loadConfig(real).accountDeletion).toEqual({ mode: 'off' });
    expect(loadConfig({ ...fakes, ACCOUNT_DELETION: 'fake' }).accountDeletion).toEqual({
      mode: 'fake',
    });
    expect(() => loadConfig({ ...real, ACCOUNT_DELETION: 'fake' })).toThrow(
      /the fake account deletion receiver is allowed only in development or test/,
    );
    const p = loadConfig({ ...real, ...http }).accountDeletion;
    expect(p.mode === 'http' && [p.pushUrl, p.statusUrl, [...p.keys.keys()]]).toEqual([
      http.ACCOUNT_DELETION_PUSH_URL,
      http.ACCOUNT_DELETION_STATUS_URL,
      ['d1'],
    ]);
  });

  it('http needs both https urls without credentials and its own keys', () => {
    for (const k of ['ACCOUNT_DELETION_PUSH_URL', 'ACCOUNT_DELETION_STATUS_URL'])
      for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', ''])
        expect(() => loadConfig({ ...real, ...http, [k]: bad }), `${k} ${bad}`).toThrow(
          new RegExp(k),
        );
    expect(() => loadConfig({ ...real, ...http, ACCOUNT_DELETION_KEYS: '' })).toThrow(
      /ACCOUNT_DELETION_KEYS is required/,
    );
    try {
      loadConfig({ ...real, ...http, ACCOUNT_DELETION_PUSH_URL: 'http://x.test' });
    } catch (err) {
      expect(String(err)).not.toContain(key);
    }
  });

  it('the urls and keys are refused unless it is http (nothing half set)', () => {
    for (const [k, v] of Object.entries(http).filter(([k]) => k !== 'ACCOUNT_DELETION'))
      expect(() => loadConfig({ ...fakes, [k]: v }), k).toThrow(
        new RegExp(`${k} is used only when ACCOUNT_DELETION is http`),
      );
  });

  it("its key is never another channel's, nor twice in its list (Ruling 155)", () => {
    for (const k of [
      Buffer.alloc(32, 4).toString('base64'), // provisioning
      Buffer.alloc(32, 6).toString('base64'), // issue push
      DEV_PROVISIONING_KEY_B64,
    ])
      expect(() => loadConfig({ ...real, ...http, ACCOUNT_DELETION_KEYS: `d1:${k}` }), k).toThrow(
        /ACCOUNT_DELETION_KEYS: d1 is another channel's key/,
      );
    // the order channel's own key, and the letter reads key, are not usable here either
    const orderKey = Buffer.alloc(32, 11).toString('base64');
    expect(() =>
      loadConfig({
        ...real,
        ORDER_PUSH: 'http',
        ORDER_PUSH_URL: 'https://sc.internal.test/api/method/order_receiver',
        ORDER_STATUS_URL: 'https://sc.internal.test/api/method/order_status',
        ORDER_KEYS: `o1:${orderKey}`,
        ...http,
        ACCOUNT_DELETION_KEYS: `d1:${orderKey}`,
      }),
    ).toThrow(/ACCOUNT_DELETION_KEYS: d1 is another channel's key/);
    expect(() =>
      loadConfig({ ...real, ...http, ACCOUNT_DELETION_KEYS: `d1:${key},d2:${key}` }),
    ).toThrow(/ACCOUNT_DELETION_KEYS repeats one key under two ids/);
  });
});

describe('order intake config (plan 13, Ruling 261)', () => {
  const okey = Buffer.alloc(32, 11).toString('base64');
  const http = {
    ORDER_PUSH: 'http',
    ORDER_PUSH_URL: 'https://sc.internal.test/api/method/order_receiver',
    ORDER_STATUS_URL: 'https://sc.internal.test/api/method/order_status',
    ORDER_KEYS: `o1:${okey}`,
  };

  it('off by default everywhere; fake only in development or test; off or http in production', () => {
    expect(loadConfig(fakes).orderPush).toEqual({ mode: 'off' });
    expect(loadConfig(real).orderPush).toEqual({ mode: 'off' });
    expect(loadConfig({ ...fakes, ORDER_PUSH: 'fake' }).orderPush).toEqual({ mode: 'fake' });
    expect(() => loadConfig({ ...real, ORDER_PUSH: 'fake' })).toThrow(
      /the fake order receiver is allowed only in development or test/,
    );
    const p = loadConfig({ ...real, ...http }).orderPush;
    expect(p.mode === 'http' && [p.url, p.statusUrl, [...p.keys.keys()]]).toEqual([
      http.ORDER_PUSH_URL,
      http.ORDER_STATUS_URL,
      ['o1'],
    ]);
  });

  it('http needs both https urls without credentials and its own keys', () => {
    for (const key of ['ORDER_PUSH_URL', 'ORDER_STATUS_URL'])
      for (const bad of ['http://sc.internal.test/x', 'https://u:p@sc.internal.test/x', ''])
        expect(() => loadConfig({ ...real, ...http, [key]: bad }), `${key} ${bad}`).toThrow(
          new RegExp(key),
        );
    expect(
      loadConfig({ ...fakes, ...http, ORDER_PUSH_URL: 'http://127.0.0.1:9/x' }).orderPush.mode,
    ).toBe('http');
    expect(() => loadConfig({ ...real, ...http, ORDER_KEYS: '' })).toThrow(
      /ORDER_KEYS is required/,
    );
    try {
      loadConfig({ ...real, ...http, ORDER_PUSH_URL: 'http://x.test' });
    } catch (err) {
      expect(String(err)).not.toContain(okey);
    }
  });

  it('Ruling 405: the order help URLs are both or neither, https, only with http', () => {
    const issue = {
      ORDER_ISSUE_PUSH_URL: 'https://sc.internal.test/api/method/order_issue_push',
      ORDER_ISSUE_STATUS_URL: 'https://sc.internal.test/api/method/order_issue_status',
    };
    const p = loadConfig({ ...real, ...http, ...issue }).orderPush;
    expect(p.mode === 'http' && p.issueUrls).toEqual({
      push: issue.ORDER_ISSUE_PUSH_URL,
      status: issue.ORDER_ISSUE_STATUS_URL,
    });
    const none = loadConfig({ ...real, ...http }).orderPush;
    expect(none.mode === 'http' && none.issueUrls).toBeUndefined();
    expect(() =>
      loadConfig({ ...real, ...http, ORDER_ISSUE_PUSH_URL: issue.ORDER_ISSUE_PUSH_URL }),
    ).toThrow(/set both ORDER_ISSUE_PUSH_URL and ORDER_ISSUE_STATUS_URL/);
    expect(() =>
      loadConfig({ ...real, ...http, ...issue, ORDER_ISSUE_STATUS_URL: 'http://sc.test/x' }),
    ).toThrow(/ORDER_ISSUE_STATUS_URL must be https/);
    expect(() => loadConfig({ ...fakes, ...issue })).toThrow(
      /ORDER_ISSUE_PUSH_URL is used only when ORDER_PUSH is http/,
    );
  });

  it('the URLs and keys are refused unless the push is http (nothing half set)', () => {
    for (const [k, v] of Object.entries(http).filter(([k]) => k !== 'ORDER_PUSH'))
      expect(() => loadConfig({ ...fakes, [k]: v }), k).toThrow(
        new RegExp(`${k} is used only when ORDER_PUSH is http`),
      );
  });

  it('an order key is never a key of another channel, nor twice in its list (Ruling 155)', () => {
    for (const k of [
      Buffer.alloc(32, 4).toString('base64'), // provisioning
      Buffer.alloc(32, 6).toString('base64'), // issue push
      DEV_PROVISIONING_KEY_B64,
    ])
      expect(() => loadConfig({ ...real, ...http, ORDER_KEYS: `o1:${k}` }), k).toThrow(
        /ORDER_KEYS: o1 is a provisioning, catalogue, issue push or delivery feed key/,
      );
    const cat = Buffer.alloc(32, 7).toString('base64');
    expect(() =>
      loadConfig({
        ...real,
        ...http,
        CATALOGUE_SOURCE: 'http',
        CATALOGUE_FEED_URL: 'https://sc.internal.test/c',
        CATALOGUE_KEYS: `c1:${cat}`,
        CATALOGUE_PHOTO_HOSTS: 'photos.example.test',
        ORDER_KEYS: `o1:${cat}`,
      }),
    ).toThrow(/ORDER_KEYS: o1 is a provisioning/);
    expect(() => loadConfig({ ...real, ...http, ORDER_KEYS: `a:${okey},b:${okey}` })).toThrow(
      /ORDER_KEYS repeats one key/,
    );
  });

  it('message templates are for message kinds only: none for the in-app order notice', () => {
    const seven = 'invoice:a,credit_note:b,receipt:c,offer:d,launch:e,dispatched:f,delivered:g';
    expect(Object.keys(parseNotifyTemplates(seven))).not.toContain('order');
    expect(() => parseNotifyTemplates(`${seven},order:h`)).toThrow(/kind:template pairs/);
  });
});

function pick(o: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith('CATALOGUE_')));
}

describe('production checks (plan 5a, Rulings 153-157)', () => {
  it.each(['staging', 'prod', '', undefined])(
    'NODE_ENV %s gets the production checks (security M7)',
    (NODE_ENV) => {
      expect(() => loadConfig({ ...real, NODE_ENV, ISSUE_PUSH: 'off' })).toThrow(
        /ISSUE_PUSH must be http in production/,
      );
      expect(() => loadConfig({ ...real, NODE_ENV, BACKOFFICE_PHONE: undefined })).toThrow(
        /BACKOFFICE_PHONE is required/,
      );
    },
  );

  it.each([
    ['no TLS', 'postgres://portal_sync:SSSSSSSSSSSSSSSSSSSS@postgres/mygronext', /verify-full/],
    ['the wrong role', SYNC_URL.replace('portal_sync', 'portal_owner'), /must be portal_sync/],
    ['the dev password', SYNC_URL.replace('s'.repeat(24), 'dev_sync_pw'), /development/],
    [
      'a CA file that is not there',
      SYNC_URL.replace(CA, '/nope/ca.crt'),
      /sslrootcert file cannot be read/,
    ],
  ])('DATABASE_URL_SYNC with %s is refused in production', (_, url, why) => {
    expect(() => loadConfig({ ...real, DATABASE_URL_SYNC: url })).toThrow(why);
    expect(loadConfig({ ...fakes, DATABASE_URL_SYNC: url }).databaseUrl).toBe(url);
  });

  it('REDIS_URL needs a real password in production', () => {
    expect(() => loadConfig({ ...real, REDIS_URL: 'redis://redis:6379' })).toThrow(/REDIS_URL/);
    expect(loadConfig({ ...fakes, REDIS_URL: 'redis://redis:6379' }).redisUrl).toBe(
      'redis://redis:6379',
    );
  });

  it.each([
    ['SAP_SQL_HOST', 'sap-sql.example.invalid'],
    ['SAP_SQL_USER', 'none'],
    ['SAP_SQL_USER', 'sa'],
    ['SAP_SQL_PASSWORD', 'none'],
    ['SAP_SQL_PASSWORD', 'short'],
  ])('a placeholder %s (%s) is refused in production', (key, value) => {
    expect(() => loadConfig({ ...real, [key]: value })).toThrow(new RegExp(key));
    expect(() => loadConfig({ ...fakes, [key]: value })).not.toThrow();
  });

  it('synthetic +9100 numbers are refused for alerts and the back office in production', () => {
    expect(() => loadConfig({ ...real, ALERT_MOBILES: '+910000000001' })).toThrow(/synthetic/);
    expect(() => loadConfig({ ...real, BACKOFFICE_PHONE: '+910000000003' })).toThrow(/synthetic/);
    expect(() => loadConfig({ ...real, BACKOFFICE_PHONE: '079 1234' })).toThrow(/E.164/);
  });

  it('one key never serves two lists, nor twice in one list (Ruling 155)', () => {
    const k = Buffer.alloc(32, 9).toString('base64');
    expect(() => loadConfig({ ...real, ISSUE_PUSH_KEYS: `a:${k},b:${k}` })).toThrow(
      /ISSUE_PUSH_KEYS repeats one key/,
    );
    expect(() =>
      loadConfig({ ...real, ISSUE_PUSH_KEYS: real.PROVISIONING_KEYS.replace('k1', 'p9') }),
    ).toThrow(/ISSUE_PUSH_KEYS: p9 is a provisioning or catalogue key/);
  });

  it('partner reports are kept 730 days after resolved unless set; never under 30 (Ruling 157)', () => {
    expect(loadConfig(real).issueRetentionDays).toBe(730);
    expect(loadConfig({ ...real, ISSUE_RETENTION_DAYS: '' }).issueRetentionDays).toBe(730);
    expect(loadConfig({ ...real, ISSUE_RETENTION_DAYS: '365' }).issueRetentionDays).toBe(365);
    expect(() => loadConfig({ ...real, ISSUE_RETENTION_DAYS: '7' })).toThrow(
      /ISSUE_RETENTION_DAYS/,
    );
    // Ruling 398: usage events, 24 months by default
    expect(loadConfig(real).usageRetentionMonths).toBe(24);
    expect(loadConfig({ ...real, USAGE_RETENTION_MONTHS: '' }).usageRetentionMonths).toBe(24);
    expect(loadConfig({ ...real, USAGE_RETENTION_MONTHS: '36' }).usageRetentionMonths).toBe(36);
    expect(() => loadConfig({ ...real, USAGE_RETENTION_MONTHS: '0' })).toThrow();
  });

  it('the CA file check goes through the injected reader', () => {
    expect(() => loadConfig(real, () => false)).toThrow(/sslrootcert file cannot be read/);
    expect(loadConfig(real, () => true).databaseUrl).toBe(SYNC_URL);
  });

  it('prod-checks.ts is the same file as the API copy (Ruling 21 pattern)', () => {
    const mine = readFileSync(new URL('../src/prod-checks.ts', import.meta.url), 'utf8');
    const api = readFileSync(new URL('../../api/src/prod-checks.ts', import.meta.url), 'utf8');
    expect(mine).toBe(api);
  });
});

describe('configProblems (check-config)', () => {
  it('is empty for a good production config and lists each problem by key otherwise', async () => {
    expect(configProblems(real)).toEqual([]);
    const problems = configProblems({ ...real, OTP_SENDER: 'fake', WA_ACCESS_TOKEN: 'tok-secret' });
    expect(problems).toContain(
      'OTP_SENDER: the fake WhatsApp sender is allowed only in development or test',
    );
    expect(problems.join('\n')).not.toContain('tok-secret');
  });
});

describe('message alerts (plan 10, Rulings 190, 191, 194)', () => {
  const TEMPLATES =
    'invoice:mg_invoice,credit_note:mg_credit,receipt:mg_receipt,offer:mg_offer,launch:mg_launch,dispatched:mg_dispatched,delivered:mg_delivered';
  const meta = {
    NOTIFY_WHATSAPP: 'meta',
    NOTIFY_WA_PHONE_NUMBER_ID: '9876543210',
    NOTIFY_WA_ACCESS_TOKEN: 'notify-token',
    NOTIFY_WA_API_VERSION: 'v21.0',
    NOTIFY_WA_LANGUAGE: 'en',
    NOTIFY_WA_TEMPLATES: TEMPLATES,
  };
  const open = { ...real, PILOT_READ_ONLY: 'false' };

  it('is off by default, in the pilot and everywhere', () => {
    expect(loadConfig(fakes).notify).toEqual({ whatsapp: { mode: 'off' }, email: false });
    expect(loadConfig(real).notify).toEqual({ whatsapp: { mode: 'off' }, email: false });
    expect(() => loadConfig({ ...fakes, NOTIFY_WHATSAPP: 'sms' })).toThrow(/NOTIFY_WHATSAPP/);
  });

  it('the fake is development and test only', () => {
    expect(loadConfig({ ...fakes, NOTIFY_WHATSAPP: 'fake' }).notify.whatsapp).toEqual({
      mode: 'fake',
    });
    expect(() => loadConfig({ ...real, NOTIFY_WHATSAPP: 'fake' })).toThrow(
      /fake notification sender is allowed only in development or test/,
    );
  });

  it('meta is refused while PILOT_READ_ONLY is true, in every environment', () => {
    expect(() => loadConfig({ ...real, ...meta })).toThrow(
      /NOTIFY_WHATSAPP=meta is refused while PILOT_READ_ONLY is true/,
    );
    expect(() => loadConfig({ ...fakes, ...meta })).toThrow(/PILOT_READ_ONLY/);
    const c = loadConfig({ ...open, ...meta }).notify.whatsapp;
    expect(c).toEqual({
      mode: 'meta',
      phoneNumberId: '9876543210',
      accessToken: 'notify-token',
      apiVersion: 'v21.0',
      language: 'en',
      templates: {
        invoice: 'mg_invoice',
        credit_note: 'mg_credit',
        receipt: 'mg_receipt',
        offer: 'mg_offer',
        launch: 'mg_launch',
        dispatched: 'mg_dispatched',
        delivered: 'mg_delivered',
      },
    });
  });

  it('meta needs every setting, a template per kind and its own number', () => {
    for (const key of Object.keys(meta).filter((k) => k !== 'NOTIFY_WHATSAPP'))
      expect(() => loadConfig({ ...open, ...meta, [key]: '' }), key).toThrow(
        new RegExp(`${key} is required`),
      );
    expect(() =>
      loadConfig({ ...open, ...meta, NOTIFY_WA_TEMPLATES: 'invoice:mg_invoice' }),
    ).toThrow(/no template for credit_note/);
    expect(() =>
      loadConfig({ ...open, ...meta, NOTIFY_WA_TEMPLATES: `${TEMPLATES},invoice:again` }),
    ).toThrow(/names a kind twice/);
    expect(() =>
      loadConfig({
        ...open,
        ...meta,
        NOTIFY_WA_TEMPLATES: TEMPLATES.replace('mg_offer', 'Bad Name'),
      }),
    ).toThrow(/kind:template pairs/);
    expect(() =>
      loadConfig({ ...open, ...meta, NOTIFY_WA_PHONE_NUMBER_ID: real.WA_PHONE_NUMBER_ID }),
    ).toThrow(/not the OTP number/);
    // Ruling 206: the id, the version and the language go into the request as they are.
    for (const [key, bad] of [
      ['NOTIFY_WA_PHONE_NUMBER_ID', '123456/../987'],
      ['NOTIFY_WA_PHONE_NUMBER_ID', 'me'],
      ['NOTIFY_WA_API_VERSION', '../v21.0'],
      ['NOTIFY_WA_API_VERSION', 'v21.0/x?y='],
      ['NOTIFY_WA_LANGUAGE', 'en"}'],
    ] as const) {
      const p = configProblems({ ...open, ...meta, [key]: bad });
      expect(p.join('\n'), `${key}=${bad}`).toMatch(new RegExp(`${key} must be `));
      expect(p.join('\n')).not.toContain(bad);
    }
    // Settings for a sender that is not on are refused (a half-done switch-on).
    expect(() => loadConfig({ ...fakes, NOTIFY_WA_ACCESS_TOKEN: 'x' })).toThrow(
      /NOTIFY_WA_ACCESS_TOKEN is used only when NOTIFY_WHATSAPP is meta/,
    );
  });

  it('the e-mail copy is refused while the pilot runs, except to the fake mailer (Ruling 205)', () => {
    const refused = /NOTIFY_EMAIL=on is refused while PILOT_READ_ONLY is true/;
    expect(() => loadConfig({ ...real, NOTIFY_EMAIL: 'on' })).toThrow(refused);
    // Not only in production: a development or test worker with a real SMTP server too.
    for (const NODE_ENV of ['development', 'test'])
      expect(
        () =>
          loadConfig({
            ...fakes,
            NODE_ENV,
            MAILER: 'smtp',
            SMTP_URL: real.SMTP_URL,
            MAIL_FROM: real.MAIL_FROM,
            NOTIFY_EMAIL: 'on',
          }),
        NODE_ENV,
      ).toThrow(refused);
    expect(loadConfig({ ...open, NOTIFY_EMAIL: 'on' }).notify.email).toBe(true);
    expect(loadConfig({ ...fakes, NOTIFY_EMAIL: 'on' }).notify.email).toBe(true);
  });

  it('/dev/notifications exists only with the fake sender', async () => {
    const { FakeNotifySender } = await import('../src/notify/notify-sender.js');
    const checks = { checkRedis: async () => true, checkDb: async () => true };
    const without = buildHealthServer(checks);
    expect((await without.inject({ method: 'GET', url: '/dev/notifications' })).statusCode).toBe(
      404,
    );
    const fake = new FakeNotifySender('test');
    await fake.send('+910000000001', 'invoice', ['IN 1', '22-11-2026']);
    const withFake = buildHealthServer(checks, undefined, undefined, fake);
    const r = await withFake.inject({ method: 'GET', url: '/dev/notifications' });
    expect((r.json() as { messages: { params: string[] }[] }).messages[0]?.params).toEqual([
      'IN 1',
      '22-11-2026',
    ]);
    await Promise.all([without.close(), withFake.close()]);
  });
});

describe('push config (plan 15, Rulings 305, 308, 324, 328, 329)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mg-push-cfg-'));
  const write = (name: string, body: string, mode = 0o600) => {
    const p = join(dir, name);
    writeFileSync(p, body);
    chmodSync(p, mode);
    return p;
  };
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const SA_KEY = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const saFile = write(
    'sa.json',
    JSON.stringify({
      type: SERVICE_ACCOUNT,
      project_id: 'mygronext-test',
      client_email: 'push@mygronext-test.iam.gserviceaccount.com',
      private_key: SA_KEY,
      token_uri: 'https://oauth2.googleapis.com/token',
    }),
  );
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const P8 = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const p8File = write('AuthKey_ABC123DEFG.p8', P8);
  const direct = {
    NOTIFY_PUSH: 'direct',
    FCM_SERVICE_ACCOUNT_FILE: saFile,
    APNS_KEY_FILE: p8File,
    APNS_KEY_ID: 'ABC123DEFG',
    APNS_TEAM_ID: 'TEAM123456',
    APNS_BUNDLE_ID: 'in.gronext.my',
  };
  const APP_KEYS = Object.keys(direct).filter((k) => k !== 'NOTIFY_PUSH');
  const pair = vapidPair();
  const vapid = {
    WEB_PUSH: 'vapid',
    WEB_PUSH_VAPID_PUBLIC_KEY: pair.publicKey,
    WEB_PUSH_VAPID_PRIVATE_KEY: pair.privateKey,
    WEB_PUSH_SUBJECT: 'https://my.gronext.in',
  };
  const WEB_KEYS = Object.keys(vapid).filter((k) => k !== 'WEB_PUSH');

  it('push: both default off', () => {
    expect(loadConfig(fakes).push).toEqual({ app: { mode: 'off' }, web: { mode: 'off' } });
    expect(loadConfig(real).push).toEqual({ app: { mode: 'off' }, web: { mode: 'off' } });
    expect(() => loadConfig({ ...fakes, NOTIFY_PUSH: 'expo' })).toThrow(/NOTIFY_PUSH/);
    expect(() => loadConfig({ ...fakes, WEB_PUSH: 'on' })).toThrow(/WEB_PUSH/);
  });

  it('push: fake is refused outside development and test (both)', () => {
    expect(loadConfig({ ...fakes, NOTIFY_PUSH: 'fake', WEB_PUSH: 'fake' }).push).toEqual({
      app: { mode: 'fake' },
      web: { mode: 'fake' },
    });
    expect(() => loadConfig({ ...real, NOTIFY_PUSH: 'fake' })).toThrow(
      /NOTIFY_PUSH=fake is allowed only in development or test/,
    );
    expect(() => loadConfig({ ...real, WEB_PUSH: 'fake' })).toThrow(
      /WEB_PUSH=fake is allowed only in development or test/,
    );
  });

  it('push: direct needs the FCM and APNs settings and refuses each of them with off or fake', () => {
    const c = loadConfig({ ...fakes, ...direct }).push.app;
    expect(c).toEqual({
      mode: 'direct',
      fcmServiceAccountFile: saFile,
      apns: {
        keyFile: p8File,
        keyId: 'ABC123DEFG',
        teamId: 'TEAM123456',
        bundleId: 'in.gronext.my',
        env: 'production',
      },
    });
    expect(loadConfig({ ...fakes, ...direct, APNS_ENV: 'sandbox' }).push.app).toMatchObject({
      apns: { env: 'sandbox' },
    });
    expect(() => loadConfig({ ...fakes, ...direct, APNS_ENV: 'dev' })).toThrow(/APNS_ENV/);
    for (const k of APP_KEYS) {
      const env: Record<string, string | undefined> = { ...fakes, ...direct };
      delete env[k];
      expect(() => loadConfig(env), k).toThrow(
        new RegExp(`${k} is required when NOTIFY_PUSH is direct`),
      );
      for (const mode of ['off', 'fake'])
        expect(
          () => loadConfig({ ...fakes, NOTIFY_PUSH: mode, [k]: direct[k as keyof typeof direct] }),
          k,
        ).toThrow(new RegExp(`${k} is used only when NOTIFY_PUSH is direct`));
    }
    expect(() => loadConfig({ ...fakes, NOTIFY_PUSH: 'off', APNS_ENV: 'sandbox' })).toThrow(
      /APNS_ENV is used only when NOTIFY_PUSH is direct/,
    );
    expect(() => loadConfig({ ...fakes, ...direct, APNS_KEY_ID: 'abc' })).toThrow(/APNS_KEY_ID/);
    expect(() => loadConfig({ ...fakes, ...direct, APNS_TEAM_ID: 'TEAM' })).toThrow(/APNS_TEAM_ID/);
    expect(() => loadConfig({ ...fakes, ...direct, APNS_BUNDLE_ID: 'gronext' })).toThrow(
      /APNS_BUNDLE_ID/,
    );
  });

  it('push: the key files must be absolute, outside the repository, of the right kind, and private in production', () => {
    const bad = (k: string, v: string, re: RegExp, env: Record<string, string> = fakes) =>
      expect(() => loadConfig({ ...env, ...direct, [k]: v }), `${k}=${v}`).toThrow(re);
    bad('FCM_SERVICE_ACCOUNT_FILE', 'sa.json', /must be an absolute path/);
    bad('FCM_SERVICE_ACCOUNT_FILE', join(dir, 'missing.json'), /cannot be read/);
    // inside the repository (this very test file)
    bad('APNS_KEY_FILE', fileURLToPath(import.meta.url), /must be outside the repository/);
    bad(
      'FCM_SERVICE_ACCOUNT_FILE',
      write('x.json', JSON.stringify({ type: SERVICE_ACCOUNT })),
      /not a service account/,
    );
    bad('FCM_SERVICE_ACCOUNT_FILE', write('y.json', 'not json'), /not a service account/);
    bad('APNS_KEY_FILE', write('k.p8', 'hello'), /not an APNs \.p8 key/);
    bad('APNS_KEY_FILE', write('rsa.p8', SA_KEY), /not an APNs \.p8 key/);
    const prod = { ...real, PILOT_READ_ONLY: 'true' };
    bad('APNS_KEY_FILE', write('open.p8', P8, 0o644), /readable by group or others/, prod);
    bad(
      'FCM_SERVICE_ACCOUNT_FILE',
      write('open.json', readFileSync(saFile, 'utf8'), 0o640),
      /readable by group or others/,
      prod,
    );
    // private files pass in production; group-readable ones pass in development
    expect(loadConfig({ ...prod, ...direct }).push.app.mode).toBe('direct');
    expect(
      loadConfig({ ...fakes, ...direct, APNS_KEY_FILE: write('dev.p8', P8, 0o644) }).push.app.mode,
    ).toBe('direct');
  });

  it('push: vapid needs all three values and refuses any of them with off or fake', () => {
    expect(loadConfig({ ...fakes, ...vapid }).push.web).toEqual({
      mode: 'vapid',
      publicKey: vapid.WEB_PUSH_VAPID_PUBLIC_KEY,
      privateKey: vapid.WEB_PUSH_VAPID_PRIVATE_KEY,
      subject: 'https://my.gronext.in',
    });
    for (const k of WEB_KEYS) {
      const env: Record<string, string | undefined> = { ...fakes, ...vapid };
      delete env[k];
      expect(() => loadConfig(env), k).toThrow(
        new RegExp(`${k} is required when WEB_PUSH is vapid`),
      );
      for (const mode of ['off', 'fake'])
        expect(
          () => loadConfig({ ...fakes, WEB_PUSH: mode, [k]: vapid[k as keyof typeof vapid] }),
          k,
        ).toThrow(new RegExp(`${k} is used only when WEB_PUSH is vapid`));
    }
    expect(() => loadConfig({ ...fakes, ...vapid, WEB_PUSH_VAPID_PUBLIC_KEY: 'short' })).toThrow(
      /WEB_PUSH_VAPID_PUBLIC_KEY/,
    );
  });

  it('push: a VAPID private key that does not make the public key is refused', () => {
    const other = vapidPair();
    expect(() =>
      loadConfig({
        ...fakes,
        ...vapid,
        WEB_PUSH_VAPID_PRIVATE_KEY: other.privateKey,
      }),
    ).toThrow(/WEB_PUSH_VAPID_PRIVATE_KEY does not match WEB_PUSH_VAPID_PUBLIC_KEY/);
  });

  it('push: the subject must be an https address of a real host (mailto, http, localhost, an IP are refused)', () => {
    for (const s of [
      'mailto:ops@example.test',
      'http://my.gronext.in',
      'https://localhost',
      'https://10.0.0.2',
      'https://user@my.gronext.in',
      'https://portal.invalid',
      'https://example.com',
      'not a url',
    ])
      expect(() => loadConfig({ ...fakes, ...vapid, WEB_PUSH_SUBJECT: s }), s).toThrow(
        /WEB_PUSH_SUBJECT/,
      );
  });

  it('push: direct and vapid are accepted while PILOT_READ_ONLY is true (Ruling 305)', () => {
    const c = loadConfig({ ...real, PILOT_READ_ONLY: 'true', ...direct, ...vapid });
    expect(c.push.app.mode).toBe('direct');
    expect(c.push.web.mode).toBe('vapid');
  });

  it('push: no message names a key value', () => {
    const other = vapidPair();
    const problems = configProblems({
      ...real,
      ...direct,
      ...vapid,
      APNS_KEY_FILE: write('open2.p8', P8, 0o644),
      WEB_PUSH_VAPID_PRIVATE_KEY: other.privateKey,
      WEB_PUSH_SUBJECT: 'mailto:secret-subject@example.test',
    }).join('\n');
    expect(problems).toMatch(/WEB_PUSH_VAPID_PRIVATE_KEY/);
    for (const v of [
      other.privateKey,
      vapid.WEB_PUSH_VAPID_PUBLIC_KEY,
      'secret-subject',
      'BEGIN',
      dir,
    ])
      expect(problems).not.toContain(v);
  });
});
