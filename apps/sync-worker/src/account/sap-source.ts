/**
 * Where a partner card's account rows come from: SAP (through the read-only SapReader) or, in
 * development and test only, JSON fixture files shaped exactly like the SAP rows.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fromPaise } from '@mygronext/shared';
import type { SapParam } from '../sap/sap-reader.js';
import { sapPaise } from './build.js';
import {
  ACCOUNT_PROBE_SQL,
  ACCOUNT_QUERIES,
  ACCOUNT_QUERY_NAMES,
  type AccountQueryName,
  type SapAccountRows,
  type SapProbeRow,
} from './queries.js';

export interface AccountSource {
  /** Every ACCOUNT_QUERIES result for one card. Dates are ISO strings ('YYYY-MM-DD'). */
  rows(cardCode: string, windowStart: string, today: string): Promise<SapAccountRows>;
  /**
   * The change probe (Ruling 95): a hex SHA-256 fingerprint of everything `rows` reads for the
   * card. Equal fingerprints mean the inputs did not change. A source without a probe always
   * gets a full refresh.
   */
  probe?(cardCode: string, windowStart: string): Promise<string>;
}

const sha256 = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex');

/** The slice of SapReader the source needs (tests inject a fake). */
export interface AccountReader {
  query<T>(text: string, params?: Record<string, SapParam>): Promise<T[]>;
}

/**
 * Ruling P1: the ledger stores every line from the window start with no end date, so the
 * reconciliation check covers post-dated lines too; the API clamps what it shows to today.
 */
const NO_END = '9999-12-31';

export class SapAccountSource implements AccountSource {
  constructor(private readonly reader: AccountReader) {}

  /** `today` is not needed: SAP's own GETDATE() (IST) drives the open-items query. */
  async rows(cardCode: string, windowStart: string): Promise<SapAccountRows> {
    const out: Partial<Record<AccountQueryName, unknown[]>> = {};
    // One query at a time: the SAP pool is small and shared with nothing else, keep it gentle.
    for (const name of ACCOUNT_QUERY_NAMES) {
      const params: Record<string, SapParam> = { card: cardCode, start: windowStart };
      if (name === 'lines') params['end'] = NO_END;
      out[name] = await this.reader.query(ACCOUNT_QUERIES[name], params);
    }
    return out as SapAccountRows;
  }

  /** One SELECT (ACCOUNT_PROBE_SQL); the hash of its one row, every value a string or null. */
  async probe(cardCode: string, windowStart: string): Promise<string> {
    const rows = await this.reader.query<SapProbeRow>(ACCOUNT_PROBE_SQL, {
      card: cardCode,
      start: windowStart,
    });
    if (rows.length !== 1) throw new Error('the change probe did not return one row');
    return sha256(JSON.stringify(rows[0]));
  }
}

const CARD = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
/** Rows a fixture written before Ruling 346 does not hold: read as none. */
const OPTIONAL_IN_FIXTURES: ReadonlySet<AccountQueryName> = new Set([
  'documentLines',
  'documentTaxes',
]);
const one = <T>(rows: T[]): T | undefined => (rows.length === 1 ? rows[0] : undefined);

/** Reads `<dir>/<cardCode>.json` (SapAccountRows; unknown keys ignored). Development/test only. */
export class FixtureAccountSource implements AccountSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureAccountSource is allowed only in development or test');
  }

  /**
   * Like SAP's window queries: lines and documents dated before `windowStart` are not
   * returned, and the lines' amounts move into the opening balance (as `opening` does in SAP).
   */
  async rows(cardCode: string, windowStart: string): Promise<SapAccountRows> {
    const all = await this.file(cardCode);
    const before = all.lines.filter((l) => l.RefDate < windowStart);
    // invoiceItems: SAP takes the last date among the window's invoices only.
    const invoiceItems = all.invoiceItems.filter((r) => r.LastOn >= windowStart);
    if (before.length === 0)
      return {
        ...all,
        documents: all.documents.filter((d) => d.DocDate >= windowStart),
        invoiceItems,
      };
    const moved = before.reduce((a, l) => a + sapPaise(l.Debit) - sapPaise(l.Credit), 0n);
    const opening = sapPaise(one(all.opening)?.bal ?? '0') + moved;
    return {
      ...all,
      opening: [{ bal: fromPaise(opening) }],
      lines: all.lines.filter((l) => l.RefDate >= windowStart),
      documents: all.documents.filter((d) => d.DocDate >= windowStart),
      invoiceItems,
    };
  }

  /** The hash of the fixture file's bytes and the window start: a rewritten file is a change. */
  async probe(cardCode: string, windowStart: string): Promise<string> {
    return sha256(Buffer.concat([Buffer.from(`${windowStart}\n`), await this.bytes(cardCode)]));
  }

  private bytes(cardCode: string): Promise<Buffer> {
    if (!CARD.test(cardCode)) throw new Error('invalid card code for a fixture file name');
    return readFile(join(this.dir, `${cardCode}.json`));
  }

  private async file(cardCode: string): Promise<SapAccountRows> {
    const raw: unknown = JSON.parse((await this.bytes(cardCode)).toString('utf8'));
    if (typeof raw !== 'object' || raw === null) throw new Error('fixture is not an object');
    const src = raw as Record<string, unknown>;
    const out: Partial<Record<AccountQueryName, unknown[]>> = {};
    for (const name of ACCOUNT_QUERY_NAMES) {
      // Ruling 346: fixtures written before the document lines existed have none.
      const v = OPTIONAL_IN_FIXTURES.has(name) && src[name] === undefined ? [] : src[name];
      if (!Array.isArray(v)) throw new Error(`fixture is missing the ${name} rows`);
      out[name] = v;
    }
    return out as SapAccountRows;
  }
}
