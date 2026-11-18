/**
 * Local development only: creates the active test firm C-DEV-0001 "Sample Electronics" (group
 * `dev`) and posts a signed user.upsert for one mobile to the local provisioning receiver, as
 * Sales Connect would. Refuses to run unless NODE_ENV=development, and only with the shipped
 * dev key (id `dev`).
 *
 *   node --env-file=.env scripts/dev-seed.ts --mobile 9xxxxxxxxx --role owner
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { sign } from '../src/provisioning/signature.ts';

const DEV_KEY_ID = 'dev';
const ROLES = ['owner', 'accounts', 'purchaser', 'viewer'];

function fail(msg: string): never {
  console.error(`dev-seed: ${msg}`);
  process.exit(1);
}

async function main(): Promise<void> {
  if (process.env['NODE_ENV'] !== 'development') fail('refusing: NODE_ENV must be development');
  const { values } = parseArgs({
    options: {
      mobile: { type: 'string' },
      role: { type: 'string', default: 'owner' },
      name: { type: 'string', default: 'Dev Partner' },
    },
  });
  const mobile = values.mobile ?? '';
  if (!/^[6-9]\d{9}$/.test(mobile)) fail('--mobile must be 10 digits starting 6-9');
  const role = values.role ?? 'owner';
  if (!ROLES.includes(role)) fail(`--role must be one of ${ROLES.join(', ')}`);

  const keySpec = (process.env['PROVISIONING_KEYS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${DEV_KEY_ID}:`));
  if (keySpec === undefined) fail(`PROVISIONING_KEYS has no "${DEV_KEY_ID}" key`);
  const key = Buffer.from(keySpec.slice(DEV_KEY_ID.length + 1), 'base64');

  const db = new pg.Client({ connectionString: process.env['DATABASE_URL_SYNC'] ?? '' });
  await db.connect();
  try {
    await db.query(
      `INSERT INTO core.firm (card_code, name, group_key, active)
       VALUES ('C-DEV-0001', 'Sample Electronics', 'dev', true)
       ON CONFLICT (card_code) DO UPDATE SET active = true`,
    );
  } finally {
    await db.end();
  }

  const body = Buffer.from(
    JSON.stringify({
      type: 'user.upsert',
      personRef: `PU-DEV-${mobile.slice(-4)}`,
      // Always newer than the last push for this person.
      seq: Math.floor(Date.now() / 1000),
      displayName: values.name,
      mobile: `+91${mobile}`,
      email: null,
      status: 'active',
      memberships: [{ cardCode: 'C-DEV-0001', role, status: 'active' }],
      secondApprovalForMoreThan3Firms: false,
    }),
  );
  const eventId = randomUUID();
  const ts = String(Math.floor(Date.now() / 1000));
  const host = process.env['PROVISIONING_HOST'] ?? '127.0.0.1';
  const port = process.env['PROVISIONING_PORT'] ?? '4102';
  const res = await fetch(`http://${host}:${port}/provisioning/v1/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-provisioning-key-id': DEV_KEY_ID,
      'x-provisioning-timestamp': ts,
      'x-provisioning-event-id': eventId,
      'x-provisioning-signature': sign(key, DEV_KEY_ID, ts, eventId, body),
    },
    body,
  });
  console.log(`dev-seed: HTTP ${res.status} ${await res.text()}`);
  if (!res.ok) process.exit(1);
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
