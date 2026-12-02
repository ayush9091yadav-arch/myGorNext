import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENV_KEYS } from '../src/config.js';

/** The `environment:` keys of one service in a compose file (plain two-space YAML, as ours). */
function serviceEnv(file: string, service: string): Map<string, string> {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n');
  const out = new Map<string, string>();
  let inService = false;
  let inEnv = false;
  for (const line of lines) {
    if (/^ {2}\S/.test(line)) inService = line.trim() === `${service}:`;
    else if (inService && /^ {4}\S/.test(line))
      inEnv = /^environment:( &[\w-]+)?$/.test(line.trim());
    else if (inService && inEnv) {
      const m = /^ {6}([A-Z0-9_]+): (.*)$/.exec(line);
      if (m?.[1] !== undefined) out.set(m[1], m[2] ?? '');
    }
  }
  return out;
}

const CORE = '../../../infra/compose/core.yml';
/**
 * Read by the worker but never set in production compose (Ruling 163): development/test-only
 * directories (refused in production) and the health host (loopback, fixed by the schema).
 */
const NOT_IN_COMPOSE = [
  'SYNC_HEALTH_HOST',
  'ACCOUNT_FIXTURE_DIR',
  'PDF_SOURCE_DIR',
  'CATALOGUE_FIXTURE_DIR',
  'DELIVERY_FIXTURE_DIR',
];

describe('core.yml passes every worker setting (plan 5 code I3, Ruling 163)', () => {
  const env = serviceEnv(CORE, 'sync-worker');

  it('every key the worker reads is in compose, and compose passes nothing the worker ignores', () => {
    const missing = ENV_KEYS.filter((k) => !env.has(k) && !NOT_IN_COMPOSE.includes(k));
    expect(missing).toEqual([]);
    expect([...env.keys()].filter((k) => !ENV_KEYS.includes(k))).toEqual([]);
    for (const k of NOT_IN_COMPOSE) expect(env.has(k)).toBe(false);
  });

  it.each([
    'SAP_SQL_HOST',
    'SAP_SQL_DB',
    'SAP_SQL_USER',
    'SAP_SQL_PASSWORD',
    'WA_PHONE_NUMBER_ID',
    'WA_ACCESS_TOKEN',
    'WA_API_VERSION',
    'WA_TEMPLATE_OTP',
    'WA_TEMPLATE_LOGIN_ALERT',
    'WA_TEMPLATE_PROVISIONING',
    'WA_TEMPLATE_SECURITY_ALERT',
    'WA_LANGUAGE',
    'SMTP_URL',
    'MAIL_FROM',
    'BACKOFFICE_PHONE',
    'PROVISIONING_ALLOWED_IPS',
    'PROVISIONING_KEYS',
    'ACCOUNT_SYNC_ENABLED',
    'PDF_SOURCE',
    'ISSUE_PUSH_URL',
    'ISSUE_PUSH_KEYS',
  ])('%s is required (${VAR:?})', (key) => {
    expect(env.get(key)).toMatch(new RegExp(`^\\$\\{${key}:\\?`));
  });

  it('the real providers and the http push are the defaults', () => {
    expect(env.get('OTP_SENDER')).toBe('${OTP_SENDER:-whatsapp}');
    expect(env.get('MAILER')).toBe('${MAILER:-smtp}');
    expect(env.get('ISSUE_PUSH')).toBe('${ISSUE_PUSH:-http}');
    // Plan 13: off until SC-7 exists; the go-live checklist switches it to http with ordering.
    expect(env.get('ORDER_PUSH')).toBe('${ORDER_PUSH:-off}');
    // Security review 30-11: a literal, so a stray NODE_ENV on the VM cannot relax the checks
    // (was ${NODE_ENV:-production}; the rehearsal's Phase B uses its own override file).
    expect(env.get('NODE_ENV')).toBe('production');
  });

  it('the database URL uses TLS with the mounted CA; the receiver binds the fixed worker IP', () => {
    expect(env.get('DATABASE_URL_SYNC')).toMatch(
      /^postgres:\/\/portal_sync:\$\{PORTAL_SYNC_PASSWORD:\?/,
    );
    expect(env.get('DATABASE_URL_SYNC')).toContain(
      '@postgres:5432/mygronext?sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt',
    );
    expect(env.get('PROVISIONING_HOST')).toBe('${CORE_WORKER_IP:-172.30.0.10}');
  });

  it('no PDF store runs in production compose; the PDF settings reach the worker (Ruling 282)', () => {
    for (const f of [CORE, '../../../infra/compose/dmz.yml'])
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(
        /^ {2}(?:minio|pdf-store)[\w-]*:|^ +image: .*minio/im,
      );
    for (const k of [
      'PDF_S3_BUCKET',
      'PDF_S3_REGION',
      'PDF_S3_ACCESS_KEY_ID',
      'PDF_S3_SECRET_ACCESS_KEY',
    ])
      expect(env.get(k)).toBe(`\${${k}:-}`);
    expect(env.get('PDF_S3_PATH_STYLE')).toBe('${PDF_S3_PATH_STYLE:-false}');
  });

  it('core.env.example ships the S3 source with the documented bucket and OWNER keys', () => {
    const ex = readFileSync(
      new URL('../../../infra/env/core.env.example', import.meta.url),
      'utf8',
    );
    expect(ex).toMatch(/^PDF_SOURCE=s3$/m);
    expect(ex).toMatch(/^PDF_S3_BUCKET=gronext-sap-documents$/m);
    expect(ex).toMatch(/^PDF_S3_REGION=ap-south-1$/m);
    expect(ex).toMatch(/^PDF_S3_ACCESS_KEY_ID=OWNER-/m);
    expect(ex).toMatch(/^PDF_S3_SECRET_ACCESS_KEY=OWNER-/m);
  });

  it('the check-config service checks the very settings the worker gets (Ruling 174)', () => {
    const core = readFileSync(new URL(CORE, import.meta.url), 'utf8');
    expect(core).toMatch(
      /\n {2}sync-worker:\n(?: {4}.*\n| {6}.*\n|\n)*? {4}environment: &worker-env\n/,
    );
    const check = /\n {2}check-config:\n((?: {4}.*\n| {6}.*\n)+)/.exec(core)?.[1] ?? '';
    expect(check).toContain('    environment: *worker-env\n');
    expect(check).toContain('    network_mode: none\n');
    expect(check).toContain("    command: ['node', 'dist/check-config.js']\n");
    expect(check).toContain(
      '    image: mygronext-sync-worker:${MYGRONEXT_TAG:?set MYGRONEXT_TAG}\n',
    );
  });

  it('the migrations runner gets the four role passwords and TLS URLs', () => {
    const m = serviceEnv(CORE, 'migrate');
    for (const k of ['OWNER', 'API', 'AUTH', 'SYNC'])
      expect(m.get(`PORTAL_${k}_PASSWORD`)).toBe(
        `\${PORTAL_${k}_PASSWORD:?set PORTAL_${k}_PASSWORD}`,
      );
    for (const k of ['DATABASE_URL_ADMIN', 'DATABASE_URL_OWNER'])
      expect(m.get(k)).toContain('sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt');
  });
});
