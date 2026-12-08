import { istToday, OfferResponse, OffersQuery, OffersResponse } from '@mygronext/shared';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { BrandView, brandScopeOf } from '../scope/brand-view.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { catalogueAsOf } from './catalogue.repo.js';
import { OFFERS_STALE_AFTER_MS, offerDetail, offersAsOf, offersList } from './offers.repo.js';

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Offer not found' });

interface OffersRead {
  /** The offers' as-of (the last good offers run), or the catalogue's before the first one. */
  asOf: Date;
  today: string;
  /** An offers run within 24 hours (decision 123); otherwise nothing is shown. */
  live: boolean;
}

/**
 * Brand offers (plan 7, decisions 119-126): every `catalogue.view` role reads them; they carry
 * no price and no firm data (the same for every partner). Only live offers that cover at least
 * one catalogue product are listed; an unknown, ended, not yet started or stale offer is 404.
 * Products of an offer are `GET /v1/catalogue/products?offer=<id>` (prices per role there).
 */
@Controller('catalogue/offers')
export class OffersController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @RequirePermission('catalogue.view')
  @BrandView()
  async list(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<OffersResponse> {
    const parsed = OffersQuery.safeParse({ ...raw });
    if (!parsed.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid offers filter' });
    const f = parsed.data;
    const { r, list } = await this.read(s, async (tx, r) => ({
      r,
      list: r.live
        ? await offersList(tx, r.today, f, brandScopeOf(s))
        : { offers: [], brands: [], categories: [] },
    }));
    return OffersResponse.parse({ data: list, asOf: r.asOf.toISOString() });
  }

  @Get(':id')
  @RequirePermission('catalogue.view')
  @BrandView()
  async one(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<OfferResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const { r, offer } = await this.read(s, async (tx, r) => ({
      r,
      offer: r.live ? await offerDetail(tx, id, r.today, brandScopeOf(s)) : null,
    }));
    if (offer === null) throw notFound();
    return OfferResponse.parse({ data: offer, asOf: r.asOf.toISOString() });
  }

  /** One snapshot read; 404 not_synced before the first catalogue sync. */
  private read<T>(s: SessionData, fn: (tx: DealerTx, r: OffersRead) => Promise<T>): Promise<T> {
    return this.db.run(
      s,
      async (tx) => {
        const catalogue = await catalogueAsOf(tx);
        const offers = await offersAsOf(tx);
        const now = this.clock.now();
        return fn(tx, {
          asOf: offers ?? catalogue,
          today: istToday(new Date(now)),
          live: offers !== null && now - offers.getTime() <= OFFERS_STALE_AFTER_MS,
        });
      },
      { snapshot: true },
    );
  }
}
