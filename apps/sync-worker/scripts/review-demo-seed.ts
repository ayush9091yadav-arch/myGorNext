/**
 * App-store review demo (Rulings 230, 525): one synthetic firm "Demo Partner" (C-REVIEW-0001),
 * active and flagged demo (core.firm.demo: no prices, orders never pushed, left out of the SAP
 * account sync),
 * one Owner on a dev test number (98765xxxxx; outside development a number GroNext holds, given with --mobile), and synthetic account data (ledger, open items,
 * documents with PDFs) built by the dev fixture builder and published through the normal account
 * sync, so it passes the reconciliation gate. Nothing in it is real. Idempotent: a re-run
 * updates the same firm, person and data.
 *
 * Refuses unless NODE_ENV is development or test, or REVIEW_DEMO_ALLOW_PRODUCTION=yes exactly;
 * without that override it also refuses a database that holds any firm outside C-DEV-nnnn and
 * C-REVIEW-nnnn (Ruling 234: a wrong DATABASE_URL_SYNC under NODE_ENV=development);
 * refuses any card code outside C-REVIEW-nnnn and any other mobile. Prints only
 * ok / refused lines, never a secret or an amount. Runs the built worker: `pnpm build` first.
 * DATABASE_URL_SYNC is read from the environment. Without --mobile, REVIEW_LOGIN_PHONE (the
 * API's reviewer number, +91...) names the Owner when it is set. No privacy notice is accepted
 * for the Owner (the reviewer sees it at sign-in).
 *
 *   pnpm --filter @mygronext/sync-worker review:seed [--mobile 9876500099] [--today YYYY-MM-DD]
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { DEFAULT_OUT, writeDevAccountData } from './dev-account-fixtures.ts';
import {
  REVIEW_CARD_CODE,
  REVIEW_DEFAULT_MOBILE,
  REVIEW_FIRM_NAME,
  reviewDatabaseProblem,
  reviewDemoProblem,
  SYNTHETIC_CARD_CODE,
} from '../src/review-demo.ts';

type SyncModule = typeof import('../src/account/sync.js');
type SourceModule = typeof import('../src/account/sap-source.js');
type PdfModule = typeof import('../src/account/pdf-source.js');
type ApplyModule = typeof import('../src/provisioning/apply.js');
type LoggerModule = typeof import('../src/logger.js');

function refuse(msg: string): never {
  console.error(`review-demo-seed: refused: ${msg}`);
  process.exit(1);
}

async function built<T>(path: string): Promise<T> {
  const url = new URL(`../dist/${path}`, import.meta.url);
  if (!existsSync(url)) refuse('the worker is not built: run `pnpm build` first');
  return (await import(url.href)) as T;
}

function istToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { mobile: { type: 'string' }, today: { type: 'string' } },
  });
  // Ruling 525: the API's reviewer number, when no --mobile is given.
  const fromEnv = /^\+91(\d{10})$/.exec(process.env['REVIEW_LOGIN_PHONE'] ?? '')?.[1];
  const mobile = values.mobile ?? fromEnv ?? REVIEW_DEFAULT_MOBILE;
  const problem = reviewDemoProblem(
    process.env,
    REVIEW_CARD_CODE,
    mobile,
    values.mobile !== undefined || fromEnv !== undefined,
  );
  if (problem !== null) refuse(problem);
  const nodeEnv = process.env['NODE_ENV'] ?? '';
  const today = values.today ?? istToday();
  const firm = {
    cardCode: REVIEW_CARD_CODE,
    name: REVIEW_FIRM_NAME,
    groupKey: 'review',
    gstin: '24AAAAA9100A1Z5',
  };

  // Synthetic rows and PDFs for this firm only, in a directory of their own.
  const dir = join(resolve(DEFAULT_OUT), 'review');
  await writeDevAccountData(dir, today, undefined, [firm]);

  const { AccountSync } = await built<SyncModule>('account/sync.js');
  const { FixtureAccountSource } = await built<SourceModule>('account/sap-source.js');
  const { FsPdfSource } = await built<PdfModule>('account/pdf-source.js');
  const { applyEvent } = await built<ApplyModule>('provisioning/apply.js');
  const { createLogger } = await built<LoggerModule>('logger.js');

  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL_SYNC'] ?? '', max: 2 });
  try {
    // Ruling 234: before the first write, the database itself must look like a development one.
    const other = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.firm WHERE card_code !~ $1`,
      [SYNTHETIC_CARD_CODE],
    );
    const dbProblem = reviewDatabaseProblem(process.env, other.rows[0]?.n ?? -1);
    if (dbProblem !== null) {
      await pool.end();
      refuse(dbProblem);
    }

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO core.firm (card_code, name, group_key, active, demo)
       VALUES ($1, $2, $3, true, true)
       ON CONFLICT (card_code) DO UPDATE SET name = EXCLUDED.name, active = true, demo = true
       RETURNING id`,
      [firm.cardCode, firm.name, firm.groupKey],
    );
    const firmId = rows[0]!.id;
    console.log(`review-demo-seed: firm ${firm.cardCode} ok`);

    const c = await pool.connect();
    try {
      const res = await applyEvent(
        c,
        randomUUID(),
        {
          type: 'user.upsert',
          personRef: `PU-REVIEW-${mobile.slice(-4)}`,
          seq: Math.floor(Date.now() / 1000),
          displayName: 'Demo Owner',
          mobile: `+91${mobile}`,
          email: null,
          status: 'active',
          memberships: [{ cardCode: firm.cardCode, role: 'owner', status: 'active' }],
          secondApprovalForMoreThan3Firms: false,
        },
        new Date(),
        { keyId: 'review-demo' },
      );
      if (res.outcome !== 'applied') refuse(`the owner was not accepted (${res.outcome})`);
      console.log('review-demo-seed: owner ok');
    } finally {
      c.release();
    }

    // The fixture sources allow only development/test; the override run passes 'test' because
    // runFirm below syncs the one reserved C-REVIEW firm, never the rest of the database.
    const srcEnv = nodeEnv === 'development' ? 'development' : 'test';
    const sync = new AccountSync({
      pool,
      source: new FixtureAccountSource(join(dir, 'sap'), srcEnv),
      pdfSource: new FsPdfSource(join(dir, 'pdf'), srcEnv),
      log: createLogger(undefined, 'error'),
    });
    const outcome = await sync.runFirm(firmId);
    const good = outcome === 'ok' || outcome === 'unchanged';
    console.log(`review-demo-seed: account data ${good ? 'ok' : 'failed'}`);
    if (!good) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(`review-demo-seed: failed: ${err instanceof Error ? err.name : 'error'}`);
  process.exit(1);
});
