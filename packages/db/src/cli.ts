import { bootstrap } from './bootstrap.js';
import { migrate } from './migrate.js';

function need(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    console.error(`${name} is not set (see infra/dev/.env.example)`);
    process.exit(1);
  }
  return v;
}

// bootstrap needs admin; migrate runs as portal_owner. Order matters.
await bootstrap(need('DATABASE_URL_ADMIN'));
await migrate(need('DATABASE_URL_OWNER'));
console.log('bootstrap and migrations applied');
