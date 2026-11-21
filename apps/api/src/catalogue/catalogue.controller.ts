import {
  can,
  CatalogueHome,
  istToday,
  ProductResponse,
  type ProductCard,
  ProductsQuery,
  ProductsResponse,
  type ProductSort,
} from '@mygronext/shared';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import type { Logger } from 'pino';
import { z } from 'zod';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK, Infra, LOGGER } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import {
  boughtBefore,
  type CardRow,
  catalogueAsOf,
  categoryTiles,
  newLaunches,
  product,
  productsPage,
  type SearchTerms,
  searchTerms,
} from './catalogue.repo.js';
import { PriceLog } from './price-log.js';

/** The page cursor: the sort it belongs to and the previous page's last item. Opaque to clients. */
const Cursor = z.strictObject({
  s: z.enum(['relevance', 'newest', 'name', 'price_asc', 'price_desc']),
  id: z.uuid(),
});

const encodeCursor = (sort: ProductSort, id: string): string =>
  Buffer.from(JSON.stringify({ s: sort, id }), 'utf8').toString('base64url');

function decodeCursor(raw: string, sort: ProductSort): string {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('not base64url');
    const c = Cursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    if (c.s !== sort) throw new Error('cursor of another sort');
    return c.id;
  } catch {
    throw new BadRequestException({ code: 'bad_cursor', message: 'Invalid page cursor' });
  }
}

const PRICE_SORTS: ReadonlySet<ProductSort> = new Set(['price_asc', 'price_desc']);

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Product not found' });

const priceSortUnavailable = () =>
  new BadRequestException({
    code: 'price_sort_unavailable',
    message: 'Price order cannot be shown right now',
  });

/** Distinct zero-result queries stored per IST day (catalogue.search_miss). */
export const SEARCH_MISS_DAY_CAP = 5000;

const cardHead = (row: CardRow) => ({
  id: row.id,
  name: row.name,
  brand: row.brand,
  model: row.model,
  photo: row.photo_id === null ? null : { id: row.photo_id },
  bundle: null,
  offerCount: 0,
});

/** A card without any price key (roles without `catalogue.price`). */
const plainCard = (row: CardRow): ProductCard => ({ ...cardHead(row), isNew: row.is_new });

interface CatalogueRead {
  asOf: Date;
  today: string;
}

/**
 * Catalogue routes (decisions 102-115): every role browses; only `catalogue.price` roles (Owner,
 * Purchaser) get a price, on the list and product pages and the Home rails (115), with no
 * price-view limit (owner 21-11-2026, Ruling 114). For other roles the card has NO `price` /
 * `priceWithheld` key at all (decision 102). Reads run in one REPEATABLE READ READ ONLY
 * snapshot; the price-view log (audit only) is a second, short read-write transaction.
 */
@Controller('catalogue')
export class CatalogueController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(PriceLog) private readonly priceLog: PriceLog,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** Home rails carry the price for price roles (Ruling 115, amends 112); tiles carry none. */
  @Get('home')
  @RequirePermission('catalogue.view')
  async home(@CurrentSession() s: SessionData): Promise<CatalogueHome> {
    const { r, categories, launches, bought } = await this.read(s, async (tx, r) => ({
      r,
      categories: await categoryTiles(tx),
      launches: await newLaunches(tx, r.today),
      bought: await boughtBefore(tx, s.firmId, r.today),
    }));
    const { card } = await this.pricer(s, [...launches, ...bought], r);
    return CatalogueHome.parse({
      data: {
        categories,
        newLaunches: launches.map(card),
        boughtBefore: bought.map(card),
        offers: [],
        bundles: [],
      },
      asOf: r.asOf.toISOString(),
    });
  }

  @Get('products')
  @RequirePermission('catalogue.view')
  async products(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<ProductsResponse> {
    // Strict: an unknown key (a firm id, a stock sort) or a repeated one is 400.
    const parsed = ProductsQuery.safeParse({ ...raw });
    if (!parsed.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid product filter' });
    const qy = parsed.data;
    const sort = qy.sort ?? 'relevance';
    const priceSort = PRICE_SORTS.has(sort);
    if (priceSort && !can(s.role, 'catalogue.price'))
      throw new BadRequestException({ code: 'bad_sort', message: 'Sort not allowed' });
    const after = qy.cursor === undefined ? undefined : decodeCursor(qy.cursor, sort);
    const terms = searchTerms(qy.q);

    const { r, page } = await this.read(s, async (tx, r) => {
      // A price order is price information too: with the prices withheld as stale (decision
      // 110), a price sort is refused before any item is read.
      if (priceSort && this.isStale(r)) throw priceSortUnavailable();
      return {
        r,
        page: await productsPage(
          tx,
          { terms, category: qy.category, group: qy.group, brand: qy.brand, sort, after },
          r.today,
        ),
      };
    });
    if (terms !== null && page.total === 0 && after === undefined)
      await this.searchMiss(r.today, terms);
    const { card } = await this.pricer(s, page.rows, r);
    return ProductsResponse.parse({
      data: {
        items: page.rows.map(card),
        nextCursor: page.lastId === null ? null : encodeCursor(sort, page.lastId),
        total: page.total,
        facets: { brands: page.brands },
      },
      asOf: r.asOf.toISOString(),
    });
  }

  @Get('products/:id')
  @RequirePermission('catalogue.view')
  async product(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
  ): Promise<ProductResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const { r, row } = await this.read(s, async (tx, r) => ({
      r,
      row: await product(tx, id, r.today),
    }));
    const { card } = await this.pricer(s, [row], r);
    return ProductResponse.parse({
      data: {
        ...card(row),
        partNo: row.part_no,
        warranty: row.warranty,
        category: row.category,
        group: { slug: row.group_slug, name: row.group_name },
        photos: row.photos.map((p) => ({ id: p })),
        offers: [],
      },
      asOf: r.asOf.toISOString(),
    });
  }

  /** One snapshot read (REPEATABLE READ READ ONLY); 404 not_synced before the first sync. */
  private read<T>(s: SessionData, fn: (tx: DealerTx, r: CatalogueRead) => Promise<T>): Promise<T> {
    return this.db.run(
      s,
      async (tx) =>
        fn(tx, { asOf: await catalogueAsOf(tx), today: istToday(new Date(this.clock.now())) }),
      { snapshot: true },
    );
  }

  private isStale(r: CatalogueRead): boolean {
    return this.clock.now() - r.asOf.getTime() > STALE_AFTER_MS;
  }

  /**
   * The card builder for this request. Non-price roles: no price keys. Price roles: 'stale'
   * when the catalogue is over 24 hours old (decision 110, nothing logged); else every card
   * gets its price, with no limit (Ruling 114), and the priced items are logged for audit.
   * Price on request (NLC 0) reveals no figure and is not logged.
   */
  private async pricer(
    s: SessionData,
    rows: readonly CardRow[],
    r: CatalogueRead,
  ): Promise<{ card: (row: CardRow) => ProductCard }> {
    if (!can(s.role, 'catalogue.price')) return { card: plainCard };
    const head = (row: CardRow) => cardHead(row);
    const tail = (row: CardRow) => ({ isNew: row.is_new });
    if (this.isStale(r))
      return { card: (row) => ({ ...head(row), priceWithheld: 'stale', ...tail(row) }) };

    const onRequest = (row: CardRow) => Number(row.nlc) === 0;
    await this.logPrices(
      s,
      rows.filter((row) => !onRequest(row)).map((row) => row.id),
      r.today,
    );
    return {
      card: (row) => ({
        ...head(row),
        price: onRequest(row)
          ? { amountInclGst: null, from: null }
          : { amountInclGst: row.nlc, from: row.nlc_from },
        ...tail(row),
      }),
    };
  }

  /** The price-view log (audit only): a failure is logged and never changes the response. */
  private async logPrices(s: SessionData, ids: string[], today: string): Promise<void> {
    if (ids.length === 0) return;
    try {
      await this.db.run(s, (tx) => this.priceLog.record(tx, s.firmId, ids, today));
    } catch (err) {
      this.log.error({ err }, 'could not log price views');
    }
  }

  /**
   * A zero-result search, as normalised text only (no person, no firm; decision 108), counted
   * per IST day for plan 17. At most SEARCH_MISS_DAY_CAP distinct queries a day are stored (a
   * script cannot fill the table); a query already stored today still counts. A failed write
   * never fails the search.
   */
  private async searchMiss(today: string, terms: SearchTerms): Promise<void> {
    const query = terms.text.slice(0, 60).trim();
    try {
      const known = await this.infra.apiPool.query(
        `UPDATE catalogue.search_miss SET count = count + 1 WHERE day = $1 AND query = $2`,
        [today, query],
      );
      if (known.rowCount !== 0) return;
      await this.infra.apiPool.query(
        `INSERT INTO catalogue.search_miss (day, query)
         SELECT $1, $2
          WHERE (SELECT count(day) FROM catalogue.search_miss WHERE day = $1) < $3
         ON CONFLICT (day, query) DO UPDATE SET count = catalogue.search_miss.count + 1`,
        [today, query, SEARCH_MISS_DAY_CAP],
      );
    } catch (err) {
      this.log.error({ err }, 'could not record search miss');
    }
  }
}
