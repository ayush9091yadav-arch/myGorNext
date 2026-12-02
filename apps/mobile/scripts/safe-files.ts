/**
 * Secret files given to the build and publish scripts by path (Rulings 224, 512): the OTA
 * signing key, the Android upload keystore. A secret must be an absolute path to a regular file
 * that lives outside this repository and is readable by its owner only.
 */
import { realpathSync, statSync, type Stats } from 'node:fs';
import { isAbsolute, relative } from 'node:path';

/** Why this secret file may not be used, or null. `name` is the env variable, for the message. */
export function secretFileProblem(
  name: string,
  what: string,
  path: string | undefined,
  repoRoot: string,
  stat: (p: string) => Stats = statSync,
  real: (p: string) => string = realpathSync,
): string | null {
  if (path === undefined || path.trim() === '') return `set ${name} to ${what}`;
  if (!isAbsolute(path)) return `${name} must be an absolute path`;
  let full: string;
  let st: Stats;
  try {
    full = real(path);
    st = stat(full);
  } catch {
    return `${name} cannot be read`;
  }
  const rel = relative(real(repoRoot), full);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))
    return `${what} must live outside the repository`;
  if (!st.isFile()) return `${name} is not a file`;
  if ((st.mode & 0o077) !== 0) return `${what} must be readable by its owner only (chmod 600)`;
  return null;
}

/**
 * The signing secrets (the Android upload keystore and its passwords, the OTA key path). Only
 * the step that signs needs them (Gradle's signing init script); `expo`, CocoaPods and
 * xcodebuild never get them (security review 02-12-2026, I2).
 */
export const SIGNING_SECRETS = [
  'ANDROID_KEYSTORE_PATH',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
  'OTA_PRIVATE_KEY_PATH',
] as const;

/** A copy of `env` without the signing secrets, except those named in `keep`. */
export function withoutSigningSecrets(
  env: NodeJS.ProcessEnv,
  keep: readonly string[] = [],
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const k of SIGNING_SECRETS) if (!keep.includes(k)) delete out[k];
  return out;
}
