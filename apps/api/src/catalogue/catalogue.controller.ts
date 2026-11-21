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
import { PriceBudget } from './price-budget.js';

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
});

/** A card without any price key (non-price roles everywhere; every role on the Home rails). */
const plainCard = (row: CardRow): ProductCard => ({ ...cardHead(row), isNew: row.is_new });

interface CatalogueRead {
  asOf: Date;
  today: string;
}

/**
 * Catalogue routes (decisions 102-113): every role browses; only `catalogue.price` roles (Owner,
 * Purchaser) get a price, only on the list and product pages (never the Home rails, 112), and
 * only within the firm's price budget. For other roles the card has
 * NO `price` / `priceWithheld` key at all (decision 102). Reads run in one REPEATABLE READ READ
 * ONLY snapshot; the price grant is a second, short read-write transaction (PriceBudget).
 */
@Controller('catalogue')
export class CatalogueController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(PriceBudget) private readonly budget: PriceBudget,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /**
   * Home rails carry NO price for any role and cost no budget (decision 112): opening Home must
   * not spend an honest partner's daily budget. Prices are on the list and product pages only.
   */
  @Get('home')
  @RequirePermission('catalogue.view')
  async home(@CurrentSession() s: SessionData): Promise<CatalogueHome> {
    const { r, categories, launches, bought } = await this.read(s, async (tx, r) => ({
      r,
      categories: await categoryTiles(tx),
      launches: await newLaunches(tx, r.today),
      bought: await boughtBefore(tx, s.firmId, r.today),
    }));
    return CatalogueHome.parse({
      data: {
        categories,
        newLaunches: launches.map(plainCard),
        boughtBefore: bought.map(plainCard),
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
      // A price order is price information too (decision 103): with the prices withheld as
      // stale, a price sort is refused before any item is read.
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
    const { card, refused } = await this.pricer(s, page.rows, r);
    // Any price withheld on a price-sorted page (or no budget left for an empty one, so a
    // forged cursor cannot probe "items dearer than X") refuses the page: the order alone would
    // leak what the budget withheld. Grants already made stay.
    if (priceSort && (refused || (page.rows.length === 0 && (await this.spent(s, r)))))
      throw priceSortUnavailable();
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

  /** True when the firm cannot be granted one more new price today (any window at its cap). */
  private spent(s: SessionData, r: CatalogueRead): Promise<boolean> {
    return this.db.run(s, (tx) => this.budget.exhausted(tx, s.firmId, r.today));
  }

  /**
   * The card builder for this request. Non-price roles: no price keys. Price roles: 'stale'
   * when the catalogue is over 24 hours old (decision 110, nothing counted); else the budget
   * decides per item ('limit' when refused). Price on request (NLC 0) reveals no figure, so it
   * costs no budget. `refused` is true when any card got 'limit' or 'stale'.
   */
  private async pricer(
    s: SessionData,
    rows: readonly CardRow[],
    r: CatalogueRead,
  ): Promise<{ card: (row: CardRow) => ProductCard; refused: boolean }> {
    if (!can(s.role, 'catalogue.price')) return { card: plainCard, refused: false };
    const head = (row: CardRow) => cardHead(row);
    const tail = (row: CardRow) => ({ isNew: row.is_new });
    if (this.isStale(r))
      return {
        card: (row) => ({ ...head(row), priceWithheld: 'stale', ...tail(row) }),
        refused: rows.length > 0,
      };

    const onRequest = (row: CardRow) => Number(row.nlc) === 0;
    const wanted = rows.filter((row) => !onRequest(row)).map((row) => row.id);
    const { granted, refused } =
      wanted.length === 0
        ? { granted: new Set<string>(), refused: false }
        : await this.db.run(s, (tx) => this.budget.grant(tx, s.firmId, wanted, r.today));
    if (refused) await this.budget.alertOnce(s, r.today);
    return {
      refused,
      card: (row) => {
        if (onRequest(row))
          return { ...head(row), price: { amountInclGst: null, from: null }, ...tail(row) };
        if (granted.has(row.id))
          return {
            ...head(row),
            price: { amountInclGst: row.nlc, from: row.nlc_from },
            ...tail(row),
          };
        return { ...head(row), priceWithheld: 'limit', ...tail(row) };
      },
    };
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
