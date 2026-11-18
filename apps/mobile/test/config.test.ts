import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@mygronext/shared';
import createConfig from '../app.config';

const root = join(import.meta.dirname, '../../..');
const cfg = createConfig({ config: {} } as never);

describe('app.config', () => {
  it('uses the brand name and the permanent app id', () => {
    expect(cfg.name).toBe(BRAND.name);
    expect(cfg.ios?.bundleIdentifier).toBe('in.gronext.my');
    expect(cfg.android?.package).toBe('in.gronext.my');
  });

  it('configures code-signed updates', () => {
    expect(cfg.runtimeVersion).toEqual({ policy: 'appVersion' });
    expect(cfg.updates?.codeSigningCertificate).toBe('./certs/ota-certificate.pem');
    expect(cfg.updates?.codeSigningMetadata).toEqual({ keyid: 'main', alg: 'rsa-v1_5-sha256' });
  });

  it('has no fake EAS project id yet', () => {
    expect(cfg.extra?.eas).toBeUndefined();
  });

  it('exposes the API base URL via extra', () => {
    expect(typeof cfg.extra?.apiBaseUrl).toBe('string');
  });
});

describe('signing material', () => {
  it('.gitignore ignores private keys', () => {
    const gi = readFileSync(join(root, '.gitignore'), 'utf8').split('\n');
    expect(gi).toContain('apps/mobile/certs/*.key');
  });

  it('the committed certificate is a public certificate only', () => {
    const pem = readFileSync(join(import.meta.dirname, '../certs/ota-certificate.pem'), 'utf8');
    expect(pem).toContain('BEGIN CERTIFICATE');
    expect(pem).not.toContain('PRIVATE KEY');
  });
});

describe('eas.json', () => {
  const eas = JSON.parse(readFileSync(join(import.meta.dirname, '../eas.json'), 'utf8')) as {
    build: Record<string, { channel?: string }>;
  };
  it.each(['staging', 'production'])('profile %s maps to the same-named channel', (p) => {
    expect(eas.build[p]?.channel).toBe(p);
  });
});
