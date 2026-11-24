import {
  SearchHistoryRemove,
  SearchHistoryResponse,
  TRENDING_DAYS,
  TRENDING_MAX,
  TRENDING_MIN_FIRMS,
  normaliseSearchQuery,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK, Infra, LOGGER } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import { storeBrands } from './brand-store.repo.js';
import { clearSearches, forgetSearch, searchHistory } from './home-polish.repo.js';

/** Trending is the same for everyone: read at most once in this long per API process. */
export const TRENDING_TTL_MS = 10 * 60_000;

/**
 * Ruling 406: the search box's history. The person's own last 10 searches (written by the
 * product search itself, GET /v1/catalogue/products, alongside its usage event), and Trending:
 * the top 8 search words of all firms over the last 7 days that found something, made by at
 * least two firms, from analytics.trending_searches() (words only: never a firm, person or
 * count). Every role that may browse. Remove one, or clear them all (recorded as the usage
 * event search_history_clear).
 */
@Controller('catalogue/searches')
export class SearchesController {
  private trending: { at: number; words: string[] } | null = null;

  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
  ) {}

  @Get()
  @RequirePermission('catalogue.view')
  async list(@CurrentSession() s: SessionData): Promise<SearchHistoryResponse> {
    return this.answer(s, (tx) => searchHistory(tx, s));
  }

  @Post('remove')
  @HttpCode(200)
  @RequirePermission('catalogue.view')
  async remove(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
  ): Promise<SearchHistoryResponse> {
    const body = SearchHistoryRemove.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const q = normaliseSearchQuery(body.data.q);
    return this.answer(s, async (tx) => {
      await forgetSearch(tx, s, q);
      return searchHistory(tx, s);
    });
  }

  @Delete()
  @HttpCode(200)
  @RequirePermission('catalogue.view')
  async clear(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
  ): Promise<SearchHistoryResponse> {
    let removed = 0;
    const out = await this.answer(s, async (tx) => {
      removed = await clearSearches(tx, s);
      return [];
    });
    if (removed > 0) this.usage.record(s, String(req.id), { kind: 'search_history_clear' });
    return out;
  }

  private async answer(
    s: SessionData,
    fn: (tx: DealerTx) => Promise<string[]>,
  ): Promise<SearchHistoryResponse> {
    const { recent, brands } = await this.db.run(s, async (tx) => ({
      recent: await fn(tx),
      brands: await storeBrands(tx),
    }));
    return SearchHistoryResponse.parse({
      data: { recent, trending: await this.trendingWords(), brands },
      asOf: new Date(this.clock.now()).toISOString(),
    });
  }

  /** Trending words, cached; a failed read shows none (never fails the request). */
  private async trendingWords(): Promise<string[]> {
    const now = this.clock.now();
    if (this.trending !== null && now - this.trending.at < TRENDING_TTL_MS)
      return this.trending.words;
    try {
      const r = await this.infra.apiPool.query<{ q: string }>(
        'SELECT q FROM analytics.trending_searches($1, $2, $3)',
        [TRENDING_DAYS, TRENDING_MIN_FIRMS, TRENDING_MAX],
      );
      this.trending = { at: now, words: r.rows.map((x) => x.q) };
    } catch (err) {
      this.log.error({ err }, 'could not read trending searches');
      return this.trending?.words ?? [];
    }
    return this.trending.words;
  }
}
