/**
 * Bestsellers (Ruling 408, owner 23-11-2026). Every 6 hours (and once at start) the worker reads
 * from SAP, through the same read-only SapReader as "bought before" (decision 109), how many
 * units of each item were invoiced over the last BESTSELLER.days days and to how many different
 * firms. It keeps that aggregate to itself (catalogue.item_sales; the API cannot read it), ranks
 * it within each item group against the products listed now (`rankBestsellers`: top 10% of the
 * group, at least 3 firms) and writes only the result to catalogue.bestseller, which is all the
 * API reads. The ranks are worked out again after every catalogue run, so a product that leaves
 * or joins the catalogue moves its group's ranks at once, without another SAP read.
 *
 * Excluded, exactly as Sales Connect's `EXCLUDED_SQL` (customer marketing documents): internal
 * transfers (BP group 109, a `[0-9][0-9]INT%` series, or the partner's GSTIN equal to our own),
 * Replacement documents (sales person 17), cancelled invoices and their cancellation documents
 * (CANCELED <> 'N'), service documents, and lines with no price (free items) or no quantity.
 * No firm, card code, price or stock figure is read or stored.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import type { Logger } from 'pino';
import { BESTSELLER, type ItemSales, istToday, rankBestsellers } from '@mygronext/shared';
import type { SapParam } from '../sap/sap-reader.js';

/** Sales Connect's SALES_EXCLUDED_SLP_CODE: SAP sales person 17 = Replacement. */
export const REPLACEMENT_SLP_CODE = 17;
/** BP group of our own branches (internal transfers). */
export const INTERNAL_GROUP = 109;

/**
 * One row per item invoiced since @since (an ISO date string, compared through CAST as the
 * account queries do). Units as SQL Server prints the decimal; Buyers = distinct cards.
 */
export const BESTSELLER_SQL = `SELECT L.ItemCode, CONVERT(varchar(40), SUM(L.Quantity)) AS Units,
  COUNT(DISTINCT H.CardCode) AS Buyers
FROM INV1 L
JOIN OINV H ON H.DocEntry = L.DocEntry
LEFT JOIN OCRD C ON C.CardCode = H.CardCode
LEFT JOIN NNM1 N ON N.Series = H.Series
LEFT JOIN INV12 X ON X.DocEntry = H.DocEntry
WHERE H.CANCELED = 'N' AND H.DocType = 'I' AND H.DocDate >= CAST(@since AS date)
  AND L.ItemCode IS NOT NULL AND L.Price > 0 AND L.Quantity > 0
  AND ISNULL(C.GroupCode, 0) <> ${INTERNAL_GROUP}
  AND ISNULL(N.SeriesName, '') NOT LIKE '[0-9][0-9]INT%'
  AND (ISNULL(X.BpGSTN, '') = '' OR X.BpGSTN <> ISNULL(X.LocGSTN, ''))
  AND ISNULL(H.SlpCode, -1) <> ${REPLACEMENT_SLP_CODE}
GROUP BY L.ItemCode`;

/** A row as SAP returns it (and as a fixture file holds it). */
export interface SapSalesRow {
  ItemCode: string;
  Units: string;
  Buyers: number;
}

export interface BestsellerSource {
  /** Item sales since `since` ('YYYY-MM-DD'), or null when there is nothing to read (off). */
  rows(since: string): Promise<SapSalesRow[] | null>;
}

/** The slice of SapReader the source needs (tests inject a fake). */
export interface SalesReader {
  query<T>(text: string, params?: Record<string, SapParam>): Promise<T[]>;
}

export class SapBestsellerSource implements BestsellerSource {
  constructor(private readonly reader: SalesReader) {}
  rows(since: string): Promise<SapSalesRow[]> {
    return this.reader.query<SapSalesRow>(BESTSELLER_SQL, { since });
  }
}

/**
 * Development and test only: `<dir>/bestsellers.json`, the rows exactly as SAP returns them
 * (a missing file = no bestseller run). The window is the file's; `since` is not applied.
 */
export class FixtureBestsellerSource implements BestsellerSource {
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureBestsellerSource is allowed only in development or test');
  }
  async rows(): Promise<SapSalesRow[] | null> {
    let text: string;
    try {
      text = await readFile(join(this.dir, 'bestsellers.json'), 'utf8');
    } catch (err) {
      if ((err as { code?: string }).code === 'ENOENT') return null;
      throw err;
    }
    const raw: unknown = JSON.parse(text);
    if (!Array.isArray(raw)) throw new Error('bestsellers.json is not an array');
    return raw as SapSalesRow[];
  }
}

const CODE = /^[^\s].{0,63}$/s;

/** Checked rows (a bad row fails the whole run: the last good ranks stay). */
export function parseSales(rows: readonly SapSalesRow[]): ItemSales[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const units = Number(r.Units);
    const buyers = Number(r.Buyers);
    if (
      typeof r.ItemCode !== 'string' ||
      !CODE.test(r.ItemCode) ||
      seen.has(r.ItemCode) ||
      !Number.isFinite(units) ||
      units <= 0 ||
      !Number.isInteger(buyers) ||
      buyers <= 0
    )
      throw new Error('bad item sales row');
    seen.add(r.ItemCode);
    return { code: r.ItemCode, units, buyers };
  });
}

/** The first day of the window: BESTSELLER.days IST days back from `now`'s IST day. */
export function salesSince(now: Date, days: number = BESTSELLER.days): string {
  const today = istToday(now);
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Ranks the stored sales against the listed products and replaces catalogue.bestseller, in the
 * caller's transaction. No stored run (or one over BESTSELLER.staleDays old is the API's call):
 * the ranks are simply the stored run's.
 */
export async function rerankBestsellers(c: pg.ClientBase): Promise<number> {
  // One writer at a time (a SAP run and a catalogue run may finish together).
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('catalogue.bestseller'))`);
  const state = await c.query<{ computed_at: Date }>(
    'SELECT computed_at FROM catalogue.sales_state WHERE id',
  );
  await c.query('DELETE FROM catalogue.bestseller');
  const at = state.rows[0]?.computed_at;
  if (at === undefined) return 0;
  const listed = await c.query<{ code: string; group_id: string }>(
    'SELECT code, group_id::text FROM catalogue.item',
  );
  const sales = await c.query<{ item_code: string; units: string; buyers: number }>(
    'SELECT item_code, units::text, buyers FROM catalogue.item_sales',
  );
  const ranks = rankBestsellers(
    sales.rows.map((s) => ({ code: s.item_code, units: Number(s.units), buyers: s.buyers })),
    new Map(listed.rows.map((r) => [r.code, r.group_id])),
  );
  if (ranks.size > 0)
    await c.query(
      `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at)
       SELECT * , $3::timestamptz FROM unnest($1::text[], $2::int[])`,
      [[...ranks.keys()], [...ranks.values()], at],
    );
  return ranks.size;
}

export interface BestsellerRun {
  outcome: 'ok' | 'off';
  items?: number;
  bestsellers?: number;
}

/** One SAP read and one transaction: the sales, the state, then the ranks. */
export class BestsellerSync {
  constructor(
    private readonly deps: {
      pool: pg.Pool;
      source: BestsellerSource;
      log: Logger;
      now?: () => Date;
    },
  ) {}

  async run(): Promise<BestsellerRun> {
    const now = this.deps.now?.() ?? new Date();
    const since = salesSince(now);
    const rows = await this.deps.source.rows(since);
    if (rows === null) return { outcome: 'off' };
    const sales = parseSales(rows);
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM catalogue.item_sales');
      if (sales.length > 0)
        await c.query(
          `INSERT INTO catalogue.item_sales (item_code, units, buyers)
           SELECT * FROM unnest($1::text[], $2::numeric[], $3::int[])`,
          [sales.map((s) => s.code), sales.map((s) => s.units), sales.map((s) => s.buyers)],
        );
      await c.query(
        `INSERT INTO catalogue.sales_state (id, computed_at, since, items) VALUES (true, $1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET computed_at = EXCLUDED.computed_at,
           since = EXCLUDED.since, items = EXCLUDED.items`,
        [now, since, sales.length],
      );
      const bestsellers = await rerankBestsellers(c);
      await c.query('COMMIT');
      this.deps.log.info(
        { job: 'bestseller_sync', items: sales.length, bestsellers },
        'bestsellers ranked',
      );
      return { outcome: 'ok', items: sales.length, bestsellers };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  /** After a catalogue run: the same sales against the products listed now. */
  async rerank(): Promise<number> {
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      const n = await rerankBestsellers(c);
      await c.query('COMMIT');
      return n;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}
