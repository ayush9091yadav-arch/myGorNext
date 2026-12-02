/**
 * Prints ACCOUNT_QUERIES as JSON so the queries can be checked read-only against SAP by hand.
 * Connects nowhere; never used by the worker.
 *
 *   node scripts/print-account-queries.ts > account-queries.json
 */
import { ACCOUNT_QUERIES } from '../src/account/queries.ts';

process.stdout.write(`${JSON.stringify(ACCOUNT_QUERIES)}\n`);
