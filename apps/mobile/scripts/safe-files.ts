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
