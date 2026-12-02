/**
 * Publish a signed OTA update (Rulings 224, 228):
 *
 *   OTA_PRIVATE_KEY_PATH=/secure/ota-private.key node scripts/ota-publish.ts staging "message"
 *   OTA_PRIVATE_KEY_PATH=... OTA_CERTIFICATE_PATH=... node scripts/ota-publish.ts production "message"
 *
 * The private key is only ever given to `eas update` by path. It must be outside this
 * repository, a regular file, and readable by its owner only. Production starts as a staged
 * rollout (OTA_ROLLOUT percent, default 10); raise it with `eas update:edit`.
 */
import { spawnSync } from 'node:child_process';
import { realpathSync, statSync, type Stats } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Channel = 'staging' | 'production';

/** Why this key path may not be used, or null. */
export function otaKeyProblem(
  path: string | undefined,
  repoRoot: string,
  stat: (p: string) => Stats = statSync,
  real: (p: string) => string = realpathSync,
): string | null {
  if (path === undefined || path.trim() === '')
    return 'set OTA_PRIVATE_KEY_PATH to the signing key';
  if (!isAbsolute(path)) return 'OTA_PRIVATE_KEY_PATH must be an absolute path';
  let full: string;
  let st: Stats;
  try {
    full = real(path);
    st = stat(full);
  } catch {
    return 'OTA_PRIVATE_KEY_PATH cannot be read';
  }
  const rel = relative(real(repoRoot), full);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))
    return 'the signing key must live outside the repository';
  if (!st.isFile()) return 'OTA_PRIVATE_KEY_PATH is not a file';
  if ((st.mode & 0o077) !== 0)
    return 'the signing key must be readable by its owner only (chmod 600)';
  return null;
}

/** The `eas update` arguments for a channel. */
export function otaArgs(
  channel: Channel,
  keyPath: string,
  message: string,
  rollout: string | undefined,
): string[] {
  const args = [
    'update',
    '--channel',
    channel,
    '--private-key-path',
    keyPath,
    '--message',
    message,
  ];
  if (channel === 'production') {
    const pct = rollout === undefined ? 10 : Number(rollout);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100)
      throw new Error('OTA_ROLLOUT must be a whole percent from 1 to 100');
    args.push('--rollout-percentage', String(pct));
  }
  return args;
}

function main(): void {
  const [channel, message] = process.argv.slice(2);
  if (channel !== 'staging' && channel !== 'production') {
    console.error('usage: ota-publish.ts <staging|production> "<message>"');
    process.exit(2);
  }
  if (message === undefined || message.trim() === '') {
    console.error('give a message for the update');
    process.exit(2);
  }
  const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
  const keyPath = process.env['OTA_PRIVATE_KEY_PATH'];
  const problem = otaKeyProblem(keyPath, repoRoot);
  if (problem !== null) {
    console.error(`refused: ${problem}`);
    process.exit(1);
  }
  const args = otaArgs(channel, keyPath!, message, process.env['OTA_ROLLOUT']);
  const r = spawnSync('npx', ['eas-cli', ...args], {
    stdio: 'inherit',
    env: { ...process.env, EAS_BUILD_PROFILE: channel === 'staging' ? 'preview' : 'production' },
  });
  process.exit(r.status ?? 1);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main();
