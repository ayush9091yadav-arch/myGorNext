import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { otaArgs, otaKeyProblem } from '../scripts/ota-publish';

const repo = join(import.meta.dirname, '../../..');

describe('OTA signing key by path (Ruling 224)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ota-'));
  const key = join(dir, 'ota-private.key');
  writeFileSync(key, 'not a real key');

  it('needs an absolute path to a file outside the repo, owner-readable only', () => {
    expect(otaKeyProblem(undefined, repo)).toMatch(/set OTA_PRIVATE_KEY_PATH/);
    expect(otaKeyProblem('certs/ota-private.key', repo)).toMatch(/absolute/);
    expect(otaKeyProblem(join(dir, 'missing.key'), repo)).toMatch(/cannot be read/);
    chmodSync(key, 0o644);
    expect(otaKeyProblem(key, repo)).toMatch(/owner only/);
    chmodSync(key, 0o600);
    expect(otaKeyProblem(key, repo)).toBeNull();
    expect(otaKeyProblem(dir, repo)).toMatch(/not a file/);
  });

  it('refuses a key inside the repository', () => {
    expect(otaKeyProblem(join(repo, 'apps/mobile/eas.json'), repo)).toMatch(
      /outside the repository/,
    );
  });

  it('staging publishes in full, production as a staged rollout (Ruling 228)', () => {
    expect(otaArgs('staging', key, 'm', undefined)).not.toContain('--rollout-percentage');
    const p = otaArgs('production', key, 'm', undefined);
    expect(p.slice(-2)).toEqual(['--rollout-percentage', '10']);
    expect(p).toEqual(
      expect.arrayContaining(['--channel', 'production', '--private-key-path', key]),
    );
    expect(otaArgs('production', key, 'm', '50').slice(-1)).toEqual(['50']);
    expect(() => otaArgs('production', key, 'm', '0')).toThrow();
    expect(() => otaArgs('production', key, 'm', '12.5')).toThrow();
  });
});
