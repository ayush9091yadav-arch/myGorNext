import { migrate } from './migrate.js';

const url = process.env['DATABASE_URL_ADMIN'];
if (url === undefined || url === '') {
  console.error('DATABASE_URL_ADMIN is not set (see infra/dev/.env.example)');
  process.exit(1);
}
await migrate(url);
console.log('migrations applied');
