/**
 * Migrations runner (plan 5a, Ruling 158). `node dist/cli.js [all|bootstrap|migrate|status]`:
 * - `all` (default, `pnpm migrate`): bootstrap (admin: roles, passwords) then migrate (as
 *   portal_owner). Safe to run on every deploy: both steps are idempotent.
 * - `bootstrap` / `migrate`: one step only.
 * - `status`: applied and pending migrations; exit 1 while any is pending (go-live checklist).
 * Outside development and test the URLs and role passwords get the production checks (TLS with
 * the private CA, no shipped or short passwords) before anything connects.
 */
import { bootstrap } from './bootstrap.js';
import { migrate, migrationStatus } from './migrate.js';
import { runnerProblems } from './runner-checks.js';

function need(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    console.error(`${name} is not set (see infra/dev/.env.example)`);
    process.exit(1);
  }
  return v;
}

const command = process.argv[2] ?? 'all';
if (!['all', 'bootstrap', 'migrate', 'status'].includes(command)) {
  console.error('usage: cli.js [all|bootstrap|migrate|status]');
  process.exit(2);
}
const problems = runnerProblems(process.env, command);
if (problems.length > 0) {
  for (const p of problems) console.error(`config: ${p}`);
  if (process.env['NODE_ENV'] === undefined || process.env['NODE_ENV'] === '')
    console.error(
      'config: NODE_ENV is not set, so the production checks apply (Ruling 153); ' +
        'for a local or CI database set NODE_ENV=development or NODE_ENV=test',
    );
  process.exit(1);
}
if (command === 'all' || command === 'bootstrap') await bootstrap(need('DATABASE_URL_ADMIN'));
if (command === 'all' || command === 'migrate') await migrate(need('DATABASE_URL_OWNER'));
if (command === 'status') {
  const s = await migrationStatus(need('DATABASE_URL_OWNER'));
  console.log(`migrations: ${s.applied.length} applied, ${s.pending.length} pending`);
  for (const name of s.pending) console.log(`pending: ${name}`);
  if (s.pending.length > 0) process.exitCode = 1;
} else {
  console.log(command === 'all' ? 'bootstrap and migrations applied' : `${command} applied`);
}
