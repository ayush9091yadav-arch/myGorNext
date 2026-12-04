/** Production checks for the migrations runner (plan 5a, Ruling 158). */
import { databaseUrlProblem, isProduction, passwordProblem } from './prod-checks.js';

export const ROLE_PASSWORDS = [
  'PORTAL_OWNER_PASSWORD',
  'PORTAL_API_PASSWORD',
  'PORTAL_AUTH_PASSWORD',
  'PORTAL_SYNC_PASSWORD',
] as const;

/** Production checks for the runner's own settings; key names only, never values. */
export function runnerProblems(
  env: Record<string, string | undefined>,
  command: string,
  readable?: (path: string) => boolean,
): string[] {
  if (!isProduction(env['NODE_ENV'])) return [];
  const out: string[] = [];
  const url = (key: string, role: string) => {
    const p = databaseUrlProblem(key, env[key] ?? '', role, readable);
    if (p !== null) out.push(p);
  };
  if (command === 'all' || command === 'bootstrap') {
    // The superuser name is the compose POSTGRES_USER (default postgres).
    url('DATABASE_URL_ADMIN', env['POSTGRES_USER'] ?? 'postgres');
    for (const key of ROLE_PASSWORDS) {
      const p = passwordProblem(key, env[key] ?? '');
      if (p !== null) out.push(p);
    }
    // PgBouncer's lookup login (optional: unset = no pooler, the role cannot log in).
    const pooler = env['PORTAL_POOLER_PASSWORD'] ?? '';
    if (pooler !== '') {
      const p = passwordProblem('PORTAL_POOLER_PASSWORD', pooler);
      if (p !== null) out.push(p);
    }
    const values = [...ROLE_PASSWORDS.map((k) => env[k] ?? ''), ...(pooler === '' ? [] : [pooler])];
    if (new Set(values).size !== values.length)
      out.push('PORTAL_*_PASSWORD: each role needs its own password');
  }
  if (command !== 'bootstrap') url('DATABASE_URL_OWNER', 'portal_owner');
  return out;
}
