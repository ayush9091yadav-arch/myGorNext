import { UsageEvents } from '../usage/usage-events.service.js';
import {
  BuyAgain,
  BuyAgainResponse,
  CART_MAX_LINES,
  CartAdd,
  CartResponse,
  CartSetUnits,
  DATA_START,
  LINE_MAX_UNITS,
  SAVED_MAX,
  toPaise,
} from '@mygronext/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { DemoFirms } from '../scope/demo-firms.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { catalogueState, type PricedCart, pricedCart } from './cart.repo.js';
import { audit, badRequest, OrderError, requireOrdering } from './ordering.js';

const Id = z.uuid();

/** F4: how long an add's `opId` is remembered (an offline change waits at most 48 h). */
export const CART_OP_TTL_S = 48 * 3600;
const opKey = (s: SessionData, opId: string) => `cart:op:${s.personId}:${s.firmId}:${opId}`;
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });

/**
 * The session person's cart row in the session firm, made on first use; version + 1. It also
 * locks the row to the end of the transaction, so every cart change calls it FIRST: two changes,
 * or a change and a submit, then run one after the other (Ruling 272).
 */
async function touchCart(tx: DealerTx, s: SessionData): Promise<string> {
  const r = await tx.query<{ id: string }>(
    `INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2)
     ON CONFLICT (firm_id, person_id)
       DO UPDATE SET version = dealer.cart.version + 1, updated_at = now()
     RETURNING id`,
    [s.firmId, s.personId],
  );
  return r.rows[0]?.id ?? '';
}

/** Lines in the cart now. */
async function lineCount(tx: DealerTx, cartId: string): Promise<number> {
  const r = await tx.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM dealer.cart_line WHERE cart_id = $1',
    [cartId],
  );
  return r.rows[0]?.n ?? 0;
}

/**
 * Adds `units` of the item (or raises its line, capped at 50). Returns false when it cannot:
 * the cart is full (a new line past 40). The price stored is only for "the price changed".
 */
async function addLine(
  tx: DealerTx,
  s: SessionData,
  cartId: string,
  itemCode: string,
  units: number,
  price: string | null,
): Promise<'added' | 'full'> {
  const has = await tx.query(
    'SELECT 1 FROM dealer.cart_line WHERE cart_id = $1 AND item_code = $2',
    [cartId, itemCode],
  );
  if (has.rowCount === 0 && (await lineCount(tx, cartId)) >= CART_MAX_LINES) return 'full';
  await tx.query(
    // clock_timestamp: lines added in one transaction (buy again) keep their order.
    `INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units, price_at_add, added_at)
     VALUES ($1, $2, $3, $4, $5, clock_timestamp())
     ON CONFLICT (cart_id, item_code)
       DO UPDATE SET units = least(dealer.cart_line.units + EXCLUDED.units, ${LINE_MAX_UNITS})`,
    [cartId, s.firmId, itemCode, Math.min(units, LINE_MAX_UNITS), price],
  );
  return 'added';
}

/**
 * The cart (plan 13, Rulings 242-246, 258), Owner and Purchaser only (`orders.place`). The firm
 * and the person are the session's; the body names a catalogue product and a unit count only.
 * Every answer is the whole cart priced now. 404 while ordering is off.
 */
@Controller('cart')
export class CartController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(DemoFirms) private readonly demo: DemoFirms,
  ) {}

  /** Ruling 525: the store-review demo firm has no prices, so nothing goes in its cart. */
  private async noDemo(s: SessionData): Promise<void> {
    if (await this.demo.isDemo(s.firmId)) throw new OrderError('price_on_request');
  }

  private answer(c: PricedCart): CartResponse {
    return CartResponse.parse({ data: c.cart, asOf: c.asOf.toISOString() });
  }

  @Get()
  @RequirePermission('orders.place')
  async get(@CurrentSession() s: SessionData): Promise<CartResponse> {
    requireOrdering(this.cfg);
    return this.answer(
      await this.db.run(s, (tx) =>
        pricedCart(tx, s.personId, this.clock.now(), this.cfg.features.bundles),
      ),
    );
  }

  @Post('lines')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async add(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    const body = CartAdd.safeParse(raw);
    if (!body.success) throw badRequest();
    await this.noDemo(s);
    const now = this.clock.now();
    // Deep review F4: an add sent again (its first answer was lost) is applied once. The id is
    // claimed before the work and released if the work fails, so a refused add can be retried.
    const opId = body.data.opId;
    const claimed = opId === undefined ? null : await this.claimOp(s, opId);
    if (claimed === 'seen')
      return this.answer(
        await this.db.run(s, (tx) => pricedCart(tx, s.personId, now, this.cfg.features.bundles)),
      );
    const release = async () => {
      if (claimed === 'claimed' && opId !== undefined)
        await this.infra.redis.del(opKey(s, opId)).catch(() => undefined);
    };
    return this.addNow(s, body.data, now, req, release);
  }

  /**
   * F4: 'claimed' when this add's id is new (now remembered for 48 h), 'seen' when it was
   * already applied, null when Redis cannot say (the add then goes ahead, as for an older app).
   */
  private async claimOp(s: SessionData, opId: string): Promise<'claimed' | 'seen' | null> {
    try {
      const r = await this.infra.redis.set(opKey(s, opId), '1', 'EX', CART_OP_TTL_S, 'NX');
      return r === 'OK' ? 'claimed' : 'seen';
    } catch {
      return null;
    }
  }

  private async addNow(
    s: SessionData,
    body: CartAdd,
    now: number,
    req: FastifyRequest,
    /** F4: the add was not applied (refused or failed): its id may be sent again. */
    release: () => Promise<void>,
  ): Promise<CartResponse> {
    const out = await this.db
      .run(s, async (tx) => {
        const st = await catalogueState(tx, now, this.cfg.features.bundles);
        const item = await tx.query<{ code: string; nlc: string }>(
          'SELECT code, nlc_incl_gst::text AS nlc FROM catalogue.item WHERE id = $1',
          [body.productId],
        );
        const it = item.rows[0];
        if (it === undefined) throw notFound();
        // Ruling 244: a price-on-request product is asked for by phone, not added.
        if (toPaise(it.nlc) === 0n) throw new OrderError('price_on_request');
        const cartId = await touchCart(tx, s);
        const r = await addLine(tx, s, cartId, it.code, body.units, st.pricesStale ? null : it.nlc);
        if (r === 'full') throw new OrderError('cart_full');
        return pricedCart(tx, s.personId, now, this.cfg.features.bundles);
      })
      .catch(async (err: unknown) => {
        await release();
        throw err;
      });
    await audit(this.infra, s, 'cart.add', { productId: body.productId, units: body.units }, req);
    this.usage.record(s, String(req.id), {
      kind: 'cart_add',
      subject: { type: 'product', id: body.productId },
      props: { units: body.units },
    });
    return this.answer(out);
  }

  @Patch('lines/:id')
  @RequirePermission('orders.place')
  async setUnits(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const body = CartSetUnits.safeParse(raw);
    if (!body.success) throw badRequest();
    const out = await this.db.run(s, async (tx) => {
      // The cart row first, then its lines (Ruling 272): the same order a submit locks them in.
      await touchCart(tx, s);
      const r = await tx.query<{ item_id: string | null }>(
        `UPDATE dealer.cart_line l SET units = $2
           FROM dealer.cart c
          WHERE l.id = $1 AND c.id = l.cart_id AND c.person_id = $3
        RETURNING (SELECT i.id FROM catalogue.item i WHERE i.code = l.item_code) AS item_id`,
        [id, body.data.units, s.personId],
      );
      if (r.rowCount === 0) throw notFound();
      return {
        cart: await pricedCart(tx, s.personId, this.clock.now(), this.cfg.features.bundles),
        item: r.rows[0]?.item_id,
      };
    });
    await audit(this.infra, s, 'cart.update', { lineId: id, units: body.data.units }, req);
    if (out.item)
      this.usage.record(s, String(req.id), {
        kind: 'cart_qty',
        subject: { type: 'product', id: out.item },
        props: { units: body.data.units },
      });
    return this.answer(out.cart);
  }

  @Delete('lines/:id')
  @RequirePermission('orders.place')
  async remove(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const out = await this.db.run(s, async (tx) => {
      await touchCart(tx, s);
      const r = await tx.query<{ item_id: string | null }>(
        `DELETE FROM dealer.cart_line l USING dealer.cart c
          WHERE l.id = $1 AND c.id = l.cart_id AND c.person_id = $2
        RETURNING (SELECT i.id FROM catalogue.item i WHERE i.code = l.item_code) AS item_id`,
        [id, s.personId],
      );
      if (r.rowCount === 0) throw notFound();
      return {
        cart: await pricedCart(tx, s.personId, this.clock.now(), this.cfg.features.bundles),
        item: r.rows[0]?.item_id,
      };
    });
    await audit(this.infra, s, 'cart.remove', { lineId: id }, req);
    if (out.item)
      this.usage.record(s, String(req.id), {
        kind: 'cart_remove',
        subject: { type: 'product', id: out.item },
      });
    return this.answer(out.cart);
  }

  /**
   * Ruling 400: "Save for later". The line leaves the cart for the caller's Saved for later,
   * keeping its units (raised onto a saved line of the same product, capped at 50). A line
   * whose product left the catalogue cannot be saved (422 `not_listed`); 422 `saved_full` past
   * 200 saved lines.
   */
  @Post('lines/:id/save')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async saveForLater(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const out = await this.db.run(s, async (tx) => {
      await touchCart(tx, s);
      const r = await tx.query<{
        item_code: string;
        units: number;
        item_id: string | null;
        name: string | null;
        brand: string | null;
      }>(
        `SELECT l.item_code, l.units, i.id AS item_id, i.name, b.name AS brand
           FROM dealer.cart_line l
           JOIN dealer.cart c ON c.id = l.cart_id AND c.person_id = $2
           LEFT JOIN catalogue.item i ON i.code = l.item_code
           LEFT JOIN catalogue.brand b ON b.id = i.brand_id
          WHERE l.id = $1`,
        [id, s.personId],
      );
      const line = r.rows[0];
      if (line === undefined) throw notFound();
      if (line.item_id === null || line.name === null) throw new OrderError('not_listed');
      const has = await tx.query(
        'SELECT 1 FROM dealer.saved_line WHERE person_id = $1 AND item_code = $2',
        [s.personId, line.item_code],
      );
      if (has.rowCount === 0) {
        const n = await tx.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM dealer.saved_line WHERE person_id = $1',
          [s.personId],
        );
        if ((n.rows[0]?.n ?? 0) >= SAVED_MAX) throw new OrderError('saved_full');
      }
      await tx.query(
        `INSERT INTO dealer.saved_line (firm_id, person_id, item_code, item_name, brand, units)
         VALUES ($1, $2, $3, left($4, 200), left($5, 100), $6)
         ON CONFLICT (firm_id, person_id, item_code) DO UPDATE
           SET units = least(dealer.saved_line.units + EXCLUDED.units, ${LINE_MAX_UNITS}),
               item_name = EXCLUDED.item_name, brand = EXCLUDED.brand, saved_at = now()`,
        [s.firmId, s.personId, line.item_code, line.name, line.brand ?? '', line.units],
      );
      await tx.query('DELETE FROM dealer.cart_line WHERE id = $1', [id]);
      return {
        cart: await pricedCart(tx, s.personId, this.clock.now(), this.cfg.features.bundles),
        item: line.item_id,
        units: line.units,
      };
    });
    await audit(this.infra, s, 'cart.save_for_later', { lineId: id, units: out.units }, req);
    this.usage.record(s, String(req.id), {
      kind: 'save_for_later',
      subject: { type: 'product', id: out.item },
      props: { units: out.units },
    });
    return this.answer(out.cart);
  }

  /**
   * Ruling 400: "Move to cart". The saved line goes back into the cart with its units (raised
   * onto a cart line of the same product, capped at 50) and leaves Saved for later. Refused as
   * an add is: 422 `not_listed` (left the catalogue), `price_on_request`, `cart_full`.
   */
  @Post('saved/:id/move')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async moveToCart(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    await this.noDemo(s);
    const now = this.clock.now();
    const out = await this.db.run(s, async (tx) => {
      const cartId = await touchCart(tx, s);
      const r = await tx.query<{
        item_code: string;
        units: number;
        item_id: string | null;
        nlc: string | null;
      }>(
        `SELECT l.item_code, l.units, i.id AS item_id, i.nlc_incl_gst::text AS nlc
           FROM dealer.saved_line l LEFT JOIN catalogue.item i ON i.code = l.item_code
          WHERE l.id = $1 AND l.person_id = $2`,
        [id, s.personId],
      );
      const line = r.rows[0];
      if (line === undefined) throw notFound();
      if (line.item_id === null || line.nlc === null) throw new OrderError('not_listed');
      if (toPaise(line.nlc) === 0n) throw new OrderError('price_on_request');
      const st = await catalogueState(tx, now, this.cfg.features.bundles);
      const added = await addLine(
        tx,
        s,
        cartId,
        line.item_code,
        line.units,
        st.pricesStale ? null : line.nlc,
      );
      if (added === 'full') throw new OrderError('cart_full');
      await tx.query('DELETE FROM dealer.saved_line WHERE id = $1', [id]);
      return {
        cart: await pricedCart(tx, s.personId, now, this.cfg.features.bundles),
        item: line.item_id,
        units: line.units,
      };
    });
    await audit(this.infra, s, 'cart.move_to_cart', { savedId: id, units: out.units }, req);
    this.usage.record(s, String(req.id), {
      kind: 'move_to_cart',
      subject: { type: 'product', id: out.item },
      props: { units: out.units },
    });
    return this.answer(out.cart);
  }

  /** Ruling 400: "Delete" a saved line (the caller's own; another's is 404). */
  @Delete('saved/:id')
  @RequirePermission('orders.place')
  async deleteSaved(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<CartResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const out = await this.db.run(s, async (tx) => {
      await touchCart(tx, s);
      const r = await tx.query('DELETE FROM dealer.saved_line WHERE id = $1 AND person_id = $2', [
        id,
        s.personId,
      ]);
      if (r.rowCount === 0) throw notFound();
      return pricedCart(tx, s.personId, this.clock.now(), this.cfg.features.bundles);
    });
    await audit(this.infra, s, 'cart.saved_delete', { savedId: id }, req);
    return this.answer(out);
  }

  /**
   * Ruling 258: the lines of one of the firm's orders back into the cart. Only products still in
   * the catalogue with a price are added (capped at 50 units and 40 lines); the rest are counted
   * as skipped, never named with a reason. Ruling 406: also one line of an order (`lineNo`), or
   * every line of one of the firm's invoices (`documentId`, the units rounded as the invoice's
   * own "Buy it again"); a product that left the catalogue (hidden, no stock) is skipped.
   */
  @Post('buy-again')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async buyAgain(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<BuyAgainResponse> {
    requireOrdering(this.cfg);
    const parsed = BuyAgain.safeParse(raw);
    if (!parsed.success) throw badRequest();
    await this.noDemo(s);
    const body = parsed.data;
    const now = this.clock.now();
    const out = await this.db.run(s, async (tx) => {
      type Line = { item_code: string; units: number; nlc: string | null };
      const lines =
        'documentId' in body
          ? await tx.query<Line>(
              // RLS keeps the document to the session firm; an invoice only, not cancelled.
              `SELECT l.item_code,
                      least(greatest(round(l.units)::int, 1), ${LINE_MAX_UNITS}) AS units,
                      i.nlc_incl_gst::text AS nlc
                 FROM dealer.document d
                 JOIN dealer.document_line l ON l.document_id = d.id
                 LEFT JOIN catalogue.item i ON i.code = l.item_code
                WHERE d.id = $1 AND d.code = 'IN' AND NOT d.cancelled
                  AND d.doc_date >= $2::date AND l.item_code IS NOT NULL AND l.units > 0
                ORDER BY l.line_no`,
              [body.documentId, DATA_START],
            )
          : await tx.query<Line>(
              `SELECT l.item_code, l.units, i.nlc_incl_gst::text AS nlc
                 FROM dealer.order_request o
                 JOIN dealer.order_line l ON l.order_id = o.id
                 LEFT JOIN catalogue.item i ON i.code = l.item_code
                WHERE o.id = $1 AND ($2::int IS NULL OR l.line_no = $2::int)
                ORDER BY l.line_no`,
              [body.orderId, body.lineNo ?? null],
            );
      if (lines.rowCount === 0) throw notFound();
      const st = await catalogueState(tx, now, this.cfg.features.bundles);
      const cartId = await touchCart(tx, s);
      let added = 0;
      let skipped = 0;
      for (const l of lines.rows) {
        if (l.nlc === null || toPaise(l.nlc) === 0n) {
          skipped += 1;
          continue;
        }
        const r = await addLine(tx, s, cartId, l.item_code, l.units, st.pricesStale ? null : l.nlc);
        if (r === 'added') added += 1;
        else skipped += 1;
      }
      return {
        cart: await pricedCart(tx, s.personId, now, this.cfg.features.bundles),
        added,
        skipped,
      };
    });
    const from: Record<string, string | number> =
      'documentId' in body ? { documentId: body.documentId } : { orderId: body.orderId };
    if ('orderId' in body && body.lineNo !== undefined) from['lineNo'] = body.lineNo;
    await audit(
      this.infra,
      s,
      'cart.buy_again',
      { ...from, added: out.added, skipped: out.skipped },
      req,
    );
    if (out.added > 0)
      this.usage.record(s, String(req.id), {
        kind: 'cart_add',
        subject:
          'documentId' in body
            ? { type: 'document', id: body.documentId }
            : { type: 'order', id: body.orderId },
        props: { source: 'buy_again', lines: out.added },
      });
    return BuyAgainResponse.parse({
      data: { ...out.cart.cart, added: out.added, skipped: out.skipped },
      asOf: out.cart.asOf.toISOString(),
    });
  }
}
