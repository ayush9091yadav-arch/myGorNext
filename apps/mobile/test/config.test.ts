import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@mygronext/shared';
import type { ConfigContext } from 'expo/config';
import createConfig, { appReleaseProblem } from '../app.config';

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

/** Task 14 Minor 1: the app's release guard, mirroring the web's build:release guard. */
describe('release guard (production profile)', () => {
  const full = { version: 'v', en: 'e', gu: 'g', hi: 'h', dataContact: 'privacy@gronext.in' };
  const realPhone = '+917926000000';

  it('a production build refuses the placeholder help number', () => {
    expect(appReleaseProblem('production', '+910000000000', full)).toMatch(/placeholder/);
    expect(appReleaseProblem('production', realPhone, full)).toBeNull();
  });

  it('a production build refuses an empty data contact and missing gu or hi texts', () => {
    expect(appReleaseProblem('production', realPhone, { ...full, dataContact: ' ' })).toMatch(
      /dataContact/,
    );
    expect(appReleaseProblem('production', realPhone, { ...full, gu: '' })).toMatch(/Gujarati/);
    expect(appReleaseProblem('production', realPhone, { ...full, hi: '' })).toMatch(/Hindi/);
  });

  it('staging, development and local runs allow the placeholders', () => {
    for (const profile of ['staging', 'development', undefined])
      expect(
        appReleaseProblem(profile, '+910000000000', { ...full, gu: '', dataContact: '' }),
      ).toBeNull();
  });

  it('app.config stops a production EAS build while the shipped values are placeholders', () => {
    const before = process.env['EAS_BUILD_PROFILE'];
    try {
      process.env['EAS_BUILD_PROFILE'] = 'production';
      expect(() => createConfig(ctx)).toThrow(/release build refused: .*placeholder/);
      process.env['EAS_BUILD_PROFILE'] = 'staging';
      expect(() => createConfig(ctx)).not.toThrow();
    } finally {
      if (before === undefined) delete process.env['EAS_BUILD_PROFILE'];
      else process.env['EAS_BUILD_PROFILE'] = before;
    }
  });
});
