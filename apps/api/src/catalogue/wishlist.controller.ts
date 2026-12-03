import {
  BACK_DAYS,
  type CategoryCode,
  NEW_LAUNCH_DAYS,
  WISHLIST_MAX,
  type WishItem,
  WishlistAdd,
  WishlistResponse,
  can,
  productBadges,
  readSpecs,
  specLine,
  specValue,
  wishlistErrorText,
} from '@mygronext/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra } from '../infra.js';
import { audit } from '../orders/ordering.js';
import { catalogueState } from '../orders/cart.repo.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { DemoFirms } from '../scope/demo-firms.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import { bestsellerSql } from './catalogue.repo.js';
import { cardExtras } from './offers.repo.js';
import { PriceLog } from './price-log.js';

const Id = z.uuid();
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });

/** A Wish List refusal: `{code, message}` with the shared words. */
class WishlistError extends HttpException {
  constructor(readonly code: string) {
    super(
      { code, message: wishlistErrorText(code) },
      code === 'bad_request' ? HttpStatus.BAD_REQUEST : HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

interface Row {
  id: string;
  item_name: string;
  saved_brand: string;
  added_at: Date;
  item_id: string | null;
  name: string | null;
  brand: string | null;
  model: string | null;
  category: CategoryCode | null;
  photo_id: string | null;
  specs: unknown;
  nlc: string | null;
  nlc_from: string | null;
  /** Ruling 408: the card marks, false when not listed. */
  is_new: boolean;
  is_bestseller: boolean;
  is_back: boolean;
}

/**
 * The session person's rows in the session firm (RLS on the firm, `person_id` on the person),
 * newest first, each joined to the catalogue item by code. A row whose item is gone keeps its
 * stored name and is `listed: false`.
 */
async function rowsOf(tx: DealerTx, personId: string, today: string): Promise<Row[]> {
  return (
    await tx.query<Row>(
      `SELECT w.id, w.item_name, w.brand AS saved_brand, w.added_at,
              i.id AS item_id, i.name, b.name AS brand, i.model, i.specs,
              COALESCE(i.category, g.category) AS category,
              (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id
                ORDER BY p.ord LIMIT 1) AS photo_id,
              i.nlc_incl_gst::text AS nlc, to_char(i.nlc_from, 'YYYY-MM-DD') AS nlc_from,
              COALESCE(i.created_on > $2::date - ${NEW_LAUNCH_DAYS}, false) AS is_new,
              (i.id IS NOT NULL AND ${bestsellerSql('i', '$2::date')}) AS is_bestseller,
              (i.id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM catalogue.item_presence ip
                  WHERE ip.code = i.code AND ip.back_at IS NOT NULL
                    AND (ip.back_at AT TIME ZONE 'Asia/Kolkata')::date > $2::date - ${BACK_DAYS}))
                AS is_back
         FROM dealer.wish_item w
         LEFT JOIN catalogue.item i ON i.code = w.item_code
         LEFT JOIN catalogue.brand b ON b.id = i.brand_id
         LEFT JOIN catalogue.item_group g ON g.id = i.group_id
        WHERE w.person_id = $1
        ORDER BY w.added_at DESC, w.id
        LIMIT ${WISHLIST_MAX}`,
      [personId, today],
    )
  ).rows;
}

/** One person's lock on their own list, so two adds cannot pass the cap together. */
const lockList = (tx: DealerTx, s: SessionData) =>
  tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('wish_item:' || $1 || ':' || $2, 0))`, [
    s.firmId,
    s.personId,
  ]);

/**
 * The Wish List (Ruling 400): every role that browses the catalogue keeps its own list in the
 * session firm. Prices as on a product card (decision 102): only `catalogue.price` roles get a
 * `price` key, `priceWithheld: 'stale'` when the catalogue is over 24 hours old; the others get
 * no price key at all. "Add to cart" from the list is the cart's own route (Owner, Purchaser).
 */
@Controller('wishlist')
export class WishlistController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(PriceLog) private readonly priceLog: PriceLog,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(DemoFirms) private readonly demo: DemoFirms,
  ) {}

  /** The whole list, priced now for this role; logs the prices shown (Ruling 114). */
  private async list(tx: DealerTx, s: SessionData): Promise<WishlistResponse> {
    const st = await catalogueState(tx, this.clock.now(), this.cfg.features.bundles);
    const rows = await rowsOf(tx, s.personId, st.today);
    // Ruling 408: offers and bundles only while the offers feed is fresh (decision 123).
    const extras = st.offersLive
      ? await cardExtras(
          tx,
          rows.flatMap((r) => (r.item_id === null ? [] : [r.item_id])),
          st.today,
          st.bundlesLive,
        )
      : new Map<string, { bundle: unknown; offerCount: number }>();
    const priced = can(s.role, 'catalogue.price');
    // Ruling 525: the store-review demo firm sees every product as "price on request".
    const demo = await this.demo.isDemo(s.firmId);
    const items: WishItem[] = rows.map((r) => {
      const listed = r.item_id !== null;
      const base: WishItem = {
        id: r.id,
        product: listed
          ? {
              id: r.item_id,
              name: r.name ?? r.item_name,
              brand: r.brand ?? '',
              model: specValue(r.model),
              category: r.category ?? 'OTHER',
              photo: r.photo_id === null ? null : { id: r.photo_id },
              specLine: specLine(readSpecs(r.specs)),
            }
          : {
              id: null,
              name: r.item_name,
              brand: r.saved_brand,
              model: null,
              category: 'OTHER',
              photo: null,
              specLine: null,
            },
        listed,
        badges:
          r.item_id === null
            ? []
            : productBadges({
                offerCount: extras.get(r.item_id)?.offerCount ?? 0,
                isBestseller: r.is_bestseller,
                isNew: r.is_new,
                isBack: r.is_back,
                bundle: extras.get(r.item_id)?.bundle ?? null,
              }),
        addedAt: r.added_at.toISOString(),
      };
      if (!priced || !listed) return base;
      if (st.pricesStale) return { ...base, priceWithheld: 'stale' };
      const onRequest = demo || r.nlc === null || Number(r.nlc) === 0;
      return {
        ...base,
        price: onRequest
          ? { amountInclGst: null, from: null }
          : { amountInclGst: r.nlc, from: r.nlc_from },
      };
    });
    if (priced && !demo && !st.pricesStale)
      await this.priceLog.record(
        tx,
        s.firmId,
        items.flatMap((i) =>
          i.product.id !== null && i.price?.amountInclGst ? [i.product.id] : [],
        ),
        st.today,
      );
    return WishlistResponse.parse({ data: { items }, asOf: st.asOf.toISOString() });
  }

  @Get()
  @RequirePermission('catalogue.view')
  async get(@CurrentSession() s: SessionData): Promise<WishlistResponse> {
    return this.db.run(s, (tx) => this.list(tx, s));
  }

  /** Adds a catalogue product (again: no change). 404 for an unknown product; 422 when full. */
  @Post()
  @HttpCode(200)
  @RequirePermission('catalogue.view')
  async add(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<WishlistResponse> {
    const body = WishlistAdd.safeParse(raw);
    if (!body.success) throw new WishlistError('bad_request');
    const { out, added } = await this.db.run(s, async (tx) => {
      await lockList(tx, s);
      const item = await tx.query<{ code: string; name: string; brand: string | null }>(
        `SELECT i.code, i.name, b.name AS brand FROM catalogue.item i
           LEFT JOIN catalogue.brand b ON b.id = i.brand_id WHERE i.id = $1`,
        [body.data.productId],
      );
      const it = item.rows[0];
      if (it === undefined) throw notFound();
      const has = await tx.query(
        'SELECT 1 FROM dealer.wish_item WHERE person_id = $1 AND item_code = $2',
        [s.personId, it.code],
      );
      let added = false;
      if (has.rowCount === 0) {
        const n = await tx.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM dealer.wish_item WHERE person_id = $1',
          [s.personId],
        );
        if ((n.rows[0]?.n ?? 0) >= WISHLIST_MAX) throw new WishlistError('wishlist_full');
        await tx.query(
          `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name, brand)
           VALUES ($1, $2, $3, left($4, 200), left($5, 100))`,
          [s.firmId, s.personId, it.code, it.name, it.brand ?? ''],
        );
        added = true;
      }
      return { out: await this.list(tx, s), added };
    });
    if (added) {
      await audit(this.infra, s, 'wishlist.add', { productId: body.data.productId }, req);
      this.usage.record(s, String(req.id), {
        kind: 'wishlist_add',
        subject: { type: 'product', id: body.data.productId },
      });
    }
    return out;
  }

  /** Removes one of the caller's rows (by its id); another person's or firm's is 404. */
  @Delete(':id')
  @RequirePermission('catalogue.view')
  async remove(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<WishlistResponse> {
    if (!Id.safeParse(id).success) throw notFound();
    const out = await this.db.run(s, async (tx) => {
      await lockList(tx, s);
      const r = await tx.query<{ item_id: string | null }>(
        `DELETE FROM dealer.wish_item w WHERE w.id = $1 AND w.person_id = $2
         RETURNING (SELECT i.id FROM catalogue.item i WHERE i.code = w.item_code) AS item_id`,
        [id, s.personId],
      );
      if (r.rowCount === 0) throw notFound();
      return { list: await this.list(tx, s), item: r.rows[0]?.item_id ?? null };
    });
    await audit(this.infra, s, 'wishlist.remove', { rowId: id }, req);
    this.usage.record(s, String(req.id), {
      kind: 'wishlist_remove',
      ...(out.item !== null && { subject: { type: 'product' as const, id: out.item } }),
    });
    return out.list;
  }
}
