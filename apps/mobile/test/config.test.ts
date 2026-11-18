import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@mygronext/shared';
import type { ConfigContext } from 'expo/config';
import createConfig from '../app.config';

const root = join(import.meta.dirname, '../../..');
const ctx: ConfigContext = {
  projectRoot: root,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
};
const cfg = createConfig(ctx);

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

  it('is light mode only (owner decision: no dark mode at launch)', () => {
    expect(cfg.userInterfaceStyle).toBe('light');
  });

  it('secure store keeps tokens out of Android backups and asks for no Face ID', () => {
    expect(cfg.plugins).toContainEqual([
      'expo-secure-store',
      { faceIDPermission: false, configureAndroidBackup: true },
    ]);
  });

  it('has no fake EAS project id yet', () => {
    expect(cfg.extra?.eas).toBeUndefined();
  });

  it('exposes the API base URL via extra', () => {
    const base: unknown = cfg.extra?.['apiBaseUrl'];
    expect(typeof base).toBe('string');
    expect(() => new URL(base as string)).not.toThrow();
    expect(['http:', 'https:']).toContain(new URL(base as string).protocol);
  });
});

describe('signing material', () => {
  it('.gitignore ignores private keys', () => {
    const gi = readFileSync(join(root, '.gitignore'), 'utf8').split('\n');
    expect(gi).toContain('apps/mobile/certs/*.key');
  });

  it.each(['ota-private.key', 'private-key.pem'])('%s is git-ignored', (name) => {
    const target = join('apps/mobile/certs', name);
    expect(() => execFileSync('git', ['check-ignore', '-q', target], { cwd: root })).not.toThrow();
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
